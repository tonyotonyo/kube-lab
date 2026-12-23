/* Kube Lab · addons.js
 * Things that don't come with a bare kind cluster, plus the HPA controller:
 *   - ingress-nginx: an Ingress controller. It watches Ingresses, Services and EndpointSlices and proxies HTTP
 *     from outside (port 80 on your Mac → the kind control-plane node) straight to pod IPs.
 *   - metrics-server: a Deployment in kube-system that collects CPU / memory from every kubelet and serves the
 *     Metrics API (kubectl top, the HPA).
 *   - HorizontalPodAutoscaler controller: part of kube-controller-manager (always there).
 *   - curl from your Mac, and a load generator (a pod running a wget loop against a Service adds CPU load to
 *     the pods behind it).
 * Event-driven like the rest of the sim: no periodic loops. A scrape is scheduled (on the 15 s grid) only when
 * something changed; the HPA re-evaluates after a scrape, when an HPA changes, or when a stabilization window ends.
 */
(function () {
  "use strict";

  var U = KL.simutil, X = KL.simx;
  var SCRAPE = 15;            // metrics-server --metric-resolution=15s
  var WINDOW = 300;           // HPA scale-down stabilization window (default)
  var TOL = 0.1;              // HPA tolerance (default)
  var LOAD_M = 610;           // CPU (millicores) the wget loop makes the target pods burn in total

  function kindOf(o) { return o.kind; }
  function cpuOf(c, which) { return U.cpuMilli(c.resources && c.resources[which] && c.resources[which].cpu); }
  function podCmd(p) { var c = p.spec.containers[0]; return (c.command || []).concat(c.args || []).join(" "); }
  function isLoadGen(p) { var cmd = podCmd(p); return /\bwhile\b/.test(cmd) && /\bwget\b/.test(cmd); }

  // ================================================================ installs (kubectl apply -f <manifest>)
  var INGRESS_LINES = [
    "namespace/ingress-nginx created", "serviceaccount/ingress-nginx created", "serviceaccount/ingress-nginx-admission created",
    "role.rbac.authorization.k8s.io/ingress-nginx created", "clusterrole.rbac.authorization.k8s.io/ingress-nginx created",
    "rolebinding.rbac.authorization.k8s.io/ingress-nginx created", "clusterrolebinding.rbac.authorization.k8s.io/ingress-nginx created",
    "configmap/ingress-nginx-controller created", "service/ingress-nginx-controller created", "service/ingress-nginx-controller-admission created",
    "deployment.apps/ingress-nginx-controller created", "job.batch/ingress-nginx-admission-create created", "job.batch/ingress-nginx-admission-patch created",
    "ingressclass.networking.k8s.io/nginx created", "validatingwebhookconfiguration.admissionregistration.k8s.io/ingress-nginx-admission created"
  ];
  var METRICS_LINES = [
    "serviceaccount/metrics-server created", "clusterrole.rbac.authorization.k8s.io/system:aggregated-metrics-reader created",
    "clusterrole.rbac.authorization.k8s.io/system:metrics-server created", "rolebinding.rbac.authorization.k8s.io/metrics-server-auth-reader created",
    "clusterrolebinding.rbac.authorization.k8s.io/metrics-server:system:auth-delegator created", "clusterrolebinding.rbac.authorization.k8s.io/system:metrics-server created",
    "service/metrics-server created", "deployment.apps/metrics-server created", "apiservice.apiregistration.k8s.io/v1beta1.metrics.k8s.io created"
  ];
  function unchanged(lines) { return lines.map(function (l) { return l.replace(/ created$/, " unchanged"); }); }

  // ingress-nginx for kind: one controller pod, pinned to kind-control-plane (nodeSelector ingress-ready=true),
  // where kind maps port 80/443 of your Mac (extraPortMappings). Kube Lab doesn't run a kubelet on the control
  // plane, so the pod is placed and started directly.
  function installIngress(sim) {
    if (sim.addons.ingress) { sim.print(unchanged(INGRESS_LINES)); return; }
    sim.send({
      from: "kubectl", to: "api", tone: "kubectl", label: "POST ×" + INGRESS_LINES.length, sub: "Namespace, RBAC, Services, Deployment, IngressClass …",
      apply: function () {
        sim.create({ apiVersion: "networking.k8s.io/v1", kind: "IngressClass",
          metadata: { name: "nginx", labels: { "app.kubernetes.io/component": "controller", "app.kubernetes.io/instance": "ingress-nginx", "app.kubernetes.io/name": "ingress-nginx" } },
          spec: { controller: "k8s.io/ingress-nginx" } }, "kubectl");
        var pod = sim.create({
          apiVersion: "v1", kind: "Pod",
          metadata: { name: "ingress-nginx-controller-" + sim.suffix(10) + "-" + sim.suffix(5), namespace: "ingress-nginx",
            labels: { "app.kubernetes.io/component": "controller", "app.kubernetes.io/instance": "ingress-nginx", "app.kubernetes.io/name": "ingress-nginx" } },
          spec: { nodeName: "kind-control-plane", nodeSelector: { "ingress-ready": "true", "kubernetes.io/os": "linux" },
            containers: [{ name: "controller", image: "registry.k8s.io/ingress-nginx/controller:v1.13.0",
              args: ["/nginx-ingress-controller", "--election-id=ingress-nginx-leader", "--controller-class=k8s.io/ingress-nginx", "--ingress-class=nginx", "--publish-status-address=localhost"],
              ports: [{ containerPort: 80, hostPort: 80, name: "http" }, { containerPort: 443, hostPort: 443, name: "https" }],
              resources: { requests: { cpu: "100m", memory: "90Mi" } } }] },
          status: { phase: "Pending", containerStatuses: [{ name: "controller", ready: false, restartCount: 0, state: { waiting: { reason: "ContainerCreating" } } }] }
        }, "kubectl");
        sim.addons.ingress = "starting";
        sim.event("Normal", "Scheduled", pod, "default-scheduler", "Successfully assigned ingress-nginx/" + pod.metadata.name + " to kind-control-plane");
        sim.send({ from: "api", to: "kubectl", tone: "reply", label: "201 Created ×" + INGRESS_LINES.length, apply: function () { sim.print(INGRESS_LINES); } });
        sim.send({
          from: "ingress", to: "api", tone: "ctrl", delay: 8, label: "watch Ingress, Service, EndpointSlice", sub: "controller pod started on kind-control-plane",
          apply: function () {
            if (sim.get("Pod", "ingress-nginx", pod.metadata.name) !== pod) return;
            sim.event("Normal", "Pulled", pod, "kubelet", 'Successfully pulled image "registry.k8s.io/ingress-nginx/controller:v1.13.0" in 6.8s');
            sim.event("Normal", "Started", pod, "kubelet", "Started container controller");
            sim.update(pod, "kubelet:kind-control-plane", function (o) {
              o.status = { phase: "Running", podIP: "10.244.0.5", hostIP: "172.18.0.2", startTime: U.iso(sim.t - 8), qosClass: "Burstable",
                conditions: [X.cond("Ready", "True", sim.t), X.cond("ContainersReady", "True", sim.t), X.cond("PodScheduled", "True", sim.t - 8)],
                containerStatuses: [{ name: "controller", image: "registry.k8s.io/ingress-nginx/controller:v1.13.0", ready: true, restartCount: 0, started: true, state: { running: { startedAt: U.iso(sim.t - 1) } } }] };
            });
            sim.addons.ingress = "ready";
            if (sim.controllers.indexOf(ingressCtl) < 0) sim.controllers.push(ingressCtl);
            ingressCtl.reconcile(sim);     // first full list: picks up Ingresses that already exist
          },
          log: { who: "ingress-nginx", verb: "WATCH", path: "/apis/networking.k8s.io/v1/ingresses?watch=1 (+ services, endpointslices)", code: 200 }
        });
      },
      log: { who: "kubectl", verb: "POST", path: "deploy-ingress-nginx.yaml (" + INGRESS_LINES.length + " objects)", code: 201 }
    });
  }

  // metrics-server: a normal Deployment in kube-system (scheduled to a worker, started by its kubelet).
  // On kind it needs --kubelet-insecure-tls (kind's kubelet certificates are self-signed); included here.
  var MS_DEPLOY = {
    apiVersion: "apps/v1", kind: "Deployment",
    metadata: { name: "metrics-server", namespace: "kube-system", labels: { "k8s-app": "metrics-server" } },
    spec: {
      replicas: 1, selector: { matchLabels: { "k8s-app": "metrics-server" } },
      strategy: { type: "RollingUpdate", rollingUpdate: { maxSurge: "25%", maxUnavailable: 0 } },
      template: { metadata: { labels: { "k8s-app": "metrics-server" } }, spec: { containers: [{
        name: "metrics-server", image: "registry.k8s.io/metrics-server/metrics-server:v0.8.0",
        args: ["--cert-dir=/tmp", "--secure-port=10250", "--kubelet-preferred-address-types=InternalIP,ExternalIP,Hostname", "--kubelet-use-node-status-port", "--metric-resolution=15s", "--kubelet-insecure-tls"],
        ports: [{ containerPort: 10250, name: "https" }],
        readinessProbe: { httpGet: { path: "/readyz", port: "https", scheme: "HTTPS" }, initialDelaySeconds: 20, periodSeconds: 10, failureThreshold: 3 },
        resources: { requests: { cpu: "100m", memory: "200Mi" } }
      }] } }
    }
  };
  function installMetrics(sim) {
    if (sim.addons.metrics) { sim.print(unchanged(METRICS_LINES)); return; }
    sim.send({
      from: "kubectl", to: "api", tone: "kubectl", label: "POST ×" + METRICS_LINES.length, sub: "RBAC, Service, Deployment, APIService metrics.k8s.io",
      apply: function () {
        sim.create(U.clone(MS_DEPLOY), "kubectl");
        sim.create({ apiVersion: "v1", kind: "Service", metadata: { name: "metrics-server", namespace: "kube-system", labels: { "k8s-app": "metrics-server" } },
          spec: { selector: { "k8s-app": "metrics-server" }, ports: [{ name: "https", port: 443, protocol: "TCP", targetPort: "https" }] } }, "kubectl");
        sim.addons.metrics = "starting";
        sim.send({ from: "api", to: "kubectl", tone: "reply", label: "201 Created ×" + METRICS_LINES.length, apply: function () { sim.print(METRICS_LINES); } });
      },
      log: { who: "kubectl", verb: "POST", path: "components.yaml (" + METRICS_LINES.length + " objects)", code: 201 }
    });
  }
  function msPod(sim) { return sim.list("Pod", "kube-system").filter(function (p) { return /^metrics-server-/.test(p.metadata.name) && !p.metadata.deletionTimestamp; })[0]; }

  // by file name (kubectl apply -f <path or URL>)
  KL.addonFiles = { "deploy-ingress-nginx.yaml": installIngress, "components.yaml": installMetrics };

  // ================================================================ Ingress controller (ingress-nginx)
  function mine(sim, ing) { return ing.spec.ingressClassName === "nginx" && !!sim.get("IngressClass", "", "nginx"); }
  function backendsOf(sim, ns, svcName, svcPort) {
    var svc = sim.get("Service", ns, svcName);
    if (!svc) return null;
    var port = svc.spec.ports.filter(function (p) { return p.port === svcPort; })[0] || svc.spec.ports[0];
    var slice = sim.list("EndpointSlice", ns).filter(function (e) { return e.metadata.labels["kubernetes.io/service-name"] === svcName; })[0];
    var tp = slice && slice.ports[0] ? slice.ports[0].port : port.targetPort;
    return (slice ? slice.endpoints : []).filter(function (e) { return e.conditions.ready; }).map(function (e) {
      return { ip: e.addresses[0], port: tp, pod: e.targetRef.name, node: e.nodeName };
    });
  }
  KL.ingressBackends = backendsOf;
  var ingressCtl = {
    name: "ingress-nginx", comp: "ingress", label: "ingress-nginx",
    interest: function (w) {
      var k = w.obj.kind;
      return k === "Ingress" || k === "IngressClass" || ((k === "Service" || k === "EndpointSlice") && w.obj.metadata.namespace === "default");
    },
    // Rebuild the routing table from what it just heard (that's the nginx config); write the address into new Ingresses.
    reconcile: function (sim) {
      var conf = { rules: [], backends: {} };
      sim.list("Ingress").forEach(function (ing) {
        if (!mine(sim, ing)) return;
        var ns = ing.metadata.namespace;
        ing.spec.rules.forEach(function (r) {
          ((r.http && r.http.paths) || []).forEach(function (p) {
            var b = p.backend.service, key = ns + "/" + b.name + ":" + b.port.number;
            conf.rules.push({ host: r.host || "*", path: p.path || "/", type: p.pathType || "Prefix", ns: ns, svc: b.name, port: b.port.number, ing: ing.metadata.name, key: key });
            conf.backends[key] = backendsOf(sim, ns, b.name, b.port.number);
          });
        });
        var gk = "ing:gen:" + ing.metadata.uid;
        if (sim.expect[gk] !== ing.metadata.generation) {
          sim.expect[gk] = ing.metadata.generation;
          sim.event("Normal", "Sync", ing, "nginx-ingress-controller", "Scheduled for sync");
        }
        var sk = "ing:st:" + ing.metadata.uid;
        if (!((ing.status.loadBalancer || {}).ingress || []).length && !sim.expect[sk]) {
          sim.expect[sk] = 1;
          sim.send({
            from: "ingress", to: "api", tone: "ctrl", key: "ing-status", label: "update status", sub: ing.metadata.name + ": address localhost",
            apply: function () {
              delete sim.expect[sk];
              if (sim.get("Ingress", ns, ing.metadata.name) !== ing) return;
              sim.update(ing, "ingress-nginx", function (o) { o.status = { loadBalancer: { ingress: [{ hostname: "localhost" }] } }; });
            },
            log: { who: "ingress-nginx", verb: "PUT", path: KL.apiPath("Ingress", ns, ing.metadata.name) + "/status", code: 200 }
          });
        }
      });
      sim.ingConf = conf;
    }
  };

  // ---------------- curl from your Mac
  var PAGE = function (code, text) {
    return ["<html>", "<head><title>" + code + " " + text + "</title></head>", "<body>", "<center><h1>" + code + " " + text + "</h1></center>", "<hr><center>nginx</center>", "</body>", "</html>"];
  };
  function pathMatch(rule, path) {
    if (rule.type === "Exact") return path === rule.path;
    var rp = rule.path.replace(/\/+$/, "");
    if (!rp) return true;
    return path === rp || path.indexOf(rp + "/") === 0;
  }
  function route(conf, host, path) {
    var cands = conf.rules.filter(function (r) { return (r.host === "*" || r.host === host) && pathMatch(r, path); });
    cands.sort(function (a, b) { return ((b.host !== "*") - (a.host !== "*")) || (b.path.length - a.path.length) || ((b.type === "Exact") - (a.type === "Exact")); });
    return cands[0] || null;
  }
  function body(sim, podName, path) {
    var p = sim.get("Pod", "default", podName), c = p && p.spec.containers[0];
    if (!c) return ["(empty reply)"];
    var txt = /-text=(.*)/.exec((c.args || []).join("\n"));
    if (txt) return [txt[1]];
    if (/nginx/.test(c.image)) return ["<!DOCTYPE html>", "<html>", "<head>", "<title>Welcome to nginx!</title>", "…"];
    return ["OK (" + c.image + " answered " + path + ")"];
  }
  KL.curl = function (sim, line) {
    sim.print("$ curl " + line);
    var hm = /-H\s+["']?Host:\s*([\w.-]+)["']?/i.exec(line), clean = line.replace(/-H\s+(["'])[^"']*\1|-H\s+\S+/g, " ");
    var u = /(?:https?:\/\/)?(localhost|127\.0\.0\.1)(?::(\d+))?(\/[^\s]*)?/.exec(clean);
    if (!u) { sim.print("curl: in Kube Lab, curl reaches http://localhost (port 80 on your Mac is mapped to the kind control-plane node)"); return; }
    var port = +(u[2] || 80), path = u[3] || "/", host = hm ? hm[1] : u[1];
    sim.flags = sim.flags || {};
    if (port !== 80) {
      sim.send({ from: "kubectl", to: "ingress", tone: "net", label: "TCP localhost:" + port, sub: "no port mapping for " + port,
        apply: function () { sim.print("curl: (7) Failed to connect to localhost port " + port + " after 0 ms: Couldn't connect to server"); } });
      return;
    }
    if (sim.addons.ingress !== "ready") {
      sim.send({ from: "kubectl", to: "ingress", tone: "net", label: "TCP localhost:80", sub: "→ kind-control-plane:80, nothing listening",
        apply: function () { sim.print("curl: (52) Empty reply from server"); } });
      return;
    }
    var conf = sim.ingConf || { rules: [], backends: {} };
    sim.send({
      from: "kubectl", to: "ingress", tone: "net", label: "GET " + path, sub: "Host: " + host + " → ingress-nginx on kind-control-plane",
      apply: function () {
        var r = route(conf, host, path);
        if (!r) {
          sim.send({ from: "ingress", to: "kubectl", tone: "net", label: "404 Not Found", sub: "no Ingress rule for " + host + path,
            apply: function () { sim.flags["curl:404"] = (sim.flags["curl:404"] || 0) + 1; sim.print(PAGE(404, "Not Found")); } });
          return;
        }
        var eps = conf.backends[r.key];
        if (!eps || !eps.length) {
          sim.send({ from: "ingress", to: "kubectl", tone: "net", label: "503 Service Unavailable", sub: "rule " + r.path + " → " + r.svc + ": no ready endpoints",
            apply: function () { sim.flags["curl:503"] = (sim.flags["curl:503"] || 0) + 1; sim.print(PAGE(503, "Service Temporarily Unavailable")); } });
          return;
        }
        var ep = eps[Math.floor(sim.rand() * eps.length)];
        // NetworkPolicy: the controller pod (namespace ingress-nginx) is just another client of the backend pods
        var ctrl = sim.list("Pod", "ingress-nginx").filter(function (x) { return (x.metadata.labels || {})["app.kubernetes.io/component"] === "controller"; })[0];
        var bpod = sim.get("Pod", "default", ep.pod), np = KL.netAllowed && ctrl && bpod ? KL.netAllowed(sim, ctrl, bpod, ep.port, "TCP") : { ok: true };
        if (!np.ok) {
          sim.send({ from: "ingress", to: "pod:" + ep.pod, tone: "bad", label: "SYN → " + ep.ip + ":" + ep.port + " ✕", sub: "dropped: " + KL.netWhy(np),
            apply: function () {
              sim.send({ from: "ingress", to: "kubectl", tone: "net", label: "504 Gateway Time-out", sub: "upstream " + r.svc + " never answered",
                apply: function () { sim.flags["curl:504"] = (sim.flags["curl:504"] || 0) + 1; sim.print(PAGE(504, "Gateway Time-out")); } });
            } });
          return;
        }
        sim.send({
          from: "ingress", to: "pod:" + ep.pod, tone: "net", label: "GET " + path + " → " + ep.ip + ":" + ep.port,
          sub: "rule " + r.path + " → Service " + r.svc + " → pod IP (no ClusterIP hop)",
          apply: function () {
            sim.send({
              from: "pod:" + ep.pod, to: "ingress", tone: "net", label: "200 OK", sub: ep.pod.split("-").slice(0, -2).join("-") + " on " + ep.node,
              apply: function () {
                sim.send({ from: "ingress", to: "kubectl", tone: "net", label: "200 OK", sub: "from " + r.svc,
                  apply: function () {
                    sim.flags["curl:200"] = (sim.flags["curl:200"] || 0) + 1;
                    sim.flags["curl:200:" + r.svc] = (sim.flags["curl:200:" + r.svc] || 0) + 1;
                    sim.print(body(sim, ep.pod, path).concat(["# answered by " + ep.pod + " (" + ep.ip + ") on " + ep.node + ", via Ingress " + r.ing + " (" + r.path + " → " + r.svc + ")"]));
                  } });
              }
            });
          }
        });
      }
    });
  };

  // ================================================================ load (a wget loop against a Service)
  KL.onContainerStart = function (sim, pod) {
    if (!isLoadGen(pod)) return;
    var m = /https?:\/\/([\w-]+)/.exec(podCmd(pod)), svc = m && m[1];
    if (!svc) return;
    sim.load = sim.load || {};
    sim.load[svc] = { m: LOAD_M, pod: pod.metadata.uid };
    sim.send({ from: "pod:" + pod.metadata.name, to: "proxy:" + pod.spec.nodeName, tone: "net", label: "wget http://" + svc + " (loop)", sub: "~100 requests/s → " + svc + " pods",
      apply: function () { wantScrape(sim); } });
  };
  KL.onContainerStop = function (sim, pod) {
    var l = sim.load || {};
    Object.keys(l).forEach(function (k) { if (l[k].pod === pod.metadata.uid) { delete l[k]; wantScrape(sim); } });
  };

  // ================================================================ metrics-server
  function memMi(p) {
    var img = p.spec.containers[0].image;
    if (/hpa-example/.test(img)) return 11;
    if (/metrics-server/.test(img)) return 18;
    if (/nginx/.test(img)) return 3;
    if (/http-echo/.test(img)) return 2;
    if (/busybox/.test(img)) return 1;
    return 4;
  }
  // What a container burns right now: its share of the load on every Service it's behind, capped by its CPU limit.
  function cpuUsage(sim, p) {
    if (p._stage !== "running" || p.metadata.deletionTimestamp) return null;
    if (isLoadGen(p)) return 3;
    var c = p.spec.containers[0], total = 0;
    if (KL.podReady(p)) Object.keys(sim.load || {}).forEach(function (s) {
      var svc = sim.get("Service", p.metadata.namespace, s);
      if (!svc || !U.matches(svc.spec.selector, p.metadata.labels)) return;
      var n = sim.list("Pod", p.metadata.namespace).filter(function (x) { return U.matches(svc.spec.selector, x.metadata.labels) && KL.podReady(x) && !x.metadata.deletionTimestamp; }).length;
      total += sim.load[s].m / Math.max(1, n);
    });
    var u = Math.round(total) + 1, lim = cpuOf(c, "limits");
    return lim ? Math.min(u, lim) : u;
  }

  // Schedule one scrape at the next 15 s tick: every kubelet reports its pods' usage to metrics-server.
  function wantScrape(sim) {
    if (sim.addons.metrics !== "ready" || sim.expect.scrape) return;
    var live = KL.WORKERS.filter(function (n) { return !sim.down[n]; });
    if (!live.length) return;
    sim.expect.scrape = 1;
    var wait = (Math.floor(sim.t / SCRAPE) + 1) * SCRAPE - sim.t;
    if (wait < 1) wait += SCRAPE;
    wait = Math.round(wait * 100) / 100;
    live.forEach(function (n, i) {
      var count = sim.list("Pod").filter(function (p) { return p.spec.nodeName === n && p._stage === "running"; }).length;
      sim.send({
        from: "kubelet:" + n, to: "ms", tone: "kubelet", delay: wait, label: "CPU + memory", sub: count + " pod" + (count === 1 ? "" : "s") + " (/metrics/resource)",
        apply: i ? null : function () { scrape(sim); },
        log: { who: "metrics-server", verb: "GET", path: "https://" + sim.get("Node", "", n).status.addresses[0].address + ":10250/metrics/resource", code: 200 }
      });
    });
  }
  function scrape(sim) {
    delete sim.expect.scrape;
    sim.metrics = {};
    sim.list("Pod").forEach(function (p) {
      var u = cpuUsage(sim, p);
      if (u == null || sim.down[p.spec.nodeName]) return;
      sim.metrics[p.metadata.uid] = { cpu: u, mem: memMi(p), ready: KL.podReady(p), t: sim.t };
    });
    sim.metricsAt = sim.t;
    sim.list("HorizontalPodAutoscaler").forEach(function (h) { wantHpa(sim, h, 2); });
  }
  KL.podMetrics = function (sim, p) { return (sim.metrics || {})[p.metadata.uid] || null; };
  KL.metricsReady = function (sim) { return sim.addons.metrics === "ready"; };

  // Watches pods (quietly) to know when to scrape again, and notices when its own pod becomes Ready.
  var metricsWatcher = {
    name: "metrics-server", comp: "ms", label: "metrics-server", silent: true,
    interest: function (w, sim) { return !!sim.addons.metrics && w.obj.kind === "Pod" && (w.type !== "MODIFIED" || w.prev !== w.now); },
    reconcile: function (sim) {
      var p = msPod(sim), was = sim.addons.metrics;
      sim.addons.metrics = p && KL.podReady(p) ? "ready" : "starting";
      if (was !== "ready" && sim.addons.metrics === "ready") delete sim.expect.scrape;
      wantScrape(sim);
    }
  };

  // ================================================================ HorizontalPodAutoscaler controller (in kube-controller-manager)
  function targetPods(sim, hpa) {
    var d = sim.get("Deployment", hpa.metadata.namespace, hpa.spec.scaleTargetRef.name);
    if (!d) return [];
    return sim.list("Pod", hpa.metadata.namespace).filter(function (p) { return U.matches(d.spec.selector.matchLabels, p.metadata.labels); });
  }
  function cpuTarget(hpa) {
    var m = (hpa.spec.metrics || []).filter(function (x) { return x.type === "Resource" && x.resource.name === "cpu"; })[0];
    return m ? m.resource.target.averageUtilization : 80;
  }
  function selectorText(d) { return Object.keys(d.spec.selector.matchLabels).map(function (k) { return k + "=" + d.spec.selector.matchLabels[k]; }).join(","); }

  function wantHpa(sim, hpa, delay) {
    var k = "hpa:" + hpa.metadata.uid;
    if (sim.expect[k]) return;
    sim.expect[k] = 1;
    var ns = hpa.metadata.namespace, d = sim.get("Deployment", ns, hpa.spec.scaleTargetRef.name);
    var q = d ? "?labelSelector=" + encodeURIComponent(selectorText(d)) : "";
    var ok = sim.addons.metrics === "ready";
    sim.send({
      from: "cm", to: ok ? "ms" : "api", via: ok ? ["api"] : null, tone: "ctrl", delay: delay || 0,
      label: "GET pod metrics", sub: "metrics.k8s.io" + (d ? ": " + selectorText(d) : "") + (ok ? " (API server → metrics-server)" : ""),
      apply: function () {
        sim.send({
          from: ok ? "ms" : "api", to: "cm", via: ok ? ["api"] : null, tone: "reply",
          label: ok ? "PodMetricsList" : "404 Not Found", sub: ok ? "CPU per pod" : "no metrics API (metrics-server missing)",
          apply: function () { delete sim.expect[k]; if (sim.get("HorizontalPodAutoscaler", ns, hpa.metadata.name) === hpa) evaluate(sim, hpa, ok); }
        });
      },
      log: { who: "HPA controller", verb: "GET", path: "/apis/metrics.k8s.io/v1beta1/namespaces/" + ns + "/pods" + q, code: ok ? 200 : 404 }
    });
  }

  function hpaFail(sim, hpa, reason, msg) {
    var ek = "hpa:fail:" + hpa.metadata.uid;
    if (sim.expect[ek] !== msg) { sim.expect[ek] = msg; sim.event("Warning", reason, hpa, "horizontal-pod-autoscaler", msg); }
    var d = sim.get("Deployment", hpa.metadata.namespace, hpa.spec.scaleTargetRef.name);
    writeStatus(sim, hpa, {
      currentReplicas: d ? d.spec.replicas : 0, desiredReplicas: d ? d.spec.replicas : 0, currentMetrics: null,
      conditions: [
        ["AbleToScale", "True", "SucceededGetScale", "the HPA controller was able to get the target's current scale"],
        ["ScalingActive", "False", reason, msg]
      ]
    });
  }

  function evaluate(sim, hpa, metricsOk) {
    var ns = hpa.metadata.namespace, ref = hpa.spec.scaleTargetRef, d = sim.get("Deployment", ns, ref.name);
    if (!d) return hpaFail(sim, hpa, "FailedGetScale", 'deployments/scale.apps "' + ref.name + '" not found');
    var target = cpuTarget(hpa), pods = targetPods(sim, hpa);
    if (!metricsOk) return hpaFail(sim, hpa, "FailedGetResourceMetric", "failed to get cpu utilization: unable to get metrics for resource cpu: unable to fetch metrics from resource metrics API: the server could not find the requested resource (get pods.metrics.k8s.io)");
    var noReq = pods.filter(function (p) { return !cpuOf(p.spec.containers[0], "requests"); })[0];
    if (noReq) return hpaFail(sim, hpa, "FailedGetResourceMetric", "failed to get cpu utilization: missing request for cpu in container " + noReq.spec.containers[0].name + " of Pod " + noReq.metadata.name);

    // group pods like the real replica calculator: ready (counted), unready, missing metrics, ignored (deleted)
    var ready = [], unready = [], missing = [];
    pods.forEach(function (p) {
      if (p.metadata.deletionTimestamp || p.status.phase === "Failed") return;
      var m = KL.podMetrics(sim, p);
      if (!m) missing.push(p); else if (!m.ready) unready.push(p); else ready.push({ p: p, m: m });
    });
    if (!ready.length) return hpaFail(sim, hpa, "FailedGetResourceMetric", "failed to get cpu utilization: did not receive metrics for targeted pods (pods might be unready)");
    var req = function (p) { return cpuOf(p.spec.containers[0], "requests"); };
    var use = ready.reduce(function (a, x) { return a + x.m.cpu; }, 0), reqs = ready.reduce(function (a, x) { return a + req(x.p); }, 0);
    var util = use * 100 / reqs, ratio = util / target, cur = d.spec.replicas, raw;
    var scaleUpWithUnready = unready.length > 0 && ratio > 1;
    if (!scaleUpWithUnready && !missing.length) raw = Math.abs(1 - ratio) <= TOL ? cur : Math.ceil(ratio * ready.length);
    else {
      var u2 = use, r2 = reqs;
      missing.forEach(function (p) { r2 += req(p); if (ratio < 1) u2 += req(p) * target / 100; });   // missing: 100% of target when scaling down, 0 when scaling up
      if (scaleUpWithUnready) unready.forEach(function (p) { r2 += req(p); });                     // unready: counted as 0% when scaling up
      var nr = (u2 * 100 / r2) / target, n = ready.length + missing.length + (scaleUpWithUnready ? unready.length : 0);
      if (Math.abs(1 - nr) <= TOL || (ratio < 1 && nr > 1) || (ratio > 1 && nr < 1)) raw = cur;
      else {
        raw = Math.ceil(nr * n);
        if ((nr < 1 && raw > cur) || (nr > 1 && raw < cur)) raw = cur;
      }
    }

    // stabilization: scale up right away; scale down only to the highest recommendation of the last 5 minutes
    var recs = (sim.hpaRecs = sim.hpaRecs || {})[hpa.metadata.uid] = (sim.hpaRecs[hpa.metadata.uid] || []);
    recs.push({ t: sim.t, n: raw });
    var inWin = recs.filter(function (r, i) { var end = i + 1 < recs.length ? recs[i + 1].t : sim.t; return end > sim.t - WINDOW || i === recs.length - 1; });
    while (recs.length > 1 && (recs[1].t <= sim.t - WINDOW)) recs.shift();
    var downRec = Math.max.apply(null, inWin.map(function (r) { return r.n; }));
    var want = cur, stabilized = false;
    if (raw > cur) want = raw;
    else if (cur > downRec) want = downRec;
    if (raw < cur && want > raw) stabilized = true;

    // limits: min/max, and scale-up rate (default: max(double, +4 pods) per 15 s)
    var limited = null, maxUp = Math.max(cur * 2, cur + 4);
    if (want > maxUp) { want = maxUp; limited = ["ScaleUpLimit", "the desired replica count is increasing faster than the maximum scale rate"]; }
    if (want > hpa.spec.maxReplicas) { want = hpa.spec.maxReplicas; limited = ["TooManyReplicas", "the desired replica count is more than the maximum replica count"]; }
    if (want < hpa.spec.minReplicas) { want = hpa.spec.minReplicas; limited = ["TooFewReplicas", "the desired replica count is less than the minimum replica count"]; }

    var avgUse = Math.round(use / ready.length), utilI = Math.floor(util);
    var able = want !== cur ? ["SucceededRescale", "the HPA controller was able to update the target scale to " + want]
      : stabilized ? ["ScaleDownStabilized", "recent recommendations were higher than current one, applying the highest recent recommendation"]
      : ["ReadyForNewScale", "recommended size matches current size"];
    var st = {
      currentReplicas: cur, desiredReplicas: want,
      currentMetrics: [{ type: "Resource", resource: { name: "cpu", current: { averageUtilization: utilI, averageValue: avgUse + "m" } } }],
      conditions: [
        ["AbleToScale", "True", able[0], able[1]],
        ["ScalingActive", "True", "ValidMetricFound", "the HPA was able to successfully calculate a replica count from cpu resource utilization (percentage of request)"],
        limited ? ["ScalingLimited", "True", limited[0], limited[1]] : ["ScalingLimited", "False", "DesiredWithinRange", "the desired count is within the acceptable range"]
      ]
    };
    if (want !== cur) {
      st.lastScaleTime = U.iso(sim.t);
      var dir = want > cur ? "above" : "below";
      sim.send({
        from: "cm", to: "api", tone: "ctrl", label: "PATCH scale", sub: "deployments/" + d.metadata.name + "/scale: " + cur + " → " + want + " (cpu " + utilI + "% vs " + target + "%)",
        apply: function () {
          if (sim.get("Deployment", ns, d.metadata.name) !== d) return;
          sim.update(d, "horizontal-pod-autoscaler", function (o) { o.spec.replicas = want; }, { spec: true });
          sim.event("Normal", "SuccessfulRescale", hpa, "horizontal-pod-autoscaler", "New size: " + want + "; reason: " + (dir === "above" ? "cpu resource utilization (percentage of request) above target" : "All metrics below target"));
          sim.flags = sim.flags || {};
          if (want > cur) sim.flags["hpa:up:" + hpa.metadata.name] = true; else sim.flags["hpa:down:" + hpa.metadata.name] = true;
        },
        log: { who: "HPA controller", verb: "PATCH", path: KL.apiPath("Deployment", ns, d.metadata.name) + "/scale", code: 200 }
      });
    }
    delete sim.expect["hpa:fail:" + hpa.metadata.uid];
    writeStatus(sim, hpa, st);
    // holding a scale-down: look again when the higher recommendations have left the window
    if (stabilized) {
      var ends = recs.map(function (r, i) { return { n: r.n, end: i + 1 < recs.length ? recs[i + 1].t : sim.t }; }).filter(function (x) { return x.n > raw; });
      var at = Math.max.apply(null, ends.map(function (x) { return x.end; })) + WINDOW;
      var wait = Math.max(1, Math.ceil((at - sim.t) / SCRAPE) * SCRAPE + 0.5);
      var hk = "hpa:recheck:" + hpa.metadata.uid;
      if (!sim.expect[hk]) {
        sim.expect[hk] = 1;
        sim.send({ from: "cm", to: "cm", tone: "ctrl", delay: wait, silent: true, label: "HPA sync", apply: function () { delete sim.expect[hk]; if (sim.get("HorizontalPodAutoscaler", ns, hpa.metadata.name) === hpa) wantHpa(sim, hpa, 0); } });
      }
    }
  }

  function writeStatus(sim, hpa, st) {
    var conds = st.conditions.map(function (c) { return X.cond(c[0], c[1], sim.t, c[2], c[3]); });
    var old = hpa.status.conditions || [];
    conds.forEach(function (c) { var o = old.filter(function (x) { return x.type === c.type; })[0]; if (o && o.status === c.status) c.lastTransitionTime = o.lastTransitionTime; });
    var next = { currentReplicas: st.currentReplicas, desiredReplicas: st.desiredReplicas, conditions: conds };
    if (st.currentMetrics) next.currentMetrics = st.currentMetrics;
    next.lastScaleTime = st.lastScaleTime || hpa.status.lastScaleTime;
    if (!next.lastScaleTime) delete next.lastScaleTime;
    if (X.sameStatus(next, hpa.status)) return;
    sim.send({
      from: "cm", to: "api", tone: "ctrl", label: "update status", sub: "HPA " + hpa.metadata.name + ": " + (st.currentMetrics ? "cpu " + st.currentMetrics[0].resource.current.averageUtilization + "%" : "<unknown>") + ", desired " + st.desiredReplicas,
      apply: function () { if (sim.get("HorizontalPodAutoscaler", hpa.metadata.namespace, hpa.metadata.name) === hpa) sim.update(hpa, "horizontal-pod-autoscaler", function (o) { o.status = next; }); },
      log: { who: "HPA controller", verb: "PUT", path: KL.apiPath("HorizontalPodAutoscaler", hpa.metadata.namespace, hpa.metadata.name) + "/status", code: 200 }
    });
  }

  var hpaCtl = {
    name: "horizontal-pod-autoscaler", comp: "cm", label: "HPA controller",
    interest: function (w) { return w.obj.kind === "HorizontalPodAutoscaler" && w.type !== "DELETED"; },
    reconcile: function (sim, rel) {
      rel.forEach(function (w) { var h = w.obj; if (sim.get(kindOf(h), h.metadata.namespace, h.metadata.name) === h) wantHpa(sim, h, 0.5); });
    }
  };
  KL.hpaUtil = { cpuTarget: cpuTarget, targetPods: targetPods };

  KL.extraControllers = function () { return [hpaCtl, metricsWatcher]; };
})();
