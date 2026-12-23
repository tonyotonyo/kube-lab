/* Kube Lab · kubectl.js
 * kubectl is just an API client: every command becomes a request message to the API server,
 * and the output is printed when the reply arrives. Output formats follow real kubectl.
 */
(function () {
  "use strict";

  var KINDS = {
    po: "Pod", pod: "Pod", pods: "Pod",
    deploy: "Deployment", deployment: "Deployment", deployments: "Deployment",
    rs: "ReplicaSet", replicaset: "ReplicaSet", replicasets: "ReplicaSet",
    no: "Node", node: "Node", nodes: "Node",
    ev: "Event", event: "Event", events: "Event",
    svc: "Service", service: "Service", services: "Service",
    endpointslice: "EndpointSlice", endpointslices: "EndpointSlice",
    cm: "ConfigMap", configmap: "ConfigMap", configmaps: "ConfigMap",
    secret: "Secret", secrets: "Secret",
    ing: "Ingress", ingress: "Ingress", ingresses: "Ingress",
    ingressclass: "IngressClass", ingressclasses: "IngressClass",
    hpa: "HorizontalPodAutoscaler", horizontalpodautoscaler: "HorizontalPodAutoscaler", horizontalpodautoscalers: "HorizontalPodAutoscaler",
    pvc: "PersistentVolumeClaim", persistentvolumeclaim: "PersistentVolumeClaim", persistentvolumeclaims: "PersistentVolumeClaim",
    pv: "PersistentVolume", persistentvolume: "PersistentVolume", persistentvolumes: "PersistentVolume",
    sc: "StorageClass", storageclass: "StorageClass", storageclasses: "StorageClass",
    netpol: "NetworkPolicy", networkpolicy: "NetworkPolicy", networkpolicies: "NetworkPolicy"
  };
  var TYPE = { Pod: "pod", Deployment: "deployment.apps", ReplicaSet: "replicaset.apps", Node: "node", Event: "event", Service: "service", EndpointSlice: "endpointslice.discovery.k8s.io",
    ConfigMap: "configmap", Secret: "secret", Ingress: "ingress.networking.k8s.io", IngressClass: "ingressclass.networking.k8s.io", HorizontalPodAutoscaler: "horizontalpodautoscaler.autoscaling",
    PersistentVolumeClaim: "persistentvolumeclaim", PersistentVolume: "persistentvolume", StorageClass: "storageclass.storage.k8s.io", NetworkPolicy: "networkpolicy.networking.k8s.io" };
  var LIST = { Pod: "PodList", Deployment: "DeploymentList", ReplicaSet: "ReplicaSetList", Node: "NodeList", Event: "EventList", Service: "ServiceList", EndpointSlice: "EndpointSliceList",
    ConfigMap: "ConfigMapList", Secret: "SecretList", Ingress: "IngressList", IngressClass: "IngressClassList", HorizontalPodAutoscaler: "HorizontalPodAutoscalerList",
    PersistentVolumeClaim: "PersistentVolumeClaimList", PersistentVolume: "PersistentVolumeList", StorageClass: "StorageClassList", NetworkPolicy: "NetworkPolicyList" };
  // "deployments.apps", "ingresses.networking.k8s.io" … as in NotFound errors
  function resName(kind) { var t = TYPE[kind].split("."), r = /s$/.test(t[0]) ? t[0] + "es" : /y$/.test(t[0]) ? t[0].slice(0, -1) + "ies" : t[0] + "s"; return [r].concat(t.slice(1)).join("."); }
  var MODES = { ReadWriteOnce: "RWO", ReadOnlyMany: "ROX", ReadWriteMany: "RWX", ReadWriteOncePod: "RWOP" };
  function modes(a) { return (a || []).map(function (m) { return MODES[m] || m; }).join(","); }
  KL.accessModes = modes;
  function selText(sel) { var m = (sel || {}).matchLabels || {}, k = Object.keys(m); return k.length ? k.map(function (x) { return x + "=" + m[x]; }).join(",") : "<none>"; }
  function path(kind, ns, name) { return kind === "Event" ? "/api/v1/namespaces/" + ns + "/events" : KL.apiPath(kind, ns, name); }

  function age(s) {
    s = Math.max(0, Math.floor(s));
    if (s < 120) return s + "s";
    var m = Math.floor(s / 60);
    if (m < 10) return s % 60 ? m + "m" + (s % 60) + "s" : m + "m";
    if (m < 180) return m + "m";
    var h = Math.floor(m / 60);
    if (h < 8) return m % 60 ? h + "h" + (m % 60) + "m" : h + "h";
    return h + "h";
  }
  function table(rows) {
    var w = [];
    rows.forEach(function (r) { r.forEach(function (c, i) { w[i] = Math.max(w[i] || 0, String(c).length); }); });
    return rows.map(function (r) {
      return r.map(function (c, i) { c = String(c); return i === r.length - 1 ? c : c + " ".repeat(w[i] - c.length + 3); }).join("");
    });
  }

  function podStatus(p) {
    if (p.metadata.deletionTimestamp) return "Terminating";
    var cs = (p.status.containerStatuses || [])[0];
    if (cs && cs.state && cs.state.waiting) return cs.state.waiting.reason;
    if (cs && cs.state && cs.state.terminated) return cs.state.terminated.reason;
    return p.status.phase || "Pending";
  }
  function podReadyCol(p) {
    var cs = p.status.containerStatuses || [];
    return cs.filter(function (c) { return c.ready; }).length + "/" + p.spec.containers.length;
  }
  function restarts(p, now) {
    var cs = (p.status.containerStatuses || [])[0], n = cs ? cs.restartCount || 0 : 0;
    var last = cs && cs.lastState && cs.lastState.terminated;
    if (n && last) return n + " (" + age(now - (Date.parse(last.finishedAt) - Date.parse(KL.simutil.iso(0))) / 1000) + " ago)";
    return String(n);
  }
  KL.podStatus = podStatus;
  KL.podReadyCol = podReadyCol;

  function rowsFor(sim, kind, o) {
    var ns = o.ns, wide = o.wide, all = o.all, prefix = o.prefix ? TYPE[kind] + "/" : "";
    var now = sim.t, list;
    if (kind === "Event") {
      if (!sim.events.length) return null;
      return [["LAST SEEN", "TYPE", "REASON", "OBJECT", "MESSAGE"]].concat(sim.events.map(function (e) {
        return [age(now - e.t), e.type, e.reason, e.object, e.message];
      }));
    }
    list = sim.list(kind, KL.clusterScoped[kind] || all ? null : ns);
    if (kind === "ConfigMap" || kind === "Secret") list = list.slice().sort(function (a, b) { return a.metadata.name < b.metadata.name ? -1 : 1; });
    if (o.name) list = list.filter(function (x) { return x.metadata.name === o.name; });
    if (o.sel) list = list.filter(function (x) { return KL.simutil.matches(o.sel, x.metadata.labels); });
    if (!list.length) return null;
    var nsCol = all && !KL.clusterScoped[kind], head, rows;
    if (kind === "Pod") {
      head = ["NAME", "READY", "STATUS", "RESTARTS", "AGE"];
      if (wide) head = head.concat(["IP", "NODE", "NOMINATED NODE", "READINESS GATES"]);
      rows = list.map(function (p) {
        var r = [prefix + p.metadata.name, podReadyCol(p), podStatus(p), restarts(p, now), age(now - p._t)];
        if (wide) r = r.concat([p.status.podIP || "<none>", p.spec.nodeName || "<none>", "<none>", "<none>"]);
        return nsCol ? [p.metadata.namespace].concat(r) : r;
      });
    } else if (kind === "Deployment") {
      head = ["NAME", "READY", "UP-TO-DATE", "AVAILABLE", "AGE"];
      if (wide) head = head.concat(["CONTAINERS", "IMAGES", "SELECTOR"]);
      rows = list.map(function (d) {
        var s = d.status || {};
        var r = [prefix + d.metadata.name, (s.readyReplicas || 0) + "/" + d.spec.replicas, s.updatedReplicas || 0, s.availableReplicas || 0, age(now - d._t)];
        if (wide) r = r.concat([d.spec.template.spec.containers.map(function (c) { return c.name; }).join(","), d.spec.template.spec.containers.map(function (c) { return c.image; }).join(","), Object.keys(d.spec.selector.matchLabels).map(function (k) { return k + "=" + d.spec.selector.matchLabels[k]; }).join(",")]);
        return nsCol ? [d.metadata.namespace].concat(r) : r;
      });
    } else if (kind === "ReplicaSet") {
      head = ["NAME", "DESIRED", "CURRENT", "READY", "AGE"];
      if (wide) head = head.concat(["CONTAINERS", "IMAGES"]);
      rows = list.map(function (r) {
        var x = [prefix + r.metadata.name, r.spec.replicas, r.status.replicas || 0, r.status.readyReplicas || 0, age(now - r._t)];
        if (wide) x = x.concat([r.spec.template.spec.containers[0].name, r.spec.template.spec.containers[0].image]);
        return nsCol ? [r.metadata.namespace].concat(x) : x;
      });
    } else if (kind === "Service") {
      head = ["NAME", "TYPE", "CLUSTER-IP", "EXTERNAL-IP", "PORT(S)", "AGE"];
      if (wide) head.push("SELECTOR");
      rows = list.map(function (s) {
        var x = [prefix + s.metadata.name, s.spec.type, s.spec.clusterIP, "<none>", s.spec.ports.map(function (p) { return p.port + "/" + p.protocol; }).join(","), age(now - s._t)];
        if (wide) x.push(s.spec.selector ? Object.keys(s.spec.selector).map(function (k) { return k + "=" + s.spec.selector[k]; }).join(",") : "<none>");
        return nsCol ? [s.metadata.namespace].concat(x) : x;
      });
    } else if (kind === "EndpointSlice") {
      head = ["NAME", "ADDRESSTYPE", "PORTS", "ENDPOINTS", "AGE"];
      rows = list.map(function (e) {
        var ips = e.endpoints.map(function (x) { return x.addresses[0]; });
        var shown = ips.length > 3 ? ips.slice(0, 3).join(",") + " + " + (ips.length - 3) + " more..." : (ips.join(",") || "<unset>");
        var x = [prefix + e.metadata.name, e.addressType, e.ports.map(function (p) { return p.port; }).join(","), shown, age(now - e._t)];
        return nsCol ? [e.metadata.namespace].concat(x) : x;
      });
    } else if (kind === "ConfigMap" || kind === "Secret") {
      head = kind === "Secret" ? ["NAME", "TYPE", "DATA", "AGE"] : ["NAME", "DATA", "AGE"];
      rows = list.map(function (c) {
        var n = Object.keys(c.data || {}).length, x = kind === "Secret" ? [prefix + c.metadata.name, c.type, n, age(now - c._t)] : [prefix + c.metadata.name, n, age(now - c._t)];
        return nsCol ? [c.metadata.namespace].concat(x) : x;
      });
    } else if (kind === "Ingress") {
      head = ["NAME", "CLASS", "HOSTS", "ADDRESS", "PORTS", "AGE"];
      rows = list.map(function (i) {
        var hosts = i.spec.rules.map(function (r) { return r.host; }).filter(Boolean), lb = ((i.status.loadBalancer || {}).ingress || [])[0];
        var x = [prefix + i.metadata.name, i.spec.ingressClassName || "<none>", hosts.join(",") || "*", lb ? lb.hostname || lb.ip : "", (i.spec.tls ? "80, 443" : "80"), age(now - i._t)];
        return nsCol ? [i.metadata.namespace].concat(x) : x;
      });
    } else if (kind === "IngressClass") {
      head = ["NAME", "CONTROLLER", "PARAMETERS", "AGE"];
      rows = list.map(function (c) { return [prefix + c.metadata.name, c.spec.controller, "<none>", age(now - c._t)]; });
    } else if (kind === "HorizontalPodAutoscaler") {
      head = ["NAME", "REFERENCE", "TARGETS", "MINPODS", "MAXPODS", "REPLICAS", "AGE"];
      rows = list.map(function (h) {
        var x = [prefix + h.metadata.name, h.spec.scaleTargetRef.kind + "/" + h.spec.scaleTargetRef.name, hpaTargets(h), h.spec.minReplicas, h.spec.maxReplicas, h.status.currentReplicas || 0, age(now - h._t)];
        return nsCol ? [h.metadata.namespace].concat(x) : x;
      });
    } else if (kind === "PersistentVolumeClaim") {
      head = ["NAME", "STATUS", "VOLUME", "CAPACITY", "ACCESS MODES", "STORAGECLASS", "VOLUMEATTRIBUTESCLASS", "AGE"];
      if (wide) head.push("VOLUMEMODE");
      rows = list.map(function (c) {
        var x = [prefix + c.metadata.name, c.metadata.deletionTimestamp ? "Terminating" : c.status.phase, c.spec.volumeName || "", (c.status.capacity || {}).storage || "",
          modes(c.status.accessModes), c.spec.storageClassName || "", "<unset>", age(now - c._t)];
        if (wide) x.push(c.spec.volumeMode);
        return nsCol ? [c.metadata.namespace].concat(x) : x;
      });
    } else if (kind === "PersistentVolume") {
      head = ["NAME", "CAPACITY", "ACCESS MODES", "RECLAIM POLICY", "STATUS", "CLAIM", "STORAGECLASS", "VOLUMEATTRIBUTESCLASS", "REASON", "AGE"];
      rows = list.map(function (v) {
        var ref = v.spec.claimRef;
        return [prefix + v.metadata.name, v.spec.capacity.storage, modes(v.spec.accessModes), v.spec.persistentVolumeReclaimPolicy, v.metadata.deletionTimestamp ? "Terminating" : v.status.phase,
          ref ? ref.namespace + "/" + ref.name : "", v.spec.storageClassName || "", "<unset>", "", age(now - v._t)];
      });
    } else if (kind === "StorageClass") {
      head = ["NAME", "PROVISIONER", "RECLAIMPOLICY", "VOLUMEBINDINGMODE", "ALLOWVOLUMEEXPANSION", "AGE"];
      rows = list.map(function (c) {
        var def = (c.metadata.annotations || {})["storageclass.kubernetes.io/is-default-class"] === "true";
        return [prefix + c.metadata.name + (def ? " (default)" : ""), c.provisioner, c.reclaimPolicy || "Delete", c.volumeBindingMode || "Immediate", !!c.allowVolumeExpansion, age(now - c._t)];
      });
    } else if (kind === "NetworkPolicy") {
      head = ["NAME", "POD-SELECTOR", "AGE"];
      rows = list.map(function (n) {
        var x = [prefix + n.metadata.name, selText(n.spec.podSelector), age(now - n._t)];
        return nsCol ? [n.metadata.namespace].concat(x) : x;
      });
    } else if (kind === "Node") {
      head = ["NAME", "STATUS", "ROLES", "AGE", "VERSION"];
      if (wide) head = head.concat(["INTERNAL-IP", "EXTERNAL-IP", "OS-IMAGE", "KERNEL-VERSION", "CONTAINER-RUNTIME"]);
      rows = list.map(function (n) {
        var ready = n.status.conditions.filter(function (c) { return c.type === "Ready"; })[0];
        var st = ready && ready.status === "True" ? "Ready" : "NotReady";
        if (n.spec.unschedulable) st += ",SchedulingDisabled";
        var roles = "node-role.kubernetes.io/control-plane" in n.metadata.labels ? "control-plane" : "<none>";
        var r = [n.metadata.name, st, roles, age(now - n._t), n.status.nodeInfo.kubeletVersion];
        if (wide) r = r.concat([n.status.addresses[0].address, "<none>", n.status.nodeInfo.osImage, n.status.nodeInfo.kernelVersion, n.status.nodeInfo.containerRuntimeVersion]);
        return r;
      });
    }
    if (o.showLabels) {
      head = head.concat(["LABELS"]);
      rows = rows.map(function (r, i) { var l = list[i].metadata.labels || {}, k = Object.keys(l).sort(); return r.concat([k.length ? k.map(function (x) { return x + "=" + l[x]; }).join(",") : "<none>"]); });
    }
    if (nsCol) head = ["NAMESPACE"].concat(head);
    return [head].concat(rows);
  }

  function hpaTargets(h) {
    var cur = ((h.status.currentMetrics || [])[0] || {}).resource;
    var v = cur && cur.current && cur.current.averageUtilization != null ? cur.current.averageUtilization + "%" : "<unknown>";
    return "cpu: " + v + "/" + KL.hpaUtil.cpuTarget(h) + "%";
  }

  function parse(line) {
    var dd = line.indexOf(" -- "), rest = null;
    if (dd >= 0) { rest = line.slice(dd + 4).trim().split(/\s+/); line = line.slice(0, dd); }
    // a quoted -p '…' / --patch '…' argument may contain spaces: keep it as one token
    var quoted = null;
    line = line.replace(/(\s(?:-p|--patch)\s+)(['"])(.*?)\2/, function (m, a, q, body) { quoted = body; return a + "__PATCH__"; });
    var t = line.trim().split(/\s+/), o = { args: [], flags: {}, multi: {}, rest: rest };
    for (var i = 0; i < t.length; i++) {
      var a = t[i];
      if (a === "-o" || a === "--output") o.flags.o = t[++i];
      else if (a === "-n" || a === "--namespace") o.flags.n = t[++i];
      else if (a === "-f" || a === "--filename") o.flags.f = t[++i];
      else if (a === "-A" || a === "--all-namespaces") o.flags.A = true;
      else if (a === "-p" && t[0] === "patch") { var pv0 = t[++i]; o.flags.p = pv0 === "__PATCH__" ? quoted : pv0; }
      else if (a === "-p" || a === "--previous") o.flags.previous = true;
      else if (a === "-l" || a === "--selector") o.flags.l = t[++i];
      else if (a === "-p" || a === "--patch") { var pv = t[++i]; o.flags.p = pv === "__PATCH__" ? quoted : pv; }
      else if (/^--?[\w-]+=/.test(a)) { var kv = a.replace(/^--?/, "").split("="); o.flags[kv[0]] = kv.slice(1).join("="); (o.multi[kv[0]] = o.multi[kv[0]] || []).push(kv.slice(1).join("=")); }
      else if (/^--[\w-]+$/.test(a)) o.flags[a.slice(2)] = true;
      else o.args.push(a);
    }
    return o;
  }
  // "deployment/web" or "deployment web" → { kind, name }
  function target(args, i) {
    var a = args[i] || "";
    if (a.indexOf("/") > 0) { var p = a.split("/"); return { kind: KINDS[p[0]], name: p[1] }; }
    return { kind: KINDS[a], name: args[i + 1] };
  }
  function notFound(sim, kind, name) { sim.print('Error from server (NotFound): ' + (kind ? resName(kind) : "resource") + ' "' + name + '" not found'); }

  // simple request → reply, output computed when the reply arrives
  function request(sim, verb, label, p, code, onReply, replyLabel) {
    sim.send({
      from: "kubectl", to: "api", tone: "kubectl", label: label, sub: p,
      apply: function () {
        sim.send({ from: "api", to: "kubectl", tone: "reply", label: replyLabel || String(code) + " OK", apply: function () { sim.print(onReply()); } });
      },
      log: { who: "kubectl", verb: verb, path: p, code: code }
    });
  }

  function exec(sim, line, opts) {
    opts = opts || {};
    sim.print("$ kubectl " + line);
    var p = parse(line), verb = p.args[0], ns = p.flags.n || "default";

    // ---------------- get
    if (verb === "get") {
      var spec = p.args[1] || "", one = null;
      if (spec.indexOf("/") > 0) one = target(p.args, 1);
      else if (p.args[2] && KINDS[spec]) one = { kind: KINDS[spec], name: p.args[2] };
      if (one) { getOne(sim, one, ns, p.flags.o); return; }
      var sel = p.flags.l ? parseSel(p.flags.l) : null;
      var kinds = spec === "all" ? ["Pod", "Service", "Deployment", "ReplicaSet"] : spec.split(",").map(function (k) { return KINDS[k]; });
      if (!kinds.length || kinds.some(function (k) { return !k; })) { sim.print('error: the server doesn\'t have a resource type "' + spec + '"'); return; }
      var paths = kinds.map(function (k) { return path(k, ns); });
      request(sim, "GET", "GET " + (spec === "all" ? "all" : kinds.map(function (k) { return k.toLowerCase() + "s"; }).join(",")), paths[0] + (paths.length > 1 ? " …" : ""), 200, function () {
        var out = [], multi = kinds.length > 1;
        kinds.forEach(function (k) {
          var rows = rowsFor(sim, k, { ns: ns, wide: p.flags.o === "wide", all: p.flags.A, prefix: multi, sel: sel, showLabels: p.flags["show-labels"] });
          if (!rows) { if (!multi) out.push("No resources found in " + ns + " namespace."); return; }
          if (out.length) out.push("");
          out = out.concat(table(rows));
        });
        if (multi && !out.length) out.push("No resources found in " + ns + " namespace.");
        return out;
      }, "200 " + kinds.map(function (k) { return LIST[k]; }).join(", "));
      return;
    }

    // ---------------- apply
    if (verb === "apply") {
      var base = (p.flags.f || "").split("/").pop();
      if (!opts.objects && KL.addonFiles && KL.addonFiles[base]) { KL.addonFiles[base](sim); return; }
      var objs = opts.objects || (opts.files && opts.files[p.flags.f]);
      if (!objs) { sim.print('error: the path "' + (p.flags.f || "") + '" does not exist'); return; }
      objs.forEach(function (obj) {
        var kind = obj.kind, objNs = obj.metadata.namespace || ns, existing = sim.get(kind, objNs, obj.metadata.name);
        if (existing) { applyUpdate(sim, existing, obj, objNs); return; }
        var fresh = KL.simutil.clone(obj);
        sim.send({
          from: "kubectl", to: "api", tone: "kubectl", label: "POST " + kind.toLowerCase(), sub: path(kind, objNs),
          apply: function () { sim.create(fresh, "kubectl", { to: "kubectl", label: "201 Created", sub: kind + " " + obj.metadata.name, out: TYPE[kind] + "/" + obj.metadata.name + " created" }); },
          log: { who: "kubectl", verb: "POST", path: path(kind, objNs), code: 201 }
        });
      });
      return;
    }

    // ---------------- delete
    if (verb === "delete" && p.flags.f) {
      var dobjs = opts.files && opts.files[p.flags.f];
      if (!dobjs) { sim.print('error: the path "' + p.flags.f + '" does not exist'); return; }
      dobjs.forEach(function (o) { exec2(sim, "delete " + o.kind.toLowerCase() + " " + o.metadata.name); });
      return;
    }
    if (verb === "delete") {
      var tg = target(p.args, 1), obj = tg.kind && sim.get(tg.kind, ns, tg.name);
      if (tg.kind && p.args.length > 3 && p.args[1].indexOf("/") < 0) {      // delete pod a b c
        p.args.slice(2).forEach(function (nm) { exec2(sim, "delete " + p.args[1] + " " + nm + (p.flags.n ? " -n " + p.flags.n : "")); });
        return;
      }
      if (!obj) { notFound(sim, tg.kind, tg.name); return; }
      var dout = [TYPE[tg.kind] + ' "' + tg.name + '" deleted'];
      // kubectl delete waits until the object is really gone; a PVC still used by a pod stays (finalizer)
      if (tg.kind === "PersistentVolumeClaim" && KL.pvcUsers && KL.pvcUsers(sim, obj).length)
        dout.push("(kubectl keeps waiting here: the kubernetes.io/pvc-protection finalizer holds the PVC while " + KL.pvcUsers(sim, obj).map(function (x) { return x.metadata.name; }).join(", ") + " uses it; press Ctrl+C to stop waiting)");
      sim.send({
        from: "kubectl", to: "api", tone: "kubectl", label: "DELETE " + tg.kind.toLowerCase(), sub: path(tg.kind, ns, tg.name),
        apply: function () { sim.del(obj, "kubectl", { to: "kubectl", label: "200 OK", out: dout }); },
        log: { who: "kubectl", verb: "DELETE", path: path(tg.kind, ns, tg.name), code: 200 }
      });
      return;
    }

    // ---------------- scale
    if (verb === "scale") {
      var st = target(p.args, 1), d = sim.get("Deployment", ns, st.name), n = parseInt(p.flags.replicas, 10);
      if (!d) { notFound(sim, "Deployment", st.name); return; }
      sim.send({
        from: "kubectl", to: "api", tone: "kubectl", label: "PATCH scale", sub: "deployments/" + st.name + "/scale → replicas: " + n,
        apply: function () { sim.update(d, "kubectl", function (o) { o.spec.replicas = n; }, { spec: true, reply: { to: "kubectl", label: "200 OK", out: "deployment.apps/" + st.name + " scaled" } }); },
        log: { who: "kubectl", verb: "PATCH", path: path("Deployment", ns, st.name) + "/scale", code: 200 }
      });
      return;
    }

    // ---------------- set image
    if (verb === "set" && p.args[1] === "image") {
      var it = target(p.args, 2), dep = sim.get("Deployment", ns, it.name);
      var pair = p.args[it.name === p.args[3] ? 4 : 3] || "", cname = pair.split("=")[0], img = pair.split("=").slice(1).join("=");
      if (!dep) { notFound(sim, "Deployment", it.name); return; }
      sim.send({
        from: "kubectl", to: "api", tone: "kubectl", label: "PATCH deployment", sub: "image " + cname + " → " + img,
        apply: function () {
          sim.update(dep, "kubectl", function (o) { o.spec.template.spec.containers.forEach(function (c) { if (c.name === cname) c.image = img; }); },
            { spec: true, reply: { to: "kubectl", label: "200 OK", out: "deployment.apps/" + it.name + " image updated" } });
        },
        log: { who: "kubectl", verb: "PATCH", path: path("Deployment", ns, it.name), code: 200 }
      });
      return;
    }

    // ---------------- rollout status | history | undo
    if (verb === "rollout") {
      var sub = p.args[1], rt = target(p.args, 2), rd = sim.get("Deployment", ns, rt.name);
      if (!rd) { notFound(sim, "Deployment", rt.name); return; }
      var rss = function () { return sim.list("ReplicaSet", ns).filter(function (r) { var o = KL.simutil.owner(r); return o && o.uid === rd.metadata.uid; }); };
      if (sub === "status") {
        request(sim, "GET", "GET deployment", path("Deployment", ns, rt.name), 200, function () {
          var s = rd.status || {}, want = rd.spec.replicas, upd = s.updatedReplicas || 0, rep = s.replicas || 0, av = s.availableReplicas || 0;
          var name = '"' + rt.name + '"';
          if ((s.observedGeneration || 0) < rd.metadata.generation) return ["Waiting for deployment spec update to be observed...", "(kubectl keeps waiting here; press Ctrl+C to stop)"];
          if (upd < want) return ["Waiting for deployment " + name + " rollout to finish: " + upd + " out of " + want + " new replicas have been updated...", "(kubectl keeps waiting here; press Ctrl+C to stop)"];
          if (rep > upd) return ["Waiting for deployment " + name + " rollout to finish: " + (rep - upd) + " old replicas are pending termination...", "(kubectl keeps waiting here; press Ctrl+C to stop)"];
          if (av < upd) return ["Waiting for deployment " + name + " rollout to finish: " + av + " of " + upd + " updated replicas are available...", "(kubectl keeps waiting here; press Ctrl+C to stop)"];
          return ["deployment " + name + " successfully rolled out"];
        }, "200 Deployment");
        return;
      }
      if (sub === "history") {
        request(sim, "GET", "GET replicasets", path("ReplicaSet", ns), 200, function () {
          var rows = rss().map(function (r) { return [KL.simutil.rev(r), "<none>"]; }).sort(function (a, b) { return a[0] - b[0]; });
          return ["deployment.apps/" + rt.name].concat(table([["REVISION", "CHANGE-CAUSE"]].concat(rows)));
        }, "200 ReplicaSetList");
        return;
      }
      if (sub === "restart") {
        sim.send({
          from: "kubectl", to: "api", tone: "kubectl", label: "PATCH deployment", sub: "template annotation restartedAt (new pod template)",
          apply: function () {
            sim.update(rd, "kubectl", function (o) {
              var m = o.spec.template.metadata;
              m.annotations = Object.assign({}, m.annotations, { "kubectl.kubernetes.io/restartedAt": KL.simutil.iso(sim.t) });
            }, { spec: true, reply: { to: "kubectl", label: "200 OK", out: "deployment.apps/" + rt.name + " restarted" } });
          },
          log: { who: "kubectl", verb: "PATCH", path: path("Deployment", ns, rt.name), code: 200 }
        });
        return;
      }
      if (sub === "undo") {
        sim.send({
          from: "kubectl", to: "api", tone: "kubectl", label: "GET replicasets", sub: "find the previous revision",
          apply: function () {
            var list = rss().sort(function (a, b) { return KL.simutil.rev(b) - KL.simutil.rev(a); });
            var prev = list[1];
            if (!prev) { sim.send({ from: "api", to: "kubectl", tone: "reply", label: "200 ReplicaSetList", apply: function () { sim.print("error: no rollout history found for deployment \"" + rt.name + "\""); } }); return; }
            sim.send({
              from: "kubectl", to: "api", tone: "kubectl", label: "PATCH deployment", sub: "template ← revision " + KL.simutil.rev(prev) + " (" + prev.spec.template.spec.containers[0].image + ")",
              apply: function () {
                var tpl = KL.simutil.clone(prev.spec.template);
                delete tpl.metadata.labels["pod-template-hash"];
                sim.update(rd, "kubectl", function (o) { o.spec.template = tpl; }, { spec: true, reply: { to: "kubectl", label: "200 OK", out: "deployment.apps/" + rt.name + " rolled back" } });
              },
              log: { who: "kubectl", verb: "PATCH", path: path("Deployment", ns, rt.name), code: 200 }
            });
          },
          log: { who: "kubectl", verb: "GET", path: path("ReplicaSet", ns), code: 200 }
        });
        return;
      }
    }

    // ---------------- expose
    if (verb === "expose") {
      var et = target(p.args, 1), ed = sim.get("Deployment", ns, et.name), port = parseInt(p.flags.port, 10);
      if (!ed) { notFound(sim, "Deployment", et.name); return; }
      var svc = {
        apiVersion: "v1", kind: "Service", metadata: { name: p.flags.name || et.name, namespace: ns, labels: Object.assign({}, ed.metadata.labels) },
        spec: { selector: Object.assign({}, ed.spec.selector.matchLabels), ports: [{ port: port, protocol: "TCP", targetPort: parseInt(p.flags["target-port"] || port, 10) }] }
      };
      sim.send({
        from: "kubectl", to: "api", tone: "kubectl", label: "POST service", sub: path("Service", ns),
        apply: function () { sim.create(svc, "kubectl", { to: "kubectl", label: "201 Created", sub: "Service " + svc.metadata.name, out: "service/" + svc.metadata.name + " exposed" }); },
        log: { who: "kubectl", verb: "POST", path: path("Service", ns), code: 201 }
      });
      return;
    }

    // ---------------- run (a single pod)
    if (verb === "run") {
      var pname = p.args[1], image = p.flags.image;
      var plabels = { run: pname };
      if (p.flags.labels) { plabels = {}; p.flags.labels.split(",").forEach(function (kv) { var q = kv.split("="); plabels[q[0]] = q.slice(1).join("="); }); }
      var pod = { apiVersion: "v1", kind: "Pod", metadata: { name: pname, namespace: ns, labels: plabels },
        spec: { containers: [{ name: pname, image: image }] } };
      if (/^(Never|OnFailure)$/.test(p.flags.restart || "")) pod.spec.restartPolicy = p.flags.restart;
      if (p.rest) pod.spec.containers[0][p.flags.command ? "command" : "args"] = p.rest;
      sim.send({
        from: "kubectl", to: "api", tone: "kubectl", label: "POST pod", sub: path("Pod", ns),
        apply: function () { sim.create(pod, "kubectl", { to: "kubectl", label: "201 Created", sub: "Pod " + pname, out: "pod/" + pname + " created" }); },
        log: { who: "kubectl", verb: "POST", path: path("Pod", ns), code: 201 }
      });
      return;
    }

    // ---------------- logs (the API server fetches them from the kubelet on the pod's node)
    if (verb === "logs") {
      var lp = sim.get("Pod", ns, p.args[1]);
      if (!lp) { notFound(sim, "Pod", p.args[1]); return; }
      var lw = ((lp.status.containerStatuses || [])[0] || {}).state;
      lw = lw && lw.waiting && lw.waiting.reason;
      if (!lp.spec.nodeName || /^(ContainerCreating|CreateContainerConfigError|ErrImagePull|ImagePullBackOff)$/.test(lw || "")) {
        request(sim, "GET", "GET log", "pods/" + lp.metadata.name + "/log", 400, function () {
          return ['Error from server (BadRequest): container "' + lp.spec.containers[0].name + '" in pod "' + lp.metadata.name + '" is waiting to start: ' + (lw || "ContainerCreating")];
        }, "400 Bad Request");
        return;
      }
      var kb = "kubelet:" + lp.spec.nodeName;
      sim.send({
        from: "kubectl", to: "api", tone: "kubectl", label: "GET log", sub: "pods/" + lp.metadata.name + "/log" + (p.flags.previous ? "?previous=true" : ""),
        apply: function () {
          sim.send({
            from: "api", to: kb, tone: "kubectl", label: "get logs", sub: "from containerd on " + lp.spec.nodeName,
            apply: function () {
              sim.send({ from: kb, to: "api", tone: "reply", label: "log stream", apply: function () {
                sim.send({ from: "api", to: "kubectl", tone: "reply", label: "200 OK", apply: function () { var l = KL.containerLogs(lp, p.flags.previous); sim.print(l.length ? l : ["(no output)"]); } });
              } });
            }
          });
        },
        log: { who: "kubectl", verb: "GET", path: path("Pod", ns, lp.metadata.name) + "/log", code: 200 }
      });
      return;
    }

    // ---------------- exec: run a command in a pod (here: wget a Service by name)
    if (verb === "exec") {
      var xp = sim.get("Pod", ns, p.args[1]);
      if (!xp) { notFound(sim, "Pod", p.args[1]); return; }
      var cmd = (p.rest || []).join(" "), url = /https?:\/\/([\w.-]+)(?::(\d+))?/.exec(cmd);
      var node = xp.spec.nodeName, me = "pod:" + xp.metadata.name;
      var xcs = (xp.status.containerStatuses || [])[0];
      if (!xcs || !xcs.state || !xcs.state.running || !node) { sim.print('error: unable to upgrade connection: container not found ("' + xp.spec.containers[0].name + '")'); return; }
      sim.send({
        from: "kubectl", to: "api", tone: "kubectl", label: "POST exec", sub: "pods/" + xp.metadata.name + "/exec",
        apply: function () {
          sim.send({
            from: "api", to: "kubelet:" + node, tone: "kubectl", label: "exec stream", sub: "run: " + cmd.slice(0, 32),
            apply: function () {
              if (url) { netCall(sim, xp, me, node, url[1], url[2] ? +url[2] : 80, { timeout: /--timeout|\s-T\s/.test(cmd) }); return; }
              var outp = execOutput(sim, xp, p.rest || []);
              sim.send({ from: "kubelet:" + node, to: "kubectl", via: ["api"], tone: "reply", label: "output", sub: cmd.slice(0, 32), apply: function () { sim.print(outp); } });
            }
          });
        },
        log: { who: "kubectl", verb: "POST", path: path("Pod", ns, xp.metadata.name) + "/exec", code: 101 }
      });
      return;
    }
    if (verb === "label") { labelCmd(sim, p, ns); return; }
    if (verb === "create" && p.args[1] === "deployment") { createDeployment(sim, p, ns); return; }
    if (verb === "create" && (p.args[1] === "configmap" || p.args[1] === "cm" || p.args[1] === "secret")) { createConfig(sim, p, ns); return; }
    if (verb === "patch") { patchCmd(sim, p, ns); return; }
    if (verb === "top") { topCmd(sim, p, ns); return; }
    if (verb === "autoscale") { autoscale(sim, p, ns); return; }
    if (verb === "describe") { describeCmd(sim, target(p.args, 1), ns); return; }
    if (verb === "explain") { explain(sim, p.args[1] || ""); return; }
    if (verb === "cordon" || verb === "uncordon") { cordon(sim, p.args[1], verb === "cordon", null); return; }
    if (verb === "drain") { drain(sim, p); return; }
    if (verb === "set" && p.args[1] === "resources") { setResources(sim, p, ns); return; }
    if (!verb) return;
    sim.print('error: unknown command "' + verb + '" for "kubectl" (type help for what Kube Lab supports)');
  }
  // run another command without echoing it (used by delete -f)
  function exec2(sim, line) { var o = sim.out.length; exec(sim, line, {}); sim.out.splice(o, 1); }

  function parseSel(s) { var o = {}; s.split(",").forEach(function (kv) { var p = kv.split("="); o[p[0]] = p[1]; }); return o; }
  function shortType(kind) { return TYPE[kind].split(".")[0]; }
  function rfc(isoStr) { return new Date(isoStr).toUTCString().replace("GMT", "+0000"); }
  function kv(k, v, pad) { return k + " ".repeat(Math.max(1, pad - k.length)) + v; }
  function labelsLines(title, labels, pad) {
    var ks = Object.keys(labels || {});
    if (!ks.length) return [kv(title, "<none>", pad)];
    return ks.map(function (k, i) { return (i ? " ".repeat(pad) : title + " ".repeat(Math.max(1, pad - title.length))) + k + "=" + labels[k]; });
  }

  function getOne(sim, t, ns, out) {
    if (!t.kind) { sim.print("error: the server doesn't have that resource type"); return; }
    request(sim, "GET", "GET " + t.kind.toLowerCase(), path(t.kind, ns, t.name), 200, function () {
      var obj = sim.get(t.kind, ns, t.name);
      if (!obj) return ["Error from server (NotFound): " + resName(t.kind) + ' "' + t.name + '" not found'];
      if (out === "yaml") return KL.yaml.lines(obj).map(function (l) { return l.str; });
      return table(rowsFor(sim, t.kind, { ns: ns, wide: out === "wide", name: t.name }));
    }, "200 " + t.kind);
  }

  // apply on an object that exists: change only what differs ("configured"), or report "unchanged"
  function applyUpdate(sim, existing, obj, ns) {
    var kind = obj.kind, name = obj.metadata.name, want = KL.simutil.clone(obj), canon = KL.simutil.canon, change = null;
    if (kind === "Deployment") {
      KL.withDefaults(sim, want);
      if (canon(want.spec.template) !== canon(existing.spec.template) || want.spec.replicas !== existing.spec.replicas)
        change = function (o) { o.spec.replicas = want.spec.replicas; o.spec.template = want.spec.template; };
    } else if (kind === "Service") {
      var ports = function (x) { return canon(x.spec.ports.map(function (q) { return q.port; })); };
      if (canon(want.spec.selector) !== canon(existing.spec.selector) || ports(want) !== ports(existing))
        change = function (o) { o.spec.selector = want.spec.selector; o.spec.ports = want.spec.ports.map(function (q) { return Object.assign({ protocol: "TCP", targetPort: q.port }, q); }); };
    } else if (kind === "ConfigMap" || kind === "Secret") {
      KL.withDefaults(sim, want);
      if (canon(want.data || {}) !== canon(existing.data || {})) change = function (o) { o.data = want.data; };
    } else if (kind === "PersistentVolumeClaim") {
      KL.withDefaults(sim, want);
      var req = function (x) { return (((x.spec.resources || {}).requests) || {}).storage; };
      if (canon(want.spec.accessModes) !== canon(existing.spec.accessModes) || want.spec.storageClassName !== existing.spec.storageClassName || req(want) !== req(existing)) {
        sim.print('The PersistentVolumeClaim "' + name + '" is invalid: spec: Forbidden: spec is immutable after creation except resources.requests and volumeAttributesClassName for bound claims' + (req(want) !== req(existing) ? " (and in Kube Lab: the standard StorageClass has allowVolumeExpansion: false)" : ""));
        return;
      }
    } else if (kind === "StorageClass") {
      if (canon([want.provisioner, want.reclaimPolicy, want.volumeBindingMode]) !== canon([existing.provisioner, existing.reclaimPolicy, existing.volumeBindingMode])) {
        sim.print('The StorageClass "' + name + '" is invalid: parameters, provisioner, reclaimPolicy and volumeBindingMode are immutable (Forbidden: updates to these fields are forbidden)');
        return;
      }
    } else if (kind === "NetworkPolicy") {
      KL.withDefaults(sim, want);
      if (canon(want.spec) !== canon(existing.spec)) change = function (o) { o.spec = want.spec; };
    } else if (kind === "Ingress" || kind === "HorizontalPodAutoscaler") {
      KL.withDefaults(sim, want);
      if (canon(want.spec) !== canon(existing.spec)) change = function (o) { o.spec = want.spec; };
    } else if (kind === "Pod" && canon(want.spec.containers.map(function (c) { return [c.image, c.command]; })) !== canon(existing.spec.containers.map(function (c) { return [c.image, c.command]; }))) {
      sim.print('The Pod "' + name + '" is invalid: spec: Forbidden: pod updates may not change fields other than `spec.containers[*].image` … (in Kube Lab: delete the pod and apply again)');
      return;
    }
    if (!change) { sim.print(TYPE[kind] + "/" + name + " unchanged"); return; }
    sim.send({
      from: "kubectl", to: "api", tone: "kubectl", label: "PATCH " + kind.toLowerCase(), sub: "apply: only what changed",
      apply: function () { sim.update(existing, "kubectl", change, { spec: !/^(ConfigMap|Secret|Service|Pod|NetworkPolicy)$/.test(kind), reply: { to: "kubectl", label: "200 OK", out: TYPE[kind] + "/" + name + " configured" } }); },
      log: { who: "kubectl", verb: "PATCH", path: path(kind, ns, name), code: 200 }
    });
  }

  // kubectl label TYPE NAME k=v [k2=v2] [k-] [--overwrite]
  function labelCmd(sim, p, ns) {
    var t = target(p.args, 1), rest = p.args.slice(p.args[1] && p.args[1].indexOf("/") > 0 ? 2 : 3), obj = t.kind && sim.get(t.kind, ns, t.name);
    if (!t.kind) { sim.print("error: the server doesn't have that resource type"); return; }
    if (!obj) { notFound(sim, t.kind, t.name); return; }
    var set = {}, del = [];
    rest.forEach(function (a) { if (/-$/.test(a)) del.push(a.slice(0, -1)); else if (a.indexOf("=") > 0) set[a.split("=")[0]] = a.split("=").slice(1).join("="); });
    var clash = Object.keys(set).filter(function (k) { return k in (obj.metadata.labels || {}) && obj.metadata.labels[k] !== set[k]; })[0];
    if (clash && !p.flags.overwrite) { sim.print("error: '" + clash + "' already has a value (" + obj.metadata.labels[clash] + "), and --overwrite is false"); return; }
    if (!Object.keys(set).length && !del.length) { sim.print("error: at least one label update is required"); return; }
    sim.send({
      from: "kubectl", to: "api", tone: "kubectl", label: "PATCH " + t.kind.toLowerCase(), sub: "labels: " + Object.keys(set).map(function (k) { return k + "=" + set[k]; }).concat(del.map(function (k) { return k + "-"; })).join(" "),
      apply: function () {
        sim.update(obj, "kubectl", function (o) {
          o.metadata.labels = Object.assign({}, o.metadata.labels, set);
          del.forEach(function (k) { delete o.metadata.labels[k]; });
        }, { reply: { to: "kubectl", label: "200 OK", out: shortType(t.kind) + "/" + t.name + " labeled" } });
      },
      log: { who: "kubectl", verb: "PATCH", path: path(t.kind, ns, t.name), code: 200 }
    });
  }

  function createDeployment(sim, p, ns) {
    var name = p.args[2], image = p.flags.image;
    if (!name || !image) { sim.print('error: required flag(s) "image" not set   (usage: create deployment NAME --image=IMAGE [--replicas=N] [--port=P] [-- COMMAND ...])'); return; }
    if (sim.get("Deployment", ns, name)) { sim.print('error: failed to create deployment: deployments.apps "' + name + '" already exists'); return; }
    var c = { name: image.split("/").pop().split(":")[0].replace(/[^a-z0-9-]/g, "-"), image: image };
    if (p.rest) c.command = p.rest;
    if (p.flags.port) c.ports = [{ containerPort: parseInt(p.flags.port, 10) }];
    var d = { apiVersion: "apps/v1", kind: "Deployment", metadata: { name: name, labels: { app: name } },
      spec: { replicas: parseInt(p.flags.replicas || "1", 10), selector: { matchLabels: { app: name } },
        template: { metadata: { labels: { app: name } }, spec: { containers: [c] } } } };
    sim.send({
      from: "kubectl", to: "api", tone: "kubectl", label: "POST deployment", sub: path("Deployment", ns),
      apply: function () { sim.create(d, "kubectl", { to: "kubectl", label: "201 Created", sub: "Deployment " + name, out: "deployment.apps/" + name + " created" }); },
      log: { who: "kubectl", verb: "POST", path: path("Deployment", ns), code: 201 }
    });
  }

  function setResources(sim, p, ns) {
    var t = target(p.args, 2), d = sim.get("Deployment", ns, t.name), req = p.flags.requests || "";
    if (!d) { notFound(sim, "Deployment", t.name); return; }
    var r = parseSel(req);
    sim.send({
      from: "kubectl", to: "api", tone: "kubectl", label: "PATCH deployment", sub: "requests " + req,
      apply: function () {
        sim.update(d, "kubectl", function (o) { o.spec.template.spec.containers.forEach(function (c) { c.resources = { requests: r }; }); },
          { spec: true, reply: { to: "kubectl", label: "200 OK", out: "deployment.apps/" + t.name + " resource requirements updated" } });
      },
      log: { who: "kubectl", verb: "PATCH", path: path("Deployment", ns, t.name), code: 200 }
    });
  }

  function cordon(sim, nodeName, on, then) {
    var n = sim.get("Node", "", nodeName);
    if (!n) { sim.print('Error from server (NotFound): nodes "' + nodeName + '" not found'); return; }
    if (!!n.spec.unschedulable === on) { sim.print("node/" + nodeName + " already " + (on ? "cordoned" : "uncordoned")); if (then) then(); return; }
    sim.send({
      from: "kubectl", to: "api", tone: "kubectl", label: "PATCH node", sub: nodeName + ": unschedulable=" + on,
      apply: function () {
        var msg = "node/" + nodeName + " " + (on ? "cordoned" : "uncordoned");
        // drain prints "cordoned" right away, before it starts evicting
        sim.update(n, "kubectl", function (o) { if (on) o.spec.unschedulable = true; else delete o.spec.unschedulable; },
          then ? null : { reply: { to: "kubectl", label: "200 OK", out: msg } });
        if (then) { sim.print(msg); then(); }
      },
      log: { who: "kubectl", verb: "PATCH", path: "/api/v1/nodes/" + nodeName, code: 200 }
    });
  }

  // drain = cordon + evict every pod on the node (DaemonSet pods are skipped with --ignore-daemonsets)
  function drain(sim, p) {
    var nodeName = p.args[1], n = sim.get("Node", "", nodeName);
    if (!n) { sim.print('Error from server (NotFound): nodes "' + nodeName + '" not found'); return; }
    var pods = sim.list("Pod").filter(function (x) { return x.spec.nodeName === nodeName && !x.metadata.deletionTimestamp; });
    var ds = pods.filter(function (x) { return /^(kube-proxy|kindnet)-/.test(x.metadata.name); });
    var mirror = pods.filter(function (x) { return x.metadata.namespace === "kube-system" && /-kind-control-plane$/.test(x.metadata.name); });
    var bare = pods.filter(function (x) { return ds.indexOf(x) < 0 && mirror.indexOf(x) < 0 && !KL.simutil.owner(x); });
    var evict = pods.filter(function (x) { return ds.indexOf(x) < 0 && mirror.indexOf(x) < 0 && bare.indexOf(x) < 0; });
    var nm = function (x) { return x.metadata.namespace + "/" + x.metadata.name; };
    cordon(sim, nodeName, true, function () {
      var errs = [];
      if (ds.length && !p.flags["ignore-daemonsets"]) errs.push("cannot delete DaemonSet-managed Pods (use --ignore-daemonsets to ignore): " + ds.map(nm).join(", "));
      if (bare.length && !p.flags.force) errs.push("cannot delete Pods that declare no controller (use --force to override): " + bare.map(nm).join(", "));
      if (errs.length) { sim.print(['error: unable to drain node "' + nodeName + '" due to error: ' + errs.join(", "), "There are pending nodes to be drained:", " " + nodeName]); return; }
      var list = evict.concat(p.flags.force ? bare : []);
      if (!list.length) { sim.print("node/" + nodeName + " drained"); return; }
      sim.send({
        from: "kubectl", to: "api", tone: "kubectl", label: "evict ×" + list.length, sub: "POST pods/…/eviction",
        apply: function () {
          var lines = [];
          if (ds.length) lines.push("Warning: ignoring DaemonSet-managed Pods: " + ds.map(nm).join(", "));
          list.forEach(function (x) { lines.push("evicting pod " + nm(x)); });
          list.forEach(function (x) { if (sim.get("Pod", x.metadata.namespace, x.metadata.name) === x) sim.del(x, "kubectl"); lines.push("pod/" + x.metadata.name + " evicted"); });
          lines.push("node/" + nodeName + " drained");
          sim.send({ from: "api", to: "kubectl", tone: "reply", label: "201 Created ×" + list.length, apply: function () { sim.print(lines); } });
        },
        log: { who: "kubectl", verb: "POST", path: "/api/v1/namespaces/default/pods/…/eviction", code: 201 }
      });
    });
  }

  function explain(sim, what) {
    var parts = what.split("."), kind = KINDS[(parts[0] || "").toLowerCase()];
    if (!kind) { sim.print('error: couldn\'t find resource for "' + parts[0] + '"  (try: explain pod.spec.nodeName)'); return; }
    var field = parts.slice(1).join("."), doc = KL.yaml.doc(kind, field || "kind");
    var group = { Deployment: "apps", ReplicaSet: "apps", EndpointSlice: "discovery.k8s.io", Ingress: "networking.k8s.io", IngressClass: "networking.k8s.io", HorizontalPodAutoscaler: "autoscaling",
      StorageClass: "storage.k8s.io", NetworkPolicy: "networking.k8s.io" }[kind];
    var out = [];
    if (group) out.push("GROUP:      " + group);
    out.push("KIND:       " + kind, "VERSION:    " + (kind === "HorizontalPodAutoscaler" ? "v2" : "v1"), "");
    if (field) out.push("FIELD: " + parts[parts.length - 1], "");
    out.push("DESCRIPTION (short version, from Kube Lab's notes):", "    " + (doc || "No note for this field in Kube Lab. On a real cluster, kubectl explain prints the full API docs."));
    sim.print(out);
  }

  // ---------------- describe (real kubectl layout, the important parts)
  function eventsFor(sim, obj) {
    var key = obj.kind.toLowerCase() + "/" + obj.metadata.name;
    var ev = sim.events.filter(function (e) { return e.object === key; });
    if (!ev.length) return ["Events:                   <none>"];
    var rows = [["Type", "Reason", "Age", "From", "Message"], ["----", "------", "----", "----", "-------"]].concat(ev.map(function (e) { return [e.type, e.reason, age(sim.t - e.t), e.source, e.message]; }));
    return ["Events:"].concat(table(rows).map(function (l) { return "  " + l; }));
  }
  function describeCmd(sim, t, ns) {
    if (!t.kind) { sim.print("error: the server doesn't have that resource type"); return; }
    request(sim, "GET", "GET " + t.kind.toLowerCase(), path(t.kind, ns, t.name) + " + events", 200, function () {
      var o = sim.get(t.kind, ns, t.name);
      if (!o) return ["Error from server (NotFound): " + resName(t.kind) + ' "' + t.name + '" not found'];
      if (t.kind === "Pod") return describePod(sim, o);
      if (t.kind === "Deployment") return describeDeploy(sim, o);
      if (t.kind === "Node") return describeNode(sim, o);
      if (t.kind === "Service") return describeSvc(sim, o);
      if (t.kind === "ConfigMap" || t.kind === "Secret") return describeConfig(sim, o);
      if (t.kind === "Ingress") return describeIngress(sim, o);
      if (t.kind === "HorizontalPodAutoscaler") return describeHpa(sim, o);
      if (t.kind === "PersistentVolumeClaim") return describePvc(sim, o);
      if (t.kind === "PersistentVolume") return describePv(sim, o);
      if (t.kind === "StorageClass") return describeSc(sim, o);
      if (t.kind === "NetworkPolicy" && KL.describeNetpol) return KL.describeNetpol(sim, o);
      return KL.yaml.lines(o).map(function (l) { return l.str; });
    }, "200 " + t.kind);
  }
  function stateLines(prefix, st) {
    if (!st) return [];
    if (st.running) return [kv(prefix + "State:", "Running", 20), kv("      Started:", rfc(st.running.startedAt), 20)];
    if (st.waiting) return [kv(prefix + "State:", "Waiting", 20), kv("      Reason:", st.waiting.reason, 20)];
    if (st.terminated) return [kv(prefix + "State:", "Terminated", 20), kv("      Reason:", st.terminated.reason, 20), kv("      Exit Code:", st.terminated.exitCode, 20),
      kv("      Started:", rfc(st.terminated.startedAt), 20), kv("      Finished:", rfc(st.terminated.finishedAt), 20)];
    return [];
  }
  function describePod(sim, p) {
    var c = p.spec.containers[0], cs = (p.status.containerStatuses || [])[0], ow = KL.simutil.owner(p), P = 18;
    var node = p.spec.nodeName ? p.spec.nodeName + "/" + sim.get("Node", "", p.spec.nodeName).status.addresses[0].address : "<none>";
    var out = [kv("Name:", p.metadata.name, P), kv("Namespace:", p.metadata.namespace, P), kv("Priority:", 0, P), kv("Service Account:", "default", P),
      kv("Node:", node, P), kv("Start Time:", p.status.startTime ? rfc(p.status.startTime) : "<none>", P)]
      .concat(labelsLines("Labels:", p.metadata.labels, P))
      .concat([kv("Annotations:", "<none>", P), kv("Status:", p.metadata.deletionTimestamp ? "Terminating" : p.status.phase, P), kv("IP:", p.status.podIP || "", P)]);
    if (p.status.podIP) out.push("IPs:", "  IP:  " + p.status.podIP);
    if (ow) out.push(kv("Controlled By:", ow.kind + "/" + ow.name, P));
    out.push("Containers:", "  " + c.name + ":");
    if (cs && cs.containerID) out.push(kv("    Container ID:", cs.containerID, 20));
    out.push(kv("    Image:", c.image, 20));
    if (cs && cs.imageID) out.push(kv("    Image ID:", cs.imageID, 20));
    if (c.ports) out.push(kv("    Port:", c.ports[0].containerPort + "/TCP", 20));
    if (c.command) { out.push("    Command:"); c.command.forEach(function (x) { out.push("      " + x); }); }
    out = out.concat(stateLines("    ", cs && cs.state));
    if (cs && cs.lastState) out = out.concat(stateLines("    Last ", cs.lastState));
    out.push(kv("    Ready:", cs && cs.ready ? "True" : "False", 20), kv("    Restart Count:", cs ? cs.restartCount : 0, 20));
    var lim = c.resources && c.resources.limits, rq = c.resources && c.resources.requests;
    if (lim) { out.push("    Limits:"); Object.keys(lim).forEach(function (k) { out.push(kv("      " + k + ":", lim[k], 20)); }); }
    if (rq) { out.push("    Requests:"); Object.keys(rq).forEach(function (k) { out.push(kv("      " + k + ":", rq[k], 20)); }); }
    if (c.livenessProbe) out.push(kv("    Liveness:", probeDesc(c.livenessProbe), 20));
    if (c.readinessProbe) out.push(kv("    Readiness:", probeDesc(c.readinessProbe), 20));
    out = out.concat(envLines(c, "    ", 20));
    if (p.status.conditions && p.status.conditions.length) {
      out.push("Conditions:");
      out = out.concat(table([["  Type", "Status"]].concat(p.status.conditions.map(function (x) { return ["  " + x.type, x.status]; }))));
    }
    out = out.concat(volumeLines(p.spec.volumes));
    out.push(kv("QoS Class:", p.status.qosClass || "BestEffort", 29), kv("Node-Selectors:", "<none>", 29),
      kv("Tolerations:", "node.kubernetes.io/not-ready:NoExecute op=Exists for 300s", 29), " ".repeat(29) + "node.kubernetes.io/unreachable:NoExecute op=Exists for 300s");
    return out.concat(eventsFor(sim, p));
  }
  function probeDesc(p) {
    var how = p.exec ? "exec [" + p.exec.command.join(" ") + "]" : p.httpGet ? "http-get http://:" + p.httpGet.port + (p.httpGet.path || "/") : "tcp-socket :" + (p.tcpSocket || {}).port;
    return how + " delay=" + (p.initialDelaySeconds || 0) + "s timeout=" + (p.timeoutSeconds || 1) + "s period=" + (p.periodSeconds || 10) + "s #success=" + (p.successThreshold || 1) + " #failure=" + (p.failureThreshold || 3);
  }
  function describeDeploy(sim, d) {
    var s = d.status || {}, P = 24, c = d.spec.template.spec.containers[0], ru = d.spec.strategy.rollingUpdate;
    var rss = sim.list("ReplicaSet", d.metadata.namespace).filter(function (r) { var o = KL.simutil.owner(r); return o && o.uid === d.metadata.uid; });
    var hash = KL.templateHash(d), cur = rss.filter(function (r) { return r.metadata.labels["pod-template-hash"] === hash; })[0];
    var olds = rss.filter(function (r) { return r !== cur && r.spec.replicas > 0; });
    var fmt = function (r) { return r.metadata.name + " (" + (r.status.replicas || 0) + "/" + r.spec.replicas + " replicas created)"; };
    var out = [kv("Name:", d.metadata.name, P), kv("Namespace:", d.metadata.namespace, P), kv("CreationTimestamp:", rfc(d.metadata.creationTimestamp), P)]
      .concat(labelsLines("Labels:", d.metadata.labels, P))
      .concat([kv("Annotations:", "deployment.kubernetes.io/revision: " + ((d.metadata.annotations || {})["deployment.kubernetes.io/revision"] || "1"), P)])
      .concat(labelsLines("Selector:", d.spec.selector.matchLabels, P))
      .concat([kv("Replicas:", d.spec.replicas + " desired | " + (s.updatedReplicas || 0) + " updated | " + (s.replicas || 0) + " total | " + (s.availableReplicas || 0) + " available | " + (s.unavailableReplicas || 0) + " unavailable", P),
        kv("StrategyType:", d.spec.strategy.type, P), kv("MinReadySeconds:", 0, P), kv("RollingUpdateStrategy:", ru.maxUnavailable + " max unavailable, " + ru.maxSurge + " max surge", P),
        "Pod Template:"])
      .concat(labelsLines("  Labels:", d.spec.template.metadata.labels, 11))
      .concat(["  Containers:", "   " + c.name + ":", kv("    Image:", c.image, 18)]);
    if (c.ports) out.push(kv("    Port:", c.ports[0].containerPort + "/TCP", 18));
    if (c.command) out.push(kv("    Command:", c.command.join(" "), 18));
    var rq = c.resources && c.resources.requests;
    if (rq) out.push("    Requests:", "      cpu:  " + rq.cpu);
    var vl = volumeLines(d.spec.template.spec.volumes, "  ");
    out = out.concat(envLines(c, "    ", 18)).concat(vl.length ? vl : [kv("  Volumes:", "<none>", 18)]);
    if (s.conditions) {
      out.push("Conditions:");
      out = out.concat(table([["  Type", "Status", "Reason"], ["  ----", "------", "------"]].concat(s.conditions.map(function (x) { return ["  " + x.type, x.status, x.reason]; }))));
    }
    out.push(kv("OldReplicaSets:", olds.length ? olds.map(fmt).join(", ") : "<none>", 17), kv("NewReplicaSet:", cur ? fmt(cur) : "<none>", 17));
    return out.concat(eventsFor(sim, d));
  }
  function describeNode(sim, n) {
    var P = 20, pods = sim.list("Pod").filter(function (p) { return p.spec.nodeName === n.metadata.name && !p.metadata.deletionTimestamp; });
    var cpu = pods.reduce(function (a, p) { return a + KL.podCpu(p); }, 0), alloc = KL.simutil.cpuMilli(n.status.allocatable.cpu);
    var roles = "node-role.kubernetes.io/control-plane" in n.metadata.labels ? "control-plane" : "<none>";
    var taints = (n.spec.taints || []).map(function (t) { return t.key + ":" + t.effect; }).concat(n.spec.unschedulable ? ["node.kubernetes.io/unschedulable:NoSchedule"] : []);
    var out = [kv("Name:", n.metadata.name, P), kv("Roles:", roles, P)].concat(labelsLines("Labels:", n.metadata.labels, P))
      .concat([kv("CreationTimestamp:", rfc(n.metadata.creationTimestamp), P), kv("Taints:", taints.join(", ") || "<none>", P),
        kv("Unschedulable:", n.spec.unschedulable ? "true" : "false", P), "Conditions:"])
      .concat(table([["  Type", "Status", "Reason", "Message"], ["  ----", "------", "------", "-------"]].concat(n.status.conditions.map(function (c) { return ["  " + c.type, c.status, c.reason || "", c.message || ""]; }))))
      .concat(["Addresses:", "  InternalIP:  " + n.status.addresses[0].address, "  Hostname:    " + n.metadata.name,
        "Capacity:", "  cpu:     " + n.status.capacity.cpu, "  memory:  " + n.status.capacity.memory, "  pods:    " + n.status.capacity.pods,
        "Allocatable:", "  cpu:     " + n.status.allocatable.cpu, "  memory:  " + n.status.allocatable.memory, "  pods:    " + n.status.allocatable.pods,
        "System Info:", "  Kernel Version:             " + n.status.nodeInfo.kernelVersion, "  OS Image:                   " + n.status.nodeInfo.osImage,
        "  Container Runtime Version:  " + n.status.nodeInfo.containerRuntimeVersion, "  Kubelet Version:            " + n.status.nodeInfo.kubeletVersion,
        kv("PodCIDR:", n.spec.podCIDR, 18), "Non-terminated Pods:          (" + pods.length + " in total)"])
      .concat(table([["  Namespace", "Name", "CPU Requests", "Age"], ["  ---------", "----", "------------", "---"]].concat(pods.map(function (p) {
        var c = KL.podCpu(p); return ["  " + p.metadata.namespace, p.metadata.name, c ? c + "m (" + Math.round(c * 100 / alloc) + "%)" : "0 (0%)", age(sim.t - p._t)];
      }))))
      .concat(["Allocated resources:", "  Resource  Requests", "  --------  --------", "  cpu       " + cpu + "m (" + Math.round(cpu * 100 / alloc) + "%)"]);
    return out.concat(eventsFor(sim, n));
  }
  function describeSvc(sim, s) {
    var P = 26, port = s.spec.ports[0];
    var slice = sim.list("EndpointSlice", s.metadata.namespace).filter(function (e) { return e.metadata.labels["kubernetes.io/service-name"] === s.metadata.name; })[0];
    var eps = slice ? slice.endpoints.filter(function (e) { return e.conditions.ready; }).map(function (e) { return e.addresses[0] + ":" + port.targetPort; }).join(",") : "";
    return [kv("Name:", s.metadata.name, P), kv("Namespace:", s.metadata.namespace, P)].concat(labelsLines("Labels:", s.metadata.labels, P))
      .concat([kv("Annotations:", "<none>", P)]).concat(labelsLines("Selector:", s.spec.selector, P))
      .concat([kv("Type:", s.spec.type, P), kv("IP Family Policy:", "SingleStack", P), kv("IP Families:", "IPv4", P), kv("IP:", s.spec.clusterIP, P), kv("IPs:", s.spec.clusterIP, P),
        kv("Port:", (port.name || "<unset>") + "  " + port.port + "/" + port.protocol, P), kv("TargetPort:", port.targetPort + "/" + port.protocol, P),
        kv("Endpoints:", eps || "<none>", P), kv("Session Affinity:", "None", P), kv("Internal Traffic Policy:", "Cluster", P)])
      .concat(eventsFor(sim, s));
  }


  // ---------------- env vars, mounts and volumes in describe output
  function envLines(c, ind, pad) {
    var out = [];
    if (c.envFrom && c.envFrom.length) {
      out.push(ind + "Environment Variables from:");
      c.envFrom.forEach(function (e) { var r = e.configMapRef || e.secretRef; out.push(ind + "  " + r.name + "  " + (e.configMapRef ? "ConfigMap" : "Secret") + "  Optional: " + !!r.optional); });
    }
    if (!c.env || !c.env.length) out.push(kv(ind + "Environment:", "<none>", pad));
    else {
      out.push(ind + "Environment:");
      var w = Math.max.apply(null, c.env.map(function (e) { return e.name.length; })) + 3;
      c.env.forEach(function (e) {
        var vf = e.valueFrom || {}, v = e.value;
        if (vf.configMapKeyRef) v = "<set to the key '" + vf.configMapKeyRef.key + "' of config map '" + vf.configMapKeyRef.name + "'>  Optional: " + !!vf.configMapKeyRef.optional;
        if (vf.secretKeyRef) v = "<set to the key '" + vf.secretKeyRef.key + "' in secret '" + vf.secretKeyRef.name + "'>  Optional: " + !!vf.secretKeyRef.optional;
        out.push(kv(ind + "  " + e.name + ":", v, ind.length + 2 + w));
      });
    }
    var mounts = c.volumeMounts || [];
    if (!mounts.length) out.push(kv(ind + "Mounts:", "<none>", pad));
    else { out.push(ind + "Mounts:"); mounts.forEach(function (m) { out.push(ind + "  " + m.mountPath + " from " + m.name + " (" + (m.readOnly ? "ro" : "rw") + ")"); }); }
    return out;
  }
  function volumeLines(vols, ind) {
    ind = ind || "";
    if (!vols || !vols.length) return [];
    var out = [ind + "Volumes:"];
    vols.forEach(function (v) {
      out.push(ind + "  " + v.name + ":");
      if (v.configMap) out.push(kv(ind + "    Type:", "ConfigMap (a volume populated by a ConfigMap)", 15 + ind.length), kv(ind + "    Name:", v.configMap.name, 15 + ind.length), kv(ind + "    Optional:", !!v.configMap.optional, 15 + ind.length));
      else if (v.secret) out.push(kv(ind + "    Type:", "Secret (a volume populated by a Secret)", 16 + ind.length), kv(ind + "    SecretName:", v.secret.secretName, 16 + ind.length), kv(ind + "    Optional:", !!v.secret.optional, 16 + ind.length));
      else if (v.persistentVolumeClaim) out.push(kv(ind + "    Type:", "PersistentVolumeClaim (a reference to a PersistentVolumeClaim in the same namespace)", 16 + ind.length), kv(ind + "    ClaimName:", v.persistentVolumeClaim.claimName, 16 + ind.length), kv(ind + "    ReadOnly:", !!v.persistentVolumeClaim.readOnly, 16 + ind.length));
      else out.push(kv(ind + "    Type:", "EmptyDir (a temporary directory that shares a pod's lifetime)", 15 + ind.length));
    });
    return out;
  }

  // ---------------- exec: what a command prints inside the container
  function execOutput(sim, pod, argv) {
    var cmd = argv[0] || "", c = pod.spec.containers[0];
    if (cmd === "env" || cmd === "printenv") {
      var env = [["PATH", "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"], ["HOSTNAME", pod.metadata.name]].concat(pod._env || [])
        .concat([["KUBERNETES_SERVICE_HOST", "10.96.0.1"], ["KUBERNETES_SERVICE_PORT", "443"], ["KUBERNETES_PORT", "tcp://10.96.0.1:443"], ["HOME", "/root"]]);
      if (argv[1]) {
        var vals = argv.slice(1).map(function (n) { var hit = env.filter(function (kv) { return kv[0] === n; })[0]; return hit ? hit[1] : null; }).filter(function (v) { return v != null; });
        return vals.length ? vals : ["command terminated with exit code 1"];
      }
      return env.map(function (kv) { return kv[0] + "=" + kv[1]; });
    }
    if (cmd === "sh" && argv[1] === "-c") {
      var script = argv.slice(2).join(" ").replace(/^['"]|['"]$/g, ""), outAll = [];
      script.split(/\s*(?:;|&&)\s*/).filter(Boolean).forEach(function (part) {
        var w = /^echo\s+(.*?)\s*(>>?)\s*(\S+)$/.exec(part);
        var expand = function (t) { return t.replace(/^['"]|['"]$/g, "").replace(/\$\(hostname\)|\$\{?HOSTNAME\}?/g, pod.metadata.name).replace(/\$\(date\)/g, new Date(KL.simutil.iso(sim.t)).toUTCString()); };
        if (w) { outAll = outAll.concat(writeFile(pod, w[3], expand(w[1]), w[2] === ">>")); return; }
        if (/^echo\s/.test(part)) { outAll.push(expand(part.slice(5))); return; }
        if (/^sleep\s/.test(part)) return;
        outAll = outAll.concat(execOutput(sim, pod, part.split(/\s+/)));
      });
      return outAll;
    }
    if (cmd === "cat" || cmd === "ls") {
      var target = (argv[1] || "").replace(/\/+$/, "");
      if (cmd === "cat" && target === "/etc/resolv.conf") return ["search " + pod.metadata.namespace + ".svc.cluster.local svc.cluster.local cluster.local", "nameserver 10.96.0.10", "options ndots:5"];
      var mounts = c.volumeMounts || [], files = pod._files || {};
      for (var i = 0; i < mounts.length; i++) {
        var mp = mounts[i].mountPath.replace(/\/+$/, ""), data = files[mounts[i].name] || {};
        if (cmd === "ls" && target === mp) return [Object.keys(data).sort().join("  ") || ""];
        if (cmd === "cat" && target.indexOf(mp + "/") === 0) {
          var key = target.slice(mp.length + 1);
          if ((pod._disks || {})[mounts[i].name] && key in data && data._by && data._by[key] && data._by[key] !== pod.metadata.uid) { sim.flags = sim.flags || {}; sim.flags["pvc:survived"] = 1; }
          return key in data ? String(data[key]).split("\n") : ["cat: can't open '" + target + "': No such file or directory", "command terminated with exit code 1"];
        }
      }
      // not on a volume: the container's own writable layer (gone when the pod is replaced)
      var scr = pod._scratch || {};
      if (cmd === "cat" && target in scr) return String(scr[target]).split("\n");
      if (cmd === "ls") {
        var here = Object.keys(scr).filter(function (f) { return f.slice(0, f.lastIndexOf("/")) === target; }).map(function (f) { return f.slice(f.lastIndexOf("/") + 1); });
        if (here.length) return [here.sort().join("  ")];
        if (/^\/(tmp|root|var|etc)?$/.test(target)) return [""];
      }
      return [cmd + ": " + (cmd === "cat" ? "can't open '" + target + "'" : target) + ": No such file or directory", "command terminated with exit code 1"];
    }
    return ["(Kube Lab's exec knows: env, printenv NAME, cat FILE, ls DIR, sh -c 'echo TEXT > FILE', wget -qO- http://SERVICE)"];
  }
  // echo TEXT > FILE inside the container: a PVC volume keeps it; ConfigMap/Secret volumes are read-only;
  // anywhere else it lands in the container's writable layer, which is lost with the pod.
  function writeFile(pod, file, text, append) {
    var mounts = pod.spec.containers[0].volumeMounts || [];
    for (var i = 0; i < mounts.length; i++) {
      var mp = mounts[i].mountPath.replace(/\/+$/, "");
      if (file.indexOf(mp + "/") !== 0) continue;
      if (!(pod._disks || {})[mounts[i].name]) return ["sh: can't create " + file + ": Read-only file system", "command terminated with exit code 1"];
      var disk = pod._files[mounts[i].name], key = file.slice(mp.length + 1);
      disk[key] = append && key in disk ? disk[key] + "\n" + text : text;
      Object.defineProperty(disk, "_by", { value: disk._by || {}, enumerable: false, configurable: true });
      disk._by[key] = pod.metadata.uid;      // who wrote it (for the playground challenge; not a file)
      return [];
    }
    pod._scratch = pod._scratch || {};
    pod._scratch[file] = append && file in pod._scratch ? pod._scratch[file] + "\n" + text : text;
    return [];
  }

  // ---------------- create configmap | secret generic  (--from-literal=KEY=VALUE, repeatable)
  function createConfig(sim, p, ns) {
    var isSecret = p.args[1] === "secret", name = isSecret ? p.args[3] : p.args[2];
    if (isSecret && p.args[2] !== "generic") { sim.print("error: in Kube Lab use: create secret generic NAME --from-literal=KEY=VALUE"); return; }
    if (!name) { sim.print("error: exactly one NAME is required, got 0"); return; }
    var kind = isSecret ? "Secret" : "ConfigMap";
    if (sim.get(kind, ns, name)) { sim.print("error: failed to create " + kind.toLowerCase() + ": " + resName(kind) + ' "' + name + '" already exists'); return; }
    var data = {};
    (p.multi["from-literal"] || []).forEach(function (kvs) { var i = kvs.indexOf("="); if (i > 0) data[kvs.slice(0, i)] = kvs.slice(i + 1).replace(/^(['"])(.*)\1$/, "$2"); });
    if (!Object.keys(data).length && p.flags["from-literal"] == null) { /* an empty ConfigMap is allowed */ }
    var obj = { apiVersion: "v1", kind: kind, metadata: { name: name, namespace: ns } };
    if (isSecret) { obj.type = "Opaque"; obj.data = {}; Object.keys(data).forEach(function (k) { obj.data[k] = KL.simutil.b64(data[k]); }); }
    else obj.data = data;
    if (p.flags["dry-run"] && p.flags.o === "yaml") { sim.print(KL.yaml.lines(obj).map(function (l) { return l.str; })); return; }
    sim.send({
      from: "kubectl", to: "api", tone: "kubectl", label: "POST " + kind.toLowerCase(), sub: path(kind, ns),
      apply: function () { sim.create(obj, "kubectl", { to: "kubectl", label: "201 Created", sub: kind + " " + name, out: TYPE[kind] + "/" + name + " created" }); },
      log: { who: "kubectl", verb: "POST", path: path(kind, ns), code: 201 }
    });
  }

  // ---------------- patch (merge patch: data / stringData of a ConfigMap or Secret, spec fields of others)
  function patchCmd(sim, p, ns) {
    var t = target(p.args, 1), obj = t.kind && sim.get(t.kind, ns, t.name), patch;
    if (!obj) { notFound(sim, t.kind, t.name); return; }
    try { patch = JSON.parse(p.flags.p || ""); } catch (e) { sim.print("error: unable to parse \"" + (p.flags.p || "") + "\": not valid JSON (example: -p '{\"data\":{\"COLOR\":\"green\"}}')"); return; }
    var merge = function (dst, src) {
      Object.keys(src).forEach(function (k) {
        if (src[k] === null) delete dst[k];
        else if (src[k] && typeof src[k] === "object" && !Array.isArray(src[k]) && dst[k] && typeof dst[k] === "object") merge(dst[k], src[k]);
        else dst[k] = src[k];
      });
    };
    var after = KL.simutil.clone(obj);
    if (patch.stringData) { after.data = after.data || {}; Object.keys(patch.stringData).forEach(function (k) { after.data[k] = KL.simutil.b64(patch.stringData[k]); }); delete patch.stringData; }
    merge(after, patch);
    var keys = ["data", "spec", "metadata"], same = keys.every(function (k) { return KL.simutil.canon(after[k]) === KL.simutil.canon(obj[k]); });
    if (same) { sim.print(TYPE[t.kind] + "/" + t.name + " patched (no change)"); return; }
    sim.send({
      from: "kubectl", to: "api", tone: "kubectl", label: "PATCH " + t.kind.toLowerCase(), sub: (p.flags.p || "").slice(0, 40),
      apply: function () {
        var specChanged = KL.simutil.canon(after.spec) !== KL.simutil.canon(obj.spec);
        sim.update(obj, "kubectl", function (o) { keys.forEach(function (k) { if (after[k] !== undefined) o[k] = after[k]; else delete o[k]; }); },
          { spec: specChanged && !/^(ConfigMap|Secret|Pod|Service)$/.test(t.kind), reply: { to: "kubectl", label: "200 OK", out: TYPE[t.kind] + "/" + t.name + " patched" } });
      },
      log: { who: "kubectl", verb: "PATCH", path: path(t.kind, ns, t.name), code: 200 }
    });
  }

  // ---------------- top pods | nodes (Metrics API, served by metrics-server through the API server)
  function topCmd(sim, p, ns) {
    var what = KINDS[p.args[1] || ""];
    if (what !== "Pod" && what !== "Node") { sim.print("error: in Kube Lab: top pods | top nodes"); return; }
    var ok = KL.metricsReady && KL.metricsReady(sim);
    sim.send({
      from: "kubectl", to: ok ? "ms" : "api", via: ok ? ["api"] : null, tone: "kubectl", label: "GET " + (what === "Pod" ? "pods" : "nodes") + ".metrics.k8s.io", sub: ok ? "API server → metrics-server" : "Metrics API",
      apply: function () {
        sim.send({
          from: ok ? "ms" : "api", to: "kubectl", via: ok ? ["api"] : null, tone: "reply", label: ok ? "200 OK" : "404 Not Found",
          apply: function () {
            if (!ok) { sim.print("error: Metrics API not available"); return; }
            if (sim.metricsAt == null) { sim.print("error: metrics not available yet"); return; }
            var MEM = 3916, base = function (n) { return n === "kind-control-plane" ? [182, 640] : [24, 172]; };
            if (what === "Node") {
              sim.print(table([["NAME", "CPU(cores)", "CPU(%)", "MEMORY(bytes)", "MEMORY(%)"]].concat(sim.list("Node").map(function (n) {
                var b = base(n.metadata.name), cpu = b[0], mem = b[1];
                if (sim.down[n.metadata.name]) return [n.metadata.name, "<unknown>", "<unknown>", "<unknown>", "<unknown>"];
                sim.list("Pod").forEach(function (x) { var m = x.spec.nodeName === n.metadata.name && KL.podMetrics(sim, x); if (m) { cpu += m.cpu; mem += m.mem; } });
                return [n.metadata.name, cpu + "m", Math.round(cpu / 20) + "%", mem + "Mi", Math.round(mem * 100 / MEM) + "%"];
              }))));
              return;
            }
            var rows = sim.list("Pod", p.flags.A ? null : ns).map(function (x) { var m = KL.podMetrics(sim, x); return m && [x.metadata.name, m.cpu + "m", m.mem + "Mi", x.metadata.namespace]; }).filter(Boolean);
            if (p.args[2]) rows = rows.filter(function (r) { return r[0] === p.args[2]; });
            if (!rows.length) { sim.print(p.args[2] ? ['Error from server (NotFound): podmetrics.metrics.k8s.io "' + ns + "/" + p.args[2] + '" not found'] : ["No resources found in " + ns + " namespace."]); return; }
            sim.print(table([(p.flags.A ? ["NAMESPACE"] : []).concat(["NAME", "CPU(cores)", "MEMORY(bytes)"])].concat(rows.map(function (r) { return (p.flags.A ? [r[3]] : []).concat(r.slice(0, 3)); }))));
          }
        });
      },
      log: { who: "kubectl", verb: "GET", path: "/apis/metrics.k8s.io/v1beta1/" + (what === "Pod" ? "namespaces/" + ns + "/pods" : "nodes"), code: ok ? 200 : 404 }
    });
  }

  // ---------------- autoscale deployment NAME --cpu-percent=50 --min=1 --max=10
  function autoscale(sim, p, ns) {
    var t = target(p.args, 1), d = sim.get("Deployment", ns, t.name);
    if (!d) { notFound(sim, "Deployment", t.name); return; }
    if (!p.flags.max) { sim.print("error: --max=MAXPODS is required"); return; }
    if (sim.get("HorizontalPodAutoscaler", ns, t.name)) { sim.print('Error from server (AlreadyExists): horizontalpodautoscalers.autoscaling "' + t.name + '" already exists'); return; }
    var pctv = parseInt(p.flags["cpu-percent"] || p.flags.cpu || "80", 10);
    var hpa = { apiVersion: "autoscaling/v2", kind: "HorizontalPodAutoscaler", metadata: { name: t.name, namespace: ns },
      spec: { maxReplicas: parseInt(p.flags.max, 10), minReplicas: parseInt(p.flags.min || "1", 10),
        metrics: [{ type: "Resource", resource: { name: "cpu", target: { type: "Utilization", averageUtilization: pctv } } }],
        scaleTargetRef: { apiVersion: "apps/v1", kind: "Deployment", name: t.name } } };
    sim.send({
      from: "kubectl", to: "api", tone: "kubectl", label: "POST horizontalpodautoscaler", sub: path("HorizontalPodAutoscaler", ns),
      apply: function () { sim.create(hpa, "kubectl", { to: "kubectl", label: "201 Created", sub: "HPA " + t.name, out: "horizontalpodautoscaler.autoscaling/" + t.name + " autoscaled" }); },
      log: { who: "kubectl", verb: "POST", path: path("HorizontalPodAutoscaler", ns), code: 201 }
    });
  }

  // ---------------- describe pvc | pv | storageclass
  function annLines(title, a, pad) {
    var ks = Object.keys(a || {}).sort();
    if (!ks.length) return [kv(title, "<none>", pad)];
    return ks.map(function (k, i) { return (i ? " ".repeat(pad) : title + " ".repeat(Math.max(1, pad - title.length))) + k + ": " + a[k]; });
  }
  function describePvc(sim, c) {
    var P = 15, users = KL.pvcUsers ? KL.pvcUsers(sim, c) : [];
    return [kv("Name:", c.metadata.name, P), kv("Namespace:", c.metadata.namespace, P), kv("StorageClass:", c.spec.storageClassName || "", P),
      kv("Status:", c.metadata.deletionTimestamp ? "Terminating (lasts " + age(sim.t - (Date.parse(c.metadata.deletionTimestamp) - Date.parse(KL.simutil.iso(0))) / 1000) + ")" : c.status.phase, P),
      kv("Volume:", c.spec.volumeName || "", P)]
      .concat(labelsLines("Labels:", c.metadata.labels, P)).concat(annLines("Annotations:", c.metadata.annotations, P))
      .concat([kv("Finalizers:", "[" + (c.metadata.finalizers || []).join(" ") + "]", P), kv("Capacity:", (c.status.capacity || {}).storage || "", P),
        kv("Access Modes:", modes(c.status.accessModes), P), kv("VolumeMode:", c.spec.volumeMode, P),
        kv("Used By:", users.length ? users[0].metadata.name : "<none>", P)])
      .concat(users.slice(1).map(function (u) { return " ".repeat(P) + u.metadata.name; }))
      .concat(eventsFor(sim, c));
  }
  function describePv(sim, v) {
    var P = 19, ref = v.spec.claimRef, pin = KL.pvPin ? KL.pvPin(v) : null;
    var out = [kv("Name:", v.metadata.name, P)].concat(labelsLines("Labels:", v.metadata.labels, P)).concat(annLines("Annotations:", v.metadata.annotations, P))
      .concat([kv("Finalizers:", "[" + (v.metadata.finalizers || []).join(" ") + "]", P), kv("StorageClass:", v.spec.storageClassName || "", P),
        kv("Status:", v.status.phase, P), kv("Claim:", ref ? ref.namespace + "/" + ref.name : "", P), kv("Reclaim Policy:", v.spec.persistentVolumeReclaimPolicy, P),
        kv("Access Modes:", modes(v.spec.accessModes), P), kv("VolumeMode:", v.spec.volumeMode, P), kv("Capacity:", v.spec.capacity.storage, P)]);
    if (pin) out.push("Node Affinity:     ", "  Required Terms:  ", kv("    Term 0:", "kubernetes.io/hostname in [" + pin + "]", P));
    else out.push(kv("Node Affinity:", "<none>", P));
    out.push(kv("Message:", "", P), "Source:");
    if (v.spec.hostPath) out.push(kv("    Type:", "HostPath (bare host directory volume)", P), kv("    Path:", v.spec.hostPath.path, P), kv("    HostPathType:", v.spec.hostPath.type || "", P));
    var ev = eventsFor(sim, v);
    return out.concat(ev.length === 1 ? [kv("Events:", "<none>", P)] : ev);
  }
  function describeSc(sim, c) {
    var P = 22, def = (c.metadata.annotations || {})["storageclass.kubernetes.io/is-default-class"] === "true";
    return [kv("Name:", c.metadata.name, P), kv("IsDefaultClass:", def ? "Yes" : "No", P)].concat(annLines("Annotations:", c.metadata.annotations, P))
      .concat([kv("Provisioner:", c.provisioner, P), kv("Parameters:", "<none>", P), kv("AllowVolumeExpansion:", "<unset>", P), kv("MountOptions:", "<none>", P),
        kv("ReclaimPolicy:", c.reclaimPolicy || "Delete", P), kv("VolumeBindingMode:", c.volumeBindingMode || "Immediate", P), kv("Events:", "<none>", P)]);
  }

  // ---------------- describe configmap | secret | ingress | hpa
  function describeConfig(sim, o) {
    var P = 14, out = [kv("Name:", o.metadata.name, P), kv("Namespace:", o.metadata.namespace, P)].concat(labelsLines("Labels:", o.metadata.labels, P))
      .concat([kv("Annotations:", Object.keys(o.metadata.annotations || {}).length ? Object.keys(o.metadata.annotations).join(", ") : "<none>", P), ""]);
    var data = o.data || {};
    if (o.kind === "Secret") {
      out.push("Type:  " + o.type, "", "Data", "====");
      Object.keys(data).sort().forEach(function (k) { out.push(k + ":  " + KL.simutil.unb64(data[k]).length + " bytes"); });
      return out;
    }
    out.push("Data", "====");
    Object.keys(data).sort().forEach(function (k) { out.push(k + ":", "----", data[k], ""); });
    return out.concat(["", "BinaryData", "====", "", "Events:  <none>"]);
  }
  function describeIngress(sim, i) {
    var P = 18, lb = ((i.status.loadBalancer || {}).ingress || [])[0];
    var out = [kv("Name:", i.metadata.name, P)].concat(labelsLines("Labels:", i.metadata.labels, P)).concat([
      kv("Namespace:", i.metadata.namespace, P), kv("Address:", lb ? lb.hostname || lb.ip : "", P), kv("Ingress Class:", i.spec.ingressClassName || "<none>", P),
      kv("Default backend:", "<default>", P), "Rules:"]);
    var rows = [["  Host", "Path", "Backends"], ["  ----", "----", "--------"]];
    i.spec.rules.forEach(function (r) {
      rows.push(["  " + (r.host || "*"), "", ""]);
      ((r.http && r.http.paths) || []).forEach(function (pth) {
        var b = pth.backend.service, eps = KL.ingressBackends(sim, i.metadata.namespace, b.name, b.port.number);
        var list = eps === null ? "<error: services \"" + b.name + "\" not found>" : "(" + (eps.map(function (e) { return e.ip + ":" + e.port; }).join(",") || "<none>") + ")";
        rows.push(["  ", pth.path, b.name + ":" + b.port.number + " " + list]);
      });
    });
    return out.concat(table(rows).map(function (l) { return l.replace(/\s+$/, ""); })).concat([kv("Annotations:", "<none>", 14)]).concat(eventsFor(sim, i));
  }
  function describeHpa(sim, h) {
    var P = 55, cur = ((h.status.currentMetrics || [])[0] || {}).resource, tgt = KL.hpaUtil.cpuTarget(h);
    var now = cur ? cur.current.averageUtilization + "% (" + cur.current.averageValue + ")" : "<unknown>";
    var out = [kv("Name:", h.metadata.name, P), kv("Namespace:", h.metadata.namespace, P), kv("Labels:", "<none>", P), kv("Annotations:", "<none>", P),
      kv("CreationTimestamp:", rfc(h.metadata.creationTimestamp), P), kv("Reference:", h.spec.scaleTargetRef.kind + "/" + h.spec.scaleTargetRef.name, P),
      kv("Metrics:", "( current / target )", P), kv("  resource cpu on pods  (as a percentage of request):", now + " / " + tgt + "%", P),
      kv("Min replicas:", h.spec.minReplicas, P), kv("Max replicas:", h.spec.maxReplicas, P),
      kv(h.spec.scaleTargetRef.kind + " pods:", (h.status.currentReplicas || 0) + " current / " + (h.status.desiredReplicas || 0) + " desired", P)];
    if (h.status.conditions) {
      out.push("Conditions:");
      out = out.concat(table([["  Type", "Status", "Reason", "Message"], ["  ----", "------", "------", "-------"]].concat(h.status.conditions.map(function (c) { return ["  " + c.type, c.status, c.reason, c.message]; }))));
    }
    return out.concat(eventsFor(sim, h));
  }

  // The data path: DNS lookup via CoreDNS, then the packet hits kube-proxy's rules on the client's node.
  function netCall(sim, pod, me, node, host, port, opts) {
    var short = host.split(".")[0], fqdn = short + "." + pod.metadata.namespace + ".svc.cluster.local";
    var svc = sim.get("Service", pod.metadata.namespace, short);
    // NetworkPolicy: dropped packets get no answer, so the client waits for its timeout
    var timedOut = (opts || {}).timeout ? ["wget: download timed out", "command terminated with exit code 1"]
      : ["(no reply: the packet was dropped. Without --timeout, busybox wget waits a long time here; use wget -qO- --timeout=2 …)"];
    var dnsPod = sim.list("Pod", "kube-system").filter(function (x) { return (x.metadata.labels || {})["k8s-app"] === "kube-dns"; })[0];
    var dnsOk = KL.netAllowed && dnsPod ? KL.netAllowed(sim, pod, dnsPod, 53, "UDP") : { ok: true };
    if (!dnsOk.ok) {
      sim.send({ from: me, to: "dns", tone: "bad", label: "DNS A? " + fqdn + " ✕", sub: "dropped: " + KL.netWhy(dnsOk) + " (port 53)",
        apply: function () { sim.print(["wget: bad address '" + host + "'", "command terminated with exit code 1"]); } });
      return;
    }
    sim.send({
      from: me, to: "dns", tone: "net", label: "DNS A? " + fqdn, sub: "to 10.96.0.10 (kube-dns Service)",
      apply: function () {
        if (!svc) {
          sim.send({ from: "dns", to: me, tone: "net", label: "NXDOMAIN", sub: "no Service named " + short, apply: function () { sim.print("wget: bad address '" + host + "'"); } });
          return;
        }
        var ip = svc.spec.clusterIP;
        sim.send({
          from: "dns", to: me, tone: "net", label: "A " + ip, sub: fqdn,
          apply: function () {
            var eps = ((sim.rules[node] || {})[ip]) || [];
            if (!eps.length) {
              sim.send({ from: me, to: "proxy:" + node, tone: "net", label: "TCP " + ip + ":" + port, sub: "kube-proxy rules: no ready endpoints → REJECT",
                apply: function () { sim.print("wget: can't connect to remote host (" + ip + "): Connection refused"); } });
              return;
            }
            var dst = eps[Math.floor(sim.rand() * eps.length)];
            var tp = sim.list("Pod", pod.metadata.namespace).filter(function (x) { return x.status.podIP === dst; })[0];
            var tport = svc.spec.ports[0].targetPort;
            var np = KL.netAllowed ? KL.netAllowed(sim, pod, tp, tport, "TCP") : { ok: true };
            if (!np.ok) {
              sim.send({ from: me, to: "pod:" + tp.metadata.name, via: ["proxy:" + node], tone: "bad", label: "SYN → " + dst + ":" + tport + " ✕",
                sub: "dropped: " + KL.netWhy(np), apply: function () { sim.flags = sim.flags || {}; sim.flags["blocked:" + svc.metadata.name] = 1; sim.print(timedOut); } });
              return;
            }
            sim.send({
              from: me, to: "pod:" + tp.metadata.name, via: ["proxy:" + node], tone: "net", label: "GET / → " + ip + ":" + port,
              sub: "rules on " + node + ": DNAT → " + dst + ":" + tport,
              apply: function () {
                sim.send({
                  from: "pod:" + tp.metadata.name, to: me, tone: "net", label: "200 OK", sub: "nginx on " + tp.spec.nodeName,
                  apply: function () {
                    sim.flags = sim.flags || {};
                    sim.flags["http:" + svc.metadata.name] = (sim.flags["http:" + svc.metadata.name] || 0) + 1;
                    sim.print(["<!DOCTYPE html>", "<html>", "<head>", "<title>Welcome to nginx!</title>", "…",
                      "# answered by " + tp.metadata.name + " (" + dst + ") on " + tp.spec.nodeName]);
                  }
                });
              }
            });
          }
        });
      }
    });
  }

  KL.kubectl = { exec: exec, parse: parse, age: age, table: table, KINDS: KINDS, execOutput: execOutput };
})();
