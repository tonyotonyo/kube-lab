/* Kube Lab · sim.js
 * A small Kubernetes control plane, simulated in the browser.
 *
 * Same shape as the real thing:
 *   - Components never talk to each other. They send requests to the API server.
 *   - The API server stores objects, writes them to etcd, then pushes "watch" events to whoever cares.
 *   - Controllers compare spec (what you asked for) with status (what exists) and send more requests.
 *     The scheduler, kubelets, kube-proxy and CoreDNS are watchers too.
 *
 * Messages move in waves: everything in a wave travels at once; when it arrives its effect runs and may queue
 * the next wave. Messages with a delay (image pulls, back-offs, graceful shutdown) wait in a timer list;
 * when nothing else is moving, the clock jumps to the next timer.
 */
var KL = window.KL = window.KL || {};

(function () {
  "use strict";

  var ALPHA = "bcdfghjklmnpqrstvwxz2456789";   // the alphabet Kubernetes uses for generated name suffixes
  var BASE = Date.UTC(2026, 0, 12, 9, 0, 0);    // sim time 0

  function rng(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function hashStr(s) { var h = 2166136261; for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
  function canon(o) {
    if (Array.isArray(o)) return "[" + o.map(canon).join(",") + "]";
    if (o && typeof o === "object") return "{" + Object.keys(o).sort().map(function (k) { return JSON.stringify(k) + ":" + canon(o[k]); }).join(",") + "}";
    return JSON.stringify(o);
  }
  function suffix(r, n) { var s = ""; for (var i = 0; i < n; i++) s += ALPHA[Math.floor(r() * ALPHA.length)]; return s; }
  function hex(r, n) { var s = ""; for (var i = 0; i < n; i++) s += "0123456789abcdef"[Math.floor(r() * 16)]; return s; }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function iso(t) { return new Date(BASE + Math.round(t * 1000)).toISOString().replace(/\.\d+Z$/, "Z"); }
  function keyOf(kind, ns, name) { return kind + "/" + (ns || "") + "/" + name; }
  function owner(o) { var r = o.metadata.ownerReferences; return r && r[0]; }
  function cpuMilli(v) { if (v == null) return 0; v = String(v); return /m$/.test(v) ? parseInt(v, 10) : Math.round(parseFloat(v) * 1000); }
  function matches(sel, labels) { return !!sel && Object.keys(sel).length > 0 && Object.keys(sel).every(function (k) { return labels && labels[k] === sel[k]; }); }
  function rev(o) { return parseInt(((o.metadata.annotations || {})["deployment.kubernetes.io/revision"]) || "0", 10); }

  var CLUSTER_DOMAIN = "cluster.local";
  var PLURAL = { Deployment: "deployments", ReplicaSet: "replicasets", Pod: "pods", Node: "minions", Service: "services", EndpointSlice: "endpointslices",
    ConfigMap: "configmaps", Secret: "secrets", Ingress: "ingress", IngressClass: "ingressclasses", HorizontalPodAutoscaler: "horizontalpodautoscalers",
    PersistentVolumeClaim: "persistentvolumeclaims", PersistentVolume: "persistentvolumes", StorageClass: "storageclasses", NetworkPolicy: "networkpolicies" };
  var API_PATH = {
    Pod: "/api/v1/namespaces/{ns}/pods", Service: "/api/v1/namespaces/{ns}/services",
    Deployment: "/apis/apps/v1/namespaces/{ns}/deployments", ReplicaSet: "/apis/apps/v1/namespaces/{ns}/replicasets",
    EndpointSlice: "/apis/discovery.k8s.io/v1/namespaces/{ns}/endpointslices", Node: "/api/v1/nodes",
    ConfigMap: "/api/v1/namespaces/{ns}/configmaps", Secret: "/api/v1/namespaces/{ns}/secrets",
    Ingress: "/apis/networking.k8s.io/v1/namespaces/{ns}/ingresses", IngressClass: "/apis/networking.k8s.io/v1/ingressclasses",
    HorizontalPodAutoscaler: "/apis/autoscaling/v2/namespaces/{ns}/horizontalpodautoscalers",
    PersistentVolumeClaim: "/api/v1/namespaces/{ns}/persistentvolumeclaims", PersistentVolume: "/api/v1/persistentvolumes",
    StorageClass: "/apis/storage.k8s.io/v1/storageclasses", NetworkPolicy: "/apis/networking.k8s.io/v1/namespaces/{ns}/networkpolicies"
  };
  var CLUSTER_SCOPED = { Node: 1, IngressClass: 1, PersistentVolume: 1, StorageClass: 1 };
  function apiPath(kind, ns, name) { return API_PATH[kind].replace("{ns}", ns || "default") + (name ? "/" + name : ""); }
  KL.apiPath = apiPath;
  KL.clusterScoped = CLUSTER_SCOPED;
  // Secret values are stored base64-encoded (an encoding, not encryption).
  function b64(s) { return btoa(unescape(encodeURIComponent(String(s)))); }
  function unb64(s) { try { return decodeURIComponent(escape(atob(String(s)))); } catch (e) { return "?"; } }

  // ------------------------------------------------------------------ Sim
  function Sim(seed) {
    this.rand = rng(seed || 42);
    this.t = 0;
    this.rv = 41200;
    this.objs = {};
    this.order = [];
    this.events = [];
    this.apilog = [];
    this.queue = [];
    this.timers = [];
    this.writes = [];
    this.paused = {};
    this.held = {};
    this.controllers = [];
    this.expect = {};
    this.out = [];
    this.ipNext = {};
    this.cache = {};       // node → { image: true } (images already pulled on that node)
    this.rules = {};       // node → kube-proxy rules (service IP → ready endpoint IPs)
    this.down = {};        // node → true while its machine is stopped (kubelet silent)
  }
  KL.Sim = Sim;
  KL.simutil = { iso: iso, clone: clone, owner: owner, cpuMilli: cpuMilli, keyOf: keyOf, matches: matches, rev: rev, canon: canon, b64: b64, unb64: unb64 };

  Sim.prototype.get = function (kind, ns, name) { return this.objs[keyOf(kind, CLUSTER_SCOPED[kind] ? "" : ns, name)]; };
  Sim.prototype.list = function (kind, ns) {
    var self = this;
    return this.order.map(function (k) { return self.objs[k]; }).filter(function (o) {
      return o && o.kind === kind && (ns == null || o.metadata.namespace === ns);
    });
  };
  Sim.prototype.uid = function () {
    var r = this.rand;
    return hex(r, 8) + "-" + hex(r, 4) + "-4" + hex(r, 3) + "-" + "89ab"[Math.floor(r() * 4)] + hex(r, 3) + "-" + hex(r, 12);
  };
  Sim.prototype.suffix = function (n) { return suffix(this.rand, n); };
  Sim.prototype.hex = function (n) { return hex(this.rand, n); };

  function normMeta(sim, obj, t) {
    var m = obj.metadata;
    if (!CLUSTER_SCOPED[obj.kind]) m.namespace = m.namespace || "default";
    m.uid = m.uid || sim.uid();
    m.resourceVersion = String(++sim.rv);
    if (/^(Deployment|ReplicaSet|Ingress|IngressClass|HorizontalPodAutoscaler)$/.test(obj.kind)) m.generation = m.generation || 1;
    m.creationTimestamp = iso(t);
    obj._t = t;
  }
  function addKey(sim, obj) {
    var k = keyOf(obj.kind, obj.metadata.namespace, obj.metadata.name);
    var i = sim.order.indexOf(k);
    if (i >= 0) sim.order.splice(i, 1);
    sim.objs[k] = obj; sim.order.push(k);
  }

  // Insert an object that already existed before the lesson starts (no messages, no events).
  Sim.prototype.seed = function (obj, ageSeconds) {
    normMeta(this, obj, this.t - (ageSeconds || 0));
    addKey(this, obj);
    return obj;
  };

  // What the API server fills in when you leave fields out (a subset of the real defaulting).
  function podDefaults(ps) {
    if (!ps.restartPolicy) ps.restartPolicy = "Always";
    if (!ps.dnsPolicy) ps.dnsPolicy = "ClusterFirst";
    if (!ps.schedulerName) ps.schedulerName = "default-scheduler";
    if (ps.terminationGracePeriodSeconds == null) ps.terminationGracePeriodSeconds = 30;
    ps.containers.forEach(function (c) {
      if (!c.imagePullPolicy) c.imagePullPolicy = /:latest$|^[^:]+$/.test(c.image) ? "Always" : "IfNotPresent";
      if (!c.resources) c.resources = {};
      (c.ports || []).forEach(function (p) { if (!p.protocol) p.protocol = "TCP"; });
      probeDefaults(c.livenessProbe); probeDefaults(c.readinessProbe);
    });
  }
  // Guaranteed: every container has cpu + memory limits (and requests equal to them). BestEffort: nothing set.
  function qos(ps) {
    var any = false, guaranteed = true;
    ps.containers.forEach(function (c) {
      var r = c.resources || {}, req = r.requests || {}, lim = r.limits || {};
      if (Object.keys(req).length || Object.keys(lim).length) any = true;
      ["cpu", "memory"].forEach(function (k) { if (!lim[k] || (req[k] && req[k] !== lim[k])) guaranteed = false; });
    });
    return !any ? "BestEffort" : guaranteed ? "Guaranteed" : "Burstable";
  }
  function probeDefaults(pr) {
    if (!pr) return;
    if (pr.timeoutSeconds == null) pr.timeoutSeconds = 1;
    if (pr.periodSeconds == null) pr.periodSeconds = 10;
    if (pr.successThreshold == null) pr.successThreshold = 1;
    if (pr.failureThreshold == null) pr.failureThreshold = 3;
  }
  function applyDefaults(sim, obj) {
    if (obj.kind === "Deployment") {
      var s = obj.spec;
      if (s.replicas == null) s.replicas = 1;
      if (s.progressDeadlineSeconds == null) s.progressDeadlineSeconds = 600;
      if (s.revisionHistoryLimit == null) s.revisionHistoryLimit = 10;
      if (!s.strategy) s.strategy = { type: "RollingUpdate", rollingUpdate: { maxSurge: "25%", maxUnavailable: "25%" } };
      podDefaults(s.template.spec);
      if (!obj.status) obj.status = {};
    }
    if (obj.kind === "Pod" && !obj.metadata.ownerReferences) {
      podDefaults(obj.spec);
      if (!obj.spec.tolerations) obj.spec.tolerations = [
        { effect: "NoExecute", key: "node.kubernetes.io/not-ready", operator: "Exists", tolerationSeconds: 300 },
        { effect: "NoExecute", key: "node.kubernetes.io/unreachable", operator: "Exists", tolerationSeconds: 300 }
      ];
      if (!obj.status) obj.status = { phase: "Pending", qosClass: qos(obj.spec) };
    }
    if (obj.kind === "Service") {
      var sp = obj.spec;
      sp.type = sp.type || "ClusterIP";
      if (!sp.clusterIP) {
        var ip;
        do { ip = "10.96." + Math.floor(sim.rand() * 250 + 2) + "." + Math.floor(sim.rand() * 250 + 2); }
        while (sim.list("Service").some(function (x) { return x.spec.clusterIP === ip; }));
        sp.clusterIP = ip;
      }
      sp.clusterIPs = [sp.clusterIP];
      sp.internalTrafficPolicy = sp.internalTrafficPolicy || "Cluster";
      sp.ipFamilies = ["IPv4"]; sp.ipFamilyPolicy = "SingleStack";
      sp.sessionAffinity = sp.sessionAffinity || "None";
      sp.ports.forEach(function (p) { p.protocol = p.protocol || "TCP"; if (p.targetPort == null) p.targetPort = p.port; });
      if (!obj.status) obj.status = { loadBalancer: {} };
    }
    // Secret: stringData is a write-only convenience; the API server stores it base64-encoded in data.
    if (obj.kind === "Secret") {
      obj.type = obj.type || "Opaque";
      if (obj.stringData) {
        obj.data = obj.data || {};
        Object.keys(obj.stringData).forEach(function (k) { obj.data[k] = b64(obj.stringData[k]); });
        delete obj.stringData;
      }
    }
    if (obj.kind === "Ingress") {
      obj.spec.rules = obj.spec.rules || [];
      if (!obj.status) obj.status = { loadBalancer: {} };
    }
    if (obj.kind === "HorizontalPodAutoscaler") {
      if (obj.spec.minReplicas == null) obj.spec.minReplicas = 1;
      if (!obj.status) obj.status = { currentReplicas: 0, desiredReplicas: 0 };
    }
    // PVC: the DefaultStorageClass admission plugin fills in storageClassName; pvc-protection adds its finalizer.
    if (obj.kind === "PersistentVolumeClaim") {
      if (obj.spec.storageClassName === undefined) {
        var dsc = sim.list("StorageClass").filter(function (c) { return (c.metadata.annotations || {})["storageclass.kubernetes.io/is-default-class"] === "true"; })[0];
        if (dsc) obj.spec.storageClassName = dsc.metadata.name;
      }
      obj.spec.volumeMode = obj.spec.volumeMode || "Filesystem";
      obj.spec.accessModes = obj.spec.accessModes || ["ReadWriteOnce"];
      obj.metadata.finalizers = obj.metadata.finalizers || ["kubernetes.io/pvc-protection"];
      if (!obj.status) obj.status = { phase: "Pending" };
    }
    if (obj.kind === "PersistentVolume") {
      obj.spec.volumeMode = obj.spec.volumeMode || "Filesystem";
      obj.metadata.finalizers = obj.metadata.finalizers || ["kubernetes.io/pv-protection"];
      if (!obj.status) obj.status = { phase: "Pending" };
    }
    if (obj.kind === "NetworkPolicy") {
      obj.spec.podSelector = obj.spec.podSelector || {};
      if (!obj.spec.policyTypes) obj.spec.policyTypes = ["Ingress"].concat(obj.spec.egress ? ["Egress"] : []);
    }
  }

  // Defaults as the API server would set them (used by `kubectl apply` to compare with what's stored).
  KL.withDefaults = function (sim, obj) { if (obj.kind !== "Service") applyDefaults(sim, obj); return obj; };

  // ---- API server writes. Called when a request message arrives at the API server.
  Sim.prototype.create = function (obj, by, reply) {
    applyDefaults(this, obj);
    normMeta(this, obj, this.t);
    addKey(this, obj);
    this.writes.push({ type: "ADDED", obj: obj, by: by, reply: reply });
    return obj;
  };
  function podSummary(o) {
    if (o.kind !== "Pod") return "";
    var cs = (o.status.containerStatuses || [])[0];
    var rc = (o.status.conditions || []).filter(function (c) { return c.type === "Ready"; })[0];
    return [o.status.phase, o.status.podIP, cs && cs.ready, cs && JSON.stringify(cs.state), rc && rc.status, !!o.metadata.deletionTimestamp].join("|");
  }
  Sim.prototype.update = function (obj, by, mutate, opts) {
    var prev = podSummary(obj), prevNode = obj.spec && obj.spec.nodeName;
    mutate(obj);
    obj.metadata.resourceVersion = String(++this.rv);
    if (opts && opts.spec) obj.metadata.generation = (obj.metadata.generation || 1) + 1;
    this.writes.push({ type: "MODIFIED", obj: obj, by: by, prev: prev, now: podSummary(obj), prevNode: prevNode, reply: opts && opts.reply });
  };
  Sim.prototype.remove = function (obj, by, reply) {
    var k = keyOf(obj.kind, obj.metadata.namespace, obj.metadata.name);
    if (this.objs[k] !== obj) return;
    delete this.objs[k];
    this.order.splice(this.order.indexOf(k), 1);
    this.writes.push({ type: "DELETED", obj: obj, by: by, prev: podSummary(obj), now: "deleted", reply: reply });
  };
  // DELETE: a pod on a node gets a deletionTimestamp and waits for its kubelet to stop it (graceful);
  // anything else (and unscheduled pods) disappears right away.
  Sim.prototype.del = function (obj, by, reply) {
    var self = this;
    if (obj.kind === "Pod" && obj.spec.nodeName) {
      if (obj.metadata.deletionTimestamp) {
        if (reply) this.send({ from: "api", to: reply.to, tone: "reply", label: reply.label, apply: function () { self.print(reply.out); } });
        return;
      }
      var grace = obj.spec.terminationGracePeriodSeconds != null ? obj.spec.terminationGracePeriodSeconds : 30;
      this.update(obj, by, function (o) { o.metadata.deletionTimestamp = iso(self.t + grace); o.metadata.deletionGracePeriodSeconds = grace; }, { reply: reply });
      return;
    }
    // Objects with finalizers only get a deletionTimestamp; the controller that owns the finalizer removes them later.
    if ((obj.metadata.finalizers || []).length) {
      if (obj.metadata.deletionTimestamp) {
        if (reply) this.send({ from: "api", to: reply.to, tone: "reply", label: reply.label, apply: function () { self.print(reply.out); } });
        return;
      }
      this.update(obj, by, function (o) { o.metadata.deletionTimestamp = iso(self.t); o.metadata.deletionGracePeriodSeconds = 0; }, { reply: reply });
      return;
    }
    this.remove(obj, by, reply);
  };

  Sim.prototype.event = function (type, reason, obj, source, message) {
    this.events.push({ t: this.t, type: type, reason: reason, source: source, message: message, object: obj.kind.toLowerCase() + "/" + obj.metadata.name });
  };
  Sim.prototype.print = function (lines) { this.out.push.apply(this.out, [].concat(lines)); };
  Sim.prototype.logApi = function (l) { l.t = this.t; this.apilog.push(l); };

  // ------------------------------------------------------------------ messages, waves, timers
  // m = { from, to, via, label (string | fn(m)), sub (string | fn), tone, quick, delay (sim seconds → timer),
  //       key (merge same-wave twins), apply, items, subItem, log: {who, verb, path, code} }
  Sim.prototype.send = function (m) {
    m.n = 1; m.applies = [m.apply]; m.logs = [m.log];
    m.items = m.items || []; m.subItems = m.subItem ? [m.subItem] : [];
    if (m.delay > 0) { m.due = this.t + m.delay; m.waited = m.delay; m.delay = 0; this.timers.push(m); return; }
    this.enqueue(m);
  };
  Sim.prototype.enqueue = function (m) {
    if (m.key) {
      for (var i = 0; i < this.queue.length; i++) {
        var q = this.queue[i];
        if (q.key === m.key) {
          q.n += m.n; q.applies = q.applies.concat(m.applies); q.logs = q.logs.concat(m.logs);
          q.items = q.items.concat(m.items); q.subItems = q.subItems.concat(m.subItems);
          return;
        }
      }
    }
    this.queue.push(m);
  };
  Sim.prototype.label = function (m) { return typeof m.label === "function" ? m.label(m) : m.label; };
  Sim.prototype.sub = function (m) {
    if (typeof m.sub === "function") return m.sub(m);
    if (m.sub != null) return m.sub;
    if (m.subItems.length) return m.subItems.length > 3 ? m.subItems.slice(0, 3).join(", ") + " …" : m.subItems.join(", ");
    return "";
  };
  Sim.prototype.takeWave = function () { var w = this.queue; this.queue = []; return w; };

  // Nothing moving? Jump the clock to the next timer (if due before `horizon`). Returns the jump in seconds, or -1.
  Sim.prototype.releaseTimers = function (horizon) {
    if (this.queue.length || !this.timers.length) return -1;
    var due = Math.min.apply(null, this.timers.map(function (m) { return m.due; }));
    if (due > horizon) return -1;
    var jump = Math.max(0, due - this.t), self = this;
    this.t = Math.max(this.t, due);
    var ready = this.timers.filter(function (m) { return m.due <= due + 1e-6; });
    this.timers = this.timers.filter(function (m) { return m.due > due + 1e-6; });
    ready.forEach(function (m) { self.enqueue(m); });
    return jump;
  };

  Sim.prototype.applyWave = function (wave) {
    var dt = 0, self = this;
    wave.forEach(function (m) { dt = Math.max(dt, m.quick ? 0.003 : 0.008); });
    this.t += dt;
    wave.forEach(function (m) {
      m.applies.forEach(function (f) { if (f) f(); });
      m.logs.forEach(function (l) { if (l) self.logApi(l); });
    });
    if (this.writes.length) this.persist();
  };

  // The API server writes every change to etcd before anyone hears about it.
  Sim.prototype.persist = function () {
    var writes = this.writes, self = this;
    this.writes = [];
    var first = writes[0].obj;
    this.send({
      from: "api", to: "etcd", tone: "etcd", quick: true,
      label: (writes.every(function (w) { return w.type === "DELETED"; }) ? "delete" : "write") + (writes.length > 1 ? " ×" + writes.length : ""),
      sub: "/registry/" + PLURAL[first.kind] + "/" + (first.metadata.namespace ? first.metadata.namespace + "/" : "") + first.metadata.name + (writes.length > 1 ? " …" : ""),
      apply: function () { self.commit(writes); }
    });
  };

  // After the etcd write: reply to the client (if one waits) and fan the change out to watchers.
  Sim.prototype.commit = function (writes) {
    var self = this;
    writes.forEach(function (w) {
      if (w.reply) self.send({ from: "api", to: w.reply.to, tone: "reply", label: w.reply.label, sub: w.reply.sub, apply: function () { self.print(w.reply.out); } });
    });
    this.controllers.forEach(function (c) {
      // A component hears about objects it created or deleted, but not about its own updates (keeps the picture quiet).
      var rel = writes.filter(function (w) { return !(w.by === c.name && w.type === "MODIFIED") && c.interest(w, self); })
        .map(function (w) { return c.view ? c.view(w) : w; });
      if (!rel.length) return;
      if (self.paused[c.name]) { self.held[c.name] = (self.held[c.name] || []).concat(rel); return; }
      self.deliver(c, rel);
    });
  };

  function describe(items) {
    var groups = [], seen = {};
    items.forEach(function (w) {
      var k = w.obj.kind + " " + w.type;
      if (!seen[k]) { seen[k] = { k: k, n: 0 }; groups.push(seen[k]); }
      seen[k].n++;
    });
    return groups.map(function (g) { return g.k + (g.n > 1 ? " ×" + g.n : ""); }).join(", ");
  }
  KL.describeChanges = describe;

  Sim.prototype.deliver = function (c, rel) {
    var self = this;
    this.send({
      from: "api", to: c.comp, tone: "watch", quick: true, key: "watch:" + c.comp, items: rel, silent: c.silent,
      label: function (m) { return "watch: " + describe(m.items); },
      sub: function (m) { return m.n > 1 ? "→ " + m.n + " controllers" : "→ " + c.label; },
      apply: function () { c.reconcile(self, rel); },
      log: { who: c.label, verb: "WATCH", path: describe(rel), code: "event" }
    });
  };

  Sim.prototype.pause = function (prefix) {
    var self = this;
    this.controllers.forEach(function (c) { if (c.name.indexOf(prefix) === 0) self.paused[c.name] = true; });
  };
  Sim.prototype.resume = function (prefix) {
    var self = this;
    this.controllers.forEach(function (c) {
      if (c.name.indexOf(prefix) !== 0) return;
      self.paused[c.name] = false;
      var h = self.held[c.name] || [];
      self.held[c.name] = [];
      if (h.length) self.deliver(c, h);
    });
  };

  // ------------------------------------------------------------------ helpers shared by controllers
  function cond(type, status, t, reason, message) {
    var c = { type: type, status: status, lastTransitionTime: iso(t) };
    if (reason) c.reason = reason;
    if (message) c.message = message;
    return c;
  }
  function prune(st) { Object.keys(st).forEach(function (k) { if (st[k] === 0) delete st[k]; }); return st; }
  function sameStatus(a, b) {
    var drop = function (k, v) { return k === "lastTransitionTime" || k === "lastUpdateTime" ? undefined : v; };
    return JSON.stringify(a || {}, drop) === JSON.stringify(b || {}, drop);
  }
  function ownedBy(sim, kind, o) {
    return sim.list(kind, o.metadata.namespace).filter(function (x) { var r = owner(x); return r && r.uid === o.metadata.uid; });
  }
  function podReady(p) {
    var rc = (p.status.conditions || []).filter(function (c) { return c.type === "Ready"; })[0];
    if (rc) return rc.status === "True";
    var cs = (p.status.containerStatuses || []); return cs.length > 0 && cs.every(function (c) { return c.ready; });
  }
  function alive(sim, pod) { return sim.get("Pod", pod.metadata.namespace, pod.metadata.name) === pod && !pod.metadata.deletionTimestamp; }
  KL.podReady = podReady;

  // What a pod reads from ConfigMaps and Secrets: env vars (one key or all keys) and volumes.
  function refsOf(pod) {
    var c = pod.spec.containers[0], env = [], vols = [];
    (c.env || []).forEach(function (e) {
      var vf = e.valueFrom || {}, r = vf.configMapKeyRef || vf.secretKeyRef;
      if (r) env.push({ kind: vf.configMapKeyRef ? "ConfigMap" : "Secret", name: r.name, key: r.key, as: e.name, optional: r.optional });
      else env.push({ as: e.name, value: e.value == null ? "" : String(e.value) });
    });
    (c.envFrom || []).forEach(function (e) {
      var r = e.configMapRef || e.secretRef;
      if (r) env.push({ kind: e.configMapRef ? "ConfigMap" : "Secret", name: r.name, all: true, prefix: e.prefix || "", optional: r.optional });
    });
    (pod.spec.volumes || []).forEach(function (v) {
      if (v.configMap) vols.push({ kind: "ConfigMap", name: v.configMap.name, vol: v.name, optional: v.configMap.optional });
      if (v.secret) vols.push({ kind: "Secret", name: v.secret.secretName, vol: v.name, optional: v.secret.optional });
    });
    return { env: env, vols: vols };
  }
  function usesConfig(pod) { var r = refsOf(pod); return r.vols.length > 0 || r.env.some(function (e) { return e.kind; }); }
  // ConfigMap data as is; Secret data decoded (that's what the container sees).
  function dataOf(o) {
    var d = {};
    if (o.kind === "Secret") Object.keys(o.data || {}).forEach(function (k) { d[k] = unb64(o.data[k]); });
    else Object.keys(o.data || {}).forEach(function (k) { d[k] = o.data[k]; });
    return d;
  }
  function resolveEnv(sim, pod) {
    var r = refsOf(pod), env = [], ns = pod.metadata.namespace;
    for (var i = 0; i < r.env.length; i++) {
      var e = r.env[i];
      if (!e.kind) { env.push([e.as, e.value]); continue; }
      var src = sim.get(e.kind, ns, e.name);
      if (!src) { if (e.optional) continue; return { error: e.kind.toLowerCase() + ' "' + e.name + '" not found' }; }
      var d = dataOf(src);
      if (e.all) { Object.keys(d).sort().forEach(function (k) { env.push([e.prefix + k, d[k]]); }); continue; }
      if (!(e.key in d)) { if (e.optional) continue; return { error: "couldn't find key " + e.key + " in " + e.kind + " " + ns + "/" + e.name }; }
      env.push([e.as, d[e.key]]);
    }
    return { env: env };
  }
  KL.refsOf = refsOf; KL.dataOf = dataOf;

  function templateHash(d) {
    var t = clone(d.spec.template);
    if (t.metadata && t.metadata.labels) delete t.metadata.labels["pod-template-hash"];
    return suffix(rng(hashStr(canon(t))), 10);
  }
  KL.templateHash = templateHash;

  function pct(v, total, up) {
    if (typeof v === "number") return v;
    var n = parseFloat(v) / 100 * total;
    return up ? Math.ceil(n) : Math.floor(n);
  }

  // ------------------------------------------------------------------ object factories
  function makeReplicaSet(d, hash, replicas, revision) {
    var labels = Object.assign({}, d.spec.template.metadata.labels, { "pod-template-hash": hash });
    var tpl = clone(d.spec.template);
    tpl.metadata.labels = Object.assign({}, labels);
    var n = d.spec.replicas;
    return {
      apiVersion: "apps/v1", kind: "ReplicaSet",
      metadata: {
        name: d.metadata.name + "-" + hash, namespace: d.metadata.namespace, labels: labels,
        annotations: {
          "deployment.kubernetes.io/desired-replicas": String(n),
          "deployment.kubernetes.io/max-replicas": String(n + pct(d.spec.strategy.rollingUpdate.maxSurge, n, true)),
          "deployment.kubernetes.io/revision": String(revision)
        },
        ownerReferences: [{ apiVersion: "apps/v1", kind: "Deployment", name: d.metadata.name, uid: d.metadata.uid, controller: true, blockOwnerDeletion: true }]
      },
      spec: { replicas: replicas, selector: { matchLabels: Object.assign({}, d.spec.selector.matchLabels, { "pod-template-hash": hash }) }, template: tpl },
      status: { replicas: 0 }
    };
  }

  function makePod(sim, rs) {
    var tpl = clone(rs.spec.template);
    var containers = tpl.spec.containers.map(function (c) {
      var o = { name: c.name, image: c.image };
      if (c.command) o.command = c.command;
      if (c.args) o.args = c.args;
      if (c.ports) o.ports = c.ports;
      if (c.livenessProbe) o.livenessProbe = c.livenessProbe;
      if (c.readinessProbe) o.readinessProbe = c.readinessProbe;
      if (c.env) o.env = c.env;
      if (c.envFrom) o.envFrom = c.envFrom;
      if (c.volumeMounts) o.volumeMounts = c.volumeMounts;
      o.resources = c.resources || {};
      o.imagePullPolicy = c.imagePullPolicy || "IfNotPresent";
      o.terminationMessagePath = "/dev/termination-log";
      return o;
    });
    var spec = {
      containers: containers, dnsPolicy: "ClusterFirst", enableServiceLinks: true, preemptionPolicy: "PreemptLowerPriority", priority: 0,
      restartPolicy: "Always", schedulerName: "default-scheduler", serviceAccountName: "default", terminationGracePeriodSeconds: 30,
      tolerations: [
        { effect: "NoExecute", key: "node.kubernetes.io/not-ready", operator: "Exists", tolerationSeconds: 300 },
        { effect: "NoExecute", key: "node.kubernetes.io/unreachable", operator: "Exists", tolerationSeconds: 300 }
      ]
    };
    if (tpl.spec.volumes) spec.volumes = tpl.spec.volumes;
    var meta = {
      name: rs.metadata.name + "-" + sim.suffix(5), namespace: rs.metadata.namespace, labels: tpl.metadata.labels,
      ownerReferences: [{ apiVersion: "apps/v1", kind: "ReplicaSet", name: rs.metadata.name, uid: rs.metadata.uid, controller: true, blockOwnerDeletion: true }]
    };
    if (tpl.metadata.annotations) meta.annotations = tpl.metadata.annotations;
    return {
      apiVersion: "v1", kind: "Pod",
      metadata: meta,
      spec: spec,
      status: { phase: "Pending", qosClass: qos(spec) }
    };
  }

  // ------------------------------------------------------------------ status computations
  function rsStatus(sim, rs) {
    var pods = ownedBy(sim, "Pod", rs).filter(function (p) { return !p.metadata.deletionTimestamp; });
    var ready = pods.filter(podReady).length;
    return prune({ replicas: pods.length, fullyLabeledReplicas: pods.length, readyReplicas: ready, availableReplicas: ready, observedGeneration: rs.metadata.generation });
  }

  function deployStatus(sim, d, prev) {
    var rss = ownedBy(sim, "ReplicaSet", d);
    var hash = templateHash(d), cur = rss.filter(function (r) { return r.metadata.labels["pod-template-hash"] === hash; })[0];
    var sum = function (f) { return rss.reduce(function (a, r) { return a + (r.status[f] || 0); }, 0); };
    var replicas = sum("replicas"), ready = sum("readyReplicas"), avail = sum("availableReplicas");
    var updated = cur ? (cur.status.replicas || 0) : 0;
    var want = d.spec.replicas, maxUnavail = pct(d.spec.strategy.rollingUpdate.maxUnavailable, want, false);
    var okAvail = avail >= want - maxUnavail;
    var done = cur && updated === want && avail === want && replicas === want;
    var st = prune({ observedGeneration: d.metadata.generation, replicas: replicas, updatedReplicas: updated, readyReplicas: ready, availableReplicas: avail, unavailableReplicas: Math.max(0, Math.max(replicas, want) - avail) });
    var old = (prev && prev.conditions) || [];
    var keep = function (type, status) { var o = old.filter(function (c) { return c.type === type; })[0]; return o && o.status === status ? o.lastTransitionTime : null; };
    var c1 = cond("Available", okAvail ? "True" : "False", sim.t, okAvail ? "MinimumReplicasAvailable" : "MinimumReplicasUnavailable",
      okAvail ? "Deployment has minimum availability." : "Deployment does not have minimum availability.");
    if (keep("Available", c1.status)) c1.lastTransitionTime = keep("Available", c1.status);
    var c2 = cond("Progressing", "True", sim.t, done ? "NewReplicaSetAvailable" : "ReplicaSetUpdated",
      cur ? 'ReplicaSet "' + cur.metadata.name + '" ' + (done ? "has successfully progressed." : "is progressing.") : "Waiting for a ReplicaSet.");
    if (keep("Progressing", "True")) c2.lastTransitionTime = keep("Progressing", "True");
    st.conditions = [c1, c2];
    return st;
  }

  // Queue a status write. The status is computed when the request arrives, so it is never stale.
  function statusUpdate(sim, obj, ctl, compute) {
    var ek = "status:" + obj.metadata.uid;
    if (sim.expect[ek]) return;
    if (sameStatus(compute(sim, obj, obj.status), obj.status)) return;
    sim.expect[ek] = 1;
    sim.send({
      from: ctl.comp, to: "api", tone: "ctrl", key: "status:" + ctl.name,
      label: function (m) { return "update status" + (m.n > 1 ? " ×" + m.n : ""); },
      subItem: obj.kind + " " + obj.metadata.name,
      apply: function () {
        delete sim.expect[ek];
        if (sim.get(obj.kind, obj.metadata.namespace, obj.metadata.name) !== obj) return;
        var st = compute(sim, obj, obj.status);
        if (!sameStatus(st, obj.status)) sim.update(obj, ctl.name, function (o) { o.status = st; });
      },
      log: { who: ctl.label, verb: "PUT", path: apiPath(obj.kind, obj.metadata.namespace, obj.metadata.name) + "/status", code: 200 }
    });
  }

  // ------------------------------------------------------------------ Deployment controller
  // Creates the ReplicaSet for the current pod template and moves replicas between old and new ReplicaSets.
  // Rolling update rule: never more than replicas + maxSurge pods, never fewer than replicas - maxUnavailable available.
  function busy(sim, d, n) { var k = "dc:busy:" + d.metadata.uid; sim.expect[k] = (sim.expect[k] || 0) + n; }
  function setDeployRevision(sim, ctl, d, r) {
    sim.update(d, ctl.name, function (o) { o.metadata.annotations = Object.assign({}, o.metadata.annotations, { "deployment.kubernetes.io/revision": String(r) }); });
  }
  function scaleRS(sim, ctl, d, rs, n) {
    var from = rs.spec.replicas;
    busy(sim, d, 1);
    sim.send({
      from: "cm", to: "api", tone: "ctrl", key: "dc-scale:" + d.metadata.uid,
      label: function (m) { return m.n > 1 ? "scale ReplicaSets ×" + m.n : (from < n ? "scale up" : "scale down") + " ReplicaSet"; },
      subItem: rs.metadata.name.split("-").pop() + ": " + from + " → " + n,
      apply: function () {
        busy(sim, d, -1);
        if (sim.get("ReplicaSet", rs.metadata.namespace, rs.metadata.name) !== rs) return;
        sim.update(rs, ctl.name, function (o) { o.spec.replicas = n; o.metadata.annotations["deployment.kubernetes.io/desired-replicas"] = String(d.spec.replicas); }, { spec: true });
        sim.event("Normal", "ScalingReplicaSet", d, "deployment-controller", "Scaled " + (from < n ? "up" : "down") + " replica set " + rs.metadata.name + " from " + from + " to " + n);
      },
      log: { who: ctl.label, verb: "PUT", path: apiPath("ReplicaSet", rs.metadata.namespace, rs.metadata.name), code: 200 }
    });
  }

  var deploymentController = {
    name: "deployment-controller", comp: "cm", label: "deployment controller",
    interest: function (w) { var r = owner(w.obj); return w.obj.kind === "Deployment" || (w.obj.kind === "ReplicaSet" && r && r.kind === "Deployment"); },
    reconcile: function (sim) {
      var ctl = this;
      sim.list("Deployment").forEach(function (d) {
        if (sim.expect["dc:busy:" + d.metadata.uid] > 0) return;
        var hash = templateHash(d), name = d.metadata.name + "-" + hash;
        var rss = ownedBy(sim, "ReplicaSet", d);
        var cur = rss.filter(function (r) { return r.metadata.labels["pod-template-hash"] === hash; })[0];
        var olds = rss.filter(function (r) { return r !== cur; }).sort(function (a, b) { return a._t - b._t; });
        var active = olds.filter(function (r) { return r.spec.replicas > 0; });
        var want = d.spec.replicas;
        var surge = pct(d.spec.strategy.rollingUpdate.maxSurge, want, true);
        var unav = pct(d.spec.strategy.rollingUpdate.maxUnavailable, want, false);
        if (!surge && !unav) unav = 1;
        var total = rss.reduce(function (a, r) { return a + r.spec.replicas; }, 0);
        var maxRev = rss.reduce(function (a, r) { return Math.max(a, rev(r)); }, 0);

        if (!cur) {
          var n = active.length ? Math.max(0, Math.min(want, want + surge - total)) : want;
          busy(sim, d, 1);
          sim.send({
            from: "cm", to: "api", tone: "ctrl", label: "create ReplicaSet", sub: name + (active.length ? " (new template)" : ""),
            apply: function () {
              busy(sim, d, -1);
              sim.create(makeReplicaSet(d, hash, n, maxRev + 1), ctl.name);
              if (n > 0) sim.event("Normal", "ScalingReplicaSet", d, "deployment-controller", "Scaled up replica set " + name + " from 0 to " + n);
              setDeployRevision(sim, ctl, d, maxRev + 1);
            },
            log: { who: ctl.label, verb: "POST", path: apiPath("ReplicaSet", d.metadata.namespace), code: 201 }
          });
          return;
        }
        // Rolled back to an older template: that ReplicaSet becomes the newest revision again.
        if (rev(cur) < maxRev) {
          busy(sim, d, 1);
          sim.send({
            from: "cm", to: "api", tone: "ctrl", label: "update ReplicaSet", sub: cur.metadata.name + ": revision " + rev(cur) + " → " + (maxRev + 1),
            apply: function () {
              busy(sim, d, -1);
              sim.update(cur, ctl.name, function (o) { o.metadata.annotations["deployment.kubernetes.io/revision"] = String(maxRev + 1); });
              setDeployRevision(sim, ctl, d, maxRev + 1);
              ctl.reconcile(sim);   // requeue: now move the replicas (the real controller requeues after its own writes too)
            },
            log: { who: ctl.label, verb: "PUT", path: apiPath("ReplicaSet", d.metadata.namespace, cur.metadata.name), code: 200 }
          });
          return;
        }
        if (!active.length) {
          if (cur.spec.replicas !== want) scaleRS(sim, ctl, d, cur, want);
        } else {
          var up = 0;
          if (cur.spec.replicas < want) {
            up = Math.min(want + surge - total, want - cur.spec.replicas);
            if (up > 0) scaleRS(sim, ctl, d, cur, cur.spec.replicas + up);
          }
          var newUnavail = cur.spec.replicas - (cur.status.availableReplicas || 0);
          var canDown = total - (want - unav) - newUnavail;
          active.forEach(function (r) {
            if (canDown <= 0) return;
            var down = Math.min(canDown, r.spec.replicas);
            canDown -= down;
            scaleRS(sim, ctl, d, r, r.spec.replicas - down);
          });
        }
        statusUpdate(sim, d, ctl, deployStatus);
      });
    }
  };

  // ------------------------------------------------------------------ ReplicaSet controller
  var replicaSetController = {
    name: "replicaset-controller", comp: "cm", label: "replicaset controller",
    interest: function (w) {
      var o = w.obj, r = owner(o);
      if (o.kind === "ReplicaSet") return true;
      return o.kind === "Pod" && r && r.kind === "ReplicaSet" && (w.type !== "MODIFIED" || w.prev !== w.now);
    },
    reconcile: function (sim) {
      var ctl = this;
      sim.list("ReplicaSet").forEach(function (rs) {
        var ek = "rs:create:" + rs.metadata.uid;
        var live = ownedBy(sim, "Pod", rs).filter(function (p) { return !p.metadata.deletionTimestamp; });
        var leaving = live.filter(function (p) { return sim.expect["del:" + p.metadata.uid]; }).length;
        var diff = rs.spec.replicas - (live.length - leaving) - (sim.expect[ek] || 0);
        for (var i = 0; i < diff; i++) {
          sim.expect[ek] = (sim.expect[ek] || 0) + 1;
          sim.send({
            from: "cm", to: "api", tone: "ctrl", key: "rs-create:" + rs.metadata.uid,
            label: function (m) { return "create Pod" + (m.n > 1 ? " ×" + m.n : ""); },
            sub: "owner: " + rs.metadata.name,
            apply: function () {
              sim.expect[ek]--;
              if (sim.get("ReplicaSet", rs.metadata.namespace, rs.metadata.name) !== rs) return;
              var pod = sim.create(makePod(sim, rs), ctl.name);
              sim.event("Normal", "SuccessfulCreate", rs, "replicaset-controller", "Created pod: " + pod.metadata.name);
            },
            log: { who: ctl.label, verb: "POST", path: apiPath("Pod", rs.metadata.namespace), code: 201 }
          });
        }
        if (diff < 0) {
          // Which pods go first: unscheduled, then not ready, then pods on crowded nodes, then the newest.
          var onNode = {};
          live.forEach(function (p) { onNode[p.spec.nodeName] = (onNode[p.spec.nodeName] || 0) + 1; });
          var victims = live.filter(function (p) { return !sim.expect["del:" + p.metadata.uid]; }).sort(function (a, b) {
            return (!!a.spec.nodeName - !!b.spec.nodeName) || (podReady(a) - podReady(b)) ||
              ((onNode[b.spec.nodeName] || 0) - (onNode[a.spec.nodeName] || 0)) || (b._t - a._t);
          }).slice(0, -diff);
          victims.forEach(function (p) {
            sim.expect["del:" + p.metadata.uid] = 1;
            sim.send({
              from: "cm", to: "api", tone: "ctrl", key: "rs-del:" + rs.metadata.uid,
              label: function (m) { return "delete Pod" + (m.n > 1 ? " ×" + m.n : ""); },
              subItem: p.metadata.name.split("-").pop(),
              apply: function () {
                delete sim.expect["del:" + p.metadata.uid];
                if (sim.get("Pod", p.metadata.namespace, p.metadata.name) !== p) return;
                sim.del(p, ctl.name);
                sim.event("Normal", "SuccessfulDelete", rs, "replicaset-controller", "Deleted pod: " + p.metadata.name);
              },
              log: { who: ctl.label, verb: "DELETE", path: apiPath("Pod", p.metadata.namespace, p.metadata.name), code: 200 }
            });
          });
        }
        statusUpdate(sim, rs, ctl, rsStatus);
      });
    }
  };

  // ------------------------------------------------------------------ Garbage collector
  // Deletes objects whose owner (ownerReferences) no longer exists. That's how deleting a Deployment
  // also removes its ReplicaSets and pods.
  var garbageCollector = {
    name: "garbage-collector", comp: "cm", label: "garbage collector",
    interest: function (w) { return w.type === "DELETED" && w.obj.kind !== "Pod"; },
    reconcile: function (sim) {
      var ctl = this, uids = {};
      sim.order.forEach(function (k) { var o = sim.objs[k]; if (o) uids[o.metadata.uid] = 1; });
      sim.order.slice().forEach(function (k) {
        var o = sim.objs[k], r = o && owner(o);
        if (!r || uids[r.uid] || o.metadata.deletionTimestamp || sim.expect["gc:" + o.metadata.uid]) return;
        sim.expect["gc:" + o.metadata.uid] = 1;
        sim.send({
          from: "cm", to: "api", tone: "ctrl", key: "gc",
          label: function (m) { return "delete orphan" + (m.n > 1 ? "s ×" + m.n : ""); },
          subItem: o.kind + " " + (o.kind === "Pod" ? o.metadata.name.split("-").pop() : o.metadata.name),
          apply: function () { delete sim.expect["gc:" + o.metadata.uid]; if (sim.get(o.kind, o.metadata.namespace, o.metadata.name) === o) sim.del(o, ctl.name); },
          log: { who: ctl.label, verb: "DELETE", path: apiPath(o.kind, o.metadata.namespace, o.metadata.name), code: 200 }
        });
      });
    }
  };

  // ------------------------------------------------------------------ EndpointSlice controller
  // Keeps one EndpointSlice per Service listing the IPs of the pods its selector matches.
  function endpointsFor(sim, svc) {
    return sim.list("Pod", svc.metadata.namespace).filter(function (p) { return matches(svc.spec.selector, p.metadata.labels) && p.status.podIP; }).map(function (p) {
      return {
        addresses: [p.status.podIP],
        conditions: { ready: podReady(p) && !p.metadata.deletionTimestamp, serving: podReady(p), terminating: !!p.metadata.deletionTimestamp },
        nodeName: p.spec.nodeName,
        targetRef: { kind: "Pod", name: p.metadata.name, namespace: p.metadata.namespace, uid: p.metadata.uid }
      };
    });
  }
  KL.endpointsFor = endpointsFor;
  var endpointSliceController = {
    name: "endpointslice-controller", comp: "cm", label: "endpointslice controller",
    interest: function (w, sim) {
      var o = w.obj;
      if (o.kind === "Service") return !!o.spec.selector && w.type !== "DELETED";
      if (o.kind !== "Pod" || (w.type === "MODIFIED" && w.prev === w.now)) return false;
      return sim.list("Service", o.metadata.namespace).some(function (s) { return matches(s.spec.selector, o.metadata.labels); });
    },
    reconcile: function (sim) {
      var ctl = this;
      sim.list("Service").forEach(function (svc) {
        if (!svc.spec.selector || svc.metadata.namespace !== "default") return;
        var ek = "eps:" + svc.metadata.uid;
        if (sim.expect[ek]) return;
        var slice = ownedBy(sim, "EndpointSlice", svc)[0];
        var want = endpointsFor(sim, svc);
        if (slice && canon(slice.endpoints) === canon(want)) return;
        sim.expect[ek] = 1;
        var ready = want.filter(function (e) { return e.conditions.ready; }).length;
        sim.send({
          from: "cm", to: "api", tone: "ctrl", key: "eps",
          label: slice ? "update EndpointSlice" : "create EndpointSlice",
          sub: svc.metadata.name + ": " + ready + " ready endpoint" + (ready === 1 ? "" : "s"),
          apply: function () {
            delete sim.expect[ek];
            if (sim.get("Service", svc.metadata.namespace, svc.metadata.name) !== svc) return;
            var eps = endpointsFor(sim, svc), port = svc.spec.ports[0];
            var s = ownedBy(sim, "EndpointSlice", svc)[0];
            if (s) { if (canon(s.endpoints) !== canon(eps)) sim.update(s, ctl.name, function (o) { o.endpoints = eps; }); return; }
            sim.create({
              apiVersion: "discovery.k8s.io/v1", kind: "EndpointSlice",
              metadata: {
                name: svc.metadata.name + "-" + sim.suffix(5), namespace: svc.metadata.namespace,
                labels: { "endpointslice.kubernetes.io/managed-by": "endpointslice-controller.k8s.io", "kubernetes.io/service-name": svc.metadata.name },
                ownerReferences: [{ apiVersion: "v1", kind: "Service", name: svc.metadata.name, uid: svc.metadata.uid, controller: true, blockOwnerDeletion: true }]
              },
              addressType: "IPv4",
              endpoints: eps,
              ports: [{ name: port.name || "", port: typeof port.targetPort === "number" ? port.targetPort : port.port, protocol: port.protocol }]
            }, ctl.name);
          },
          log: { who: ctl.label, verb: slice ? "PUT" : "POST", path: apiPath("EndpointSlice", svc.metadata.namespace, slice && slice.metadata.name), code: slice ? 200 : 201 }
        });
      });
    }
  };

  // ------------------------------------------------------------------ Scheduler
  function podCpu(p) { return p.spec.containers.reduce(function (b, c) { return b + cpuMilli(c.resources && c.resources.requests && c.resources.requests.cpu); }, 0); }
  KL.podCpu = podCpu;
  function podsOn(sim, node, tentative) {
    return sim.list("Pod").filter(function (p) { return p.spec.nodeName === node; }).concat((tentative && tentative[node]) || []);
  }
  KL.podsOn = podsOn;
  // Filter nodes that can run the pod, then score the rest (spread pods of the same owner, then least busy).
  // pin: the node a bound local PersistentVolume lives on (PV nodeAffinity), checked last like the VolumeBinding plugin
  function pickNode(sim, pod, tentative, pin) {
    var nodes = sim.list("Node"), reasons = { taint: 0, cpu: 0, unsched: 0, notready: 0, volaff: 0 }, taintKeys = {};
    var need = podCpu(pod);
    var feasible = nodes.filter(function (n) {
      if (n.spec.unschedulable) { reasons.unsched++; return false; }
      var bad = (n.spec.taints || []).filter(function (t) { return t.effect === "NoSchedule"; })[0];
      if (bad) { reasons.taint++; taintKeys[bad.key] = (taintKeys[bad.key] || 0) + 1; return false; }
      var ready = n.status.conditions.filter(function (c) { return c.type === "Ready"; })[0];
      if (!ready || ready.status !== "True") { reasons.notready++; return false; }
      var used = podsOn(sim, n.metadata.name, tentative).reduce(function (a, p) { return a + podCpu(p); }, 0);
      if (used + need > cpuMilli(n.status.allocatable.cpu)) { reasons.cpu++; return false; }
      if (pin && n.metadata.name !== pin) { reasons.volaff++; return false; }
      return true;
    });
    if (!feasible.length) {
      var parts = [];
      Object.keys(taintKeys).forEach(function (k) { parts.push(taintKeys[k] + " node(s) had untolerated taint {" + k + ": }"); });
      if (reasons.cpu) parts.push(reasons.cpu + " Insufficient cpu");
      if (reasons.unsched) parts.push(reasons.unsched + " node(s) were unschedulable");
      if (reasons.notready) parts.push(reasons.notready + " node(s) had untolerated taint {node.kubernetes.io/not-ready: }");
      if (reasons.volaff) parts.push(reasons.volaff + " node(s) had volume node affinity conflict");
      return { node: null, why: "0/" + nodes.length + " nodes are available: " + parts.join(", ") + ". preemption: 0/" + nodes.length + " nodes are available: " + (nodes.length - reasons.cpu) + " Preemption is not helpful for scheduling, " + reasons.cpu + " No preemption victims found for incoming pod." };
    }
    var ow = owner(pod), score = function (n) {
      var on = podsOn(sim, n.metadata.name, tentative);
      var same = on.filter(function (p) { var r = owner(p); return r && ow && r.uid === ow.uid; }).length;
      return same * 1000 + on.length;
    };
    feasible.sort(function (a, b) { return score(a) - score(b) || (a.metadata.name < b.metadata.name ? -1 : 1); });
    return { node: feasible[0].metadata.name };
  }

  var scheduler = {
    name: "default-scheduler", comp: "sched", label: "scheduler",
    // Freed capacity (a pod deleted somewhere) may let a Pending pod fit, so deletions wake the scheduler too.
    interest: function (w, sim) {
      if (w.obj.kind === "Node") return true;
      // a PVC getting bound (or created) can unblock a pod that waits for its volume
      if (w.obj.kind === "PersistentVolumeClaim") return sim.list("Pod").some(function (p) { return !p.spec.nodeName && !p.metadata.deletionTimestamp; });
      if (w.obj.kind !== "Pod") return false;
      if (!w.obj.spec.nodeName && !w.obj.metadata.deletionTimestamp && w.type !== "DELETED") return true;
      return w.type === "DELETED" && sim.list("Pod").some(function (p) { return !p.spec.nodeName; });
    },
    reconcile: function (sim) {
      var ctl = this, tentative = {};
      sim.list("Pod").forEach(function (p) {
        if (p.spec.nodeName || p.metadata.deletionTimestamp || sim.expect["bind:" + p.metadata.uid]) return;
        var vol = KL.podVolumes ? KL.podVolumes(sim, p) : null;
        if (vol && vol.waiting) return;                 // node chosen; waiting for the provisioner + binding
        var res = vol && vol.error ? { node: null, why: "0/" + sim.list("Node").length + " nodes are available: " + vol.error + ". preemption: 0/" + sim.list("Node").length + " nodes are available: " + sim.list("Node").length + " Preemption is not helpful for scheduling." } : pickNode(sim, p, tentative, vol && vol.pin);
        if (!res.node) {
          if (sim.expect["fs:" + p.metadata.uid] === res.why) return;
          sim.expect["fs:" + p.metadata.uid] = res.why;
          sim.event("Warning", "FailedScheduling", p, "default-scheduler", res.why);
          return;
        }
        var node = res.node, pod = p;
        (tentative[node] = tentative[node] || []).push(p);
        delete sim.expect["fs:" + p.metadata.uid];
        // WaitForFirstConsumer: the claim gets a volume only now, on the node picked for its first pod.
        // The scheduler writes that node onto the PVC and binds the pod once the PVC is Bound.
        if (vol && vol.unbound.length) {
          sim.expect["bind:" + p.metadata.uid] = 1;
          sim.send({
            from: "sched", to: "api", tone: "sched", label: "PATCH pvc: selected-node",
            sub: vol.unbound.map(function (c) { return c.metadata.name; }).join(", ") + " → " + node.replace("kind-", "") + " (for " + pod.metadata.name.split("-").pop() + ")",
            apply: function () {
              delete sim.expect["bind:" + pod.metadata.uid];
              vol.unbound.forEach(function (c) {
                if (sim.get("PersistentVolumeClaim", c.metadata.namespace, c.metadata.name) !== c) return;
                sim.update(c, ctl.name, function (o) { o.metadata.annotations = Object.assign({}, o.metadata.annotations, { "volume.kubernetes.io/selected-node": node }); });
              });
            },
            log: { who: ctl.label, verb: "PATCH", path: apiPath("PersistentVolumeClaim", pod.metadata.namespace, vol.unbound[0].metadata.name), code: 200 }
          });
          return;
        }
        sim.expect["bind:" + p.metadata.uid] = 1;
        sim.send({
          from: "sched", to: "api", tone: "sched", key: "bind",
          label: function (m) { return "bind" + (m.n > 1 ? " ×" + m.n : ""); },
          subItem: pod.metadata.name.split("-").pop() + " → " + node.replace("kind-", ""),
          apply: function () {
            delete sim.expect["bind:" + pod.metadata.uid];
            if (sim.get("Pod", pod.metadata.namespace, pod.metadata.name) !== pod) return;
            sim.update(pod, ctl.name, function (o) { o.spec.nodeName = node; o.status.conditions = [cond("PodScheduled", "True", sim.t)]; });
            sim.event("Normal", "Scheduled", pod, "default-scheduler", "Successfully assigned " + pod.metadata.namespace + "/" + pod.metadata.name + " to " + node);
          },
          log: { who: ctl.label, verb: "POST", path: apiPath("Pod", pod.metadata.namespace, pod.metadata.name) + "/binding", code: 201 }
        });
      });
    }
  };

  // ------------------------------------------------------------------ Kubelet
  var BACKOFF = [10, 20, 40, 80, 160, 300];   // container restart / image pull back-off (capped at 5 min)
  function imageBad(img) { return /:1\.99$|does-not-exist/.test(img); }
  // "nginx:1.27" → docker.io/library/nginx, "polinux/stress" → docker.io/polinux/stress, "registry.k8s.io/x" stays as is
  function imageRef(img) {
    var name = img.split(":")[0];
    return /^[^/]+\.[^/]+\//.test(name) ? name : (name.indexOf("/") >= 0 ? "docker.io/" : "docker.io/library/") + name;
  }
  function memMi(v) {
    var m = /^(\d+)(Mi|M|Gi|G)?$/.exec(String(v || ""));
    return m ? +m[1] * (/G/.test(m[2] || "") ? 1024 : 1) : 0;
  }
  function behavior(c) {
    var cmd = (c.command || []).concat(c.args || []).join(" ");
    var ex = /exit\s+([1-9]\d*)/.exec(cmd), sl = /sleep\s+(\d+)/.exec(cmd);
    var vm = /--vm-bytes\s+(\d+)([MG])/.exec(cmd), lim = memMi(c.resources && c.resources.limits && c.resources.limits.memory);
    if (vm && lim && +vm[1] * (vm[2] === "G" ? 1024 : 1) > lim) return { crash: true, oom: true, code: 137, reason: "OOMKilled", runtime: 1 };
    if (ex) return { crash: true, code: +ex[1], reason: "Error", runtime: sl ? +sl[1] : 1 };
    var hf = /touch \/tmp\/healthy;\s*sleep (\d+);\s*rm -f \/tmp\/healthy/.exec(cmd);
    return { crash: false, healthyFor: hf ? +hf[1] : null };
  }
  function probeMsg(pr) {
    if (pr.exec) return "cat: can't open '/tmp/healthy': No such file or directory";
    if (pr.httpGet) return "HTTP probe failed with statuscode: 500";
    return "probe failed";
  }
  // When the first probe runs, and when the failure is noticed (failureThreshold failures in a row).
  function probeTimes(pr, failFrom) {
    var d = pr.initialDelaySeconds || 0, per = pr.periodSeconds || 10, thr = pr.failureThreshold || 3;
    var t1 = d + Math.max(0, Math.ceil((failFrom - d) / per)) * per;
    return { first: Math.max(d, 0.5), detect: t1 + (thr - 1) * per, thr: thr, per: per };
  }
  KL.behavior = behavior;
  KL.containerLogs = function (pod) {
    var c = pod.spec.containers[0], cmd = (c.command || []).concat(c.args || []).join(" ");
    var echo = /echo\s+["']?([^;"']+)/.exec(cmd);
    if (echo) {
      var env = {};
      (pod._env || []).forEach(function (kv) { env[kv[0]] = kv[1]; });
      return [echo[1].trim().replace(/\$\{?(\w+)\}?/g, function (m, k) { return env[k] != null ? env[k] : ""; })];
    }
    var cs = (pod.status.containerStatuses || [])[0], st = cs && cs.state && cs.state.running;
    if (/nginx/.test(c.image) && st) {
      var ts = st.startedAt.replace("T", " ").replace("Z", "").replace(/-/g, "/");
      return ["/docker-entrypoint.sh: Configuration complete; ready for start up",
        ts + ' [notice] 1#1: using the "epoll" event method',
        ts + " [notice] 1#1: " + c.image.replace(":", "/"),
        ts + " [notice] 1#1: start worker processes"];
    }
    return [];
  };

  function makeKubelet(nodeName) {
    var comp = "kubelet:" + nodeName;
    var ctl = {
      name: comp, comp: comp, label: "kubelet " + nodeName.replace("kind-", ""), node: nodeName,
      interest: function (w, sim) {
        if (w.obj.kind === "Pod") return w.obj.spec.nodeName === nodeName && w.type !== "DELETED";
        // ConfigMaps / Secrets that pods on this node mount as files (the kubelet watches just those)
        if ((w.obj.kind === "ConfigMap" || w.obj.kind === "Secret") && w.type === "MODIFIED") return mounting(sim, w.obj).length > 0;
        return false;
      },
      // The kubelet watches with a field selector (spec.nodeName=<me>), so a newly bound pod arrives as ADDED.
      view: function (w) { return w.obj.kind === "Pod" && w.type === "MODIFIED" && w.prevNode !== nodeName ? Object.assign({}, w, { type: "ADDED" }) : w; },
      reconcile: function (sim, rel) {
        (rel || []).forEach(function (w) {
          if (w.obj.kind === "ConfigMap" || w.obj.kind === "Secret") mounting(sim, w.obj).forEach(function (p) { syncFiles(sim, p); });
        });
        sim.list("Pod").forEach(function (pod) {
          if (pod.spec.nodeName !== nodeName) return;
          if (pod.metadata.deletionTimestamp) { if (pod._stage !== "stopping") stop(sim, pod); return; }
          if (!pod._stage) start(sim, pod);
        });
      }
    };
    // running pods on this node that mount `src` (a ConfigMap or Secret) as a volume
    function mounting(sim, src) {
      return sim.list("Pod", src.metadata.namespace).filter(function (p) {
        return p.spec.nodeName === nodeName && p._files && !p.metadata.deletionTimestamp &&
          refsOf(p).vols.some(function (v) { return v.kind === src.kind && v.name === src.metadata.name; });
      });
    }
    function node(sim) { return sim.get("Node", "", nodeName); }
    function statusPath(pod) { return apiPath("Pod", pod.metadata.namespace, pod.metadata.name) + "/status"; }
    function short(pod) { return pod.metadata.name.split("-").pop(); }
    function cached(sim, img) { return (sim.cache[nodeName] || {})[img]; }

    // a status update now (or after `delay` sim seconds); `fn` runs only if the pod still exists and isn't being deleted
    function report(sim, pod, label, delay, fn, extraSub) {
      sim.send({
        from: comp, to: "api", tone: "kubelet", delay: delay, label: label, sub: short(pod) + (extraSub ? " " + extraSub : ""),
        apply: function () { if (!sim.down[nodeName] && alive(sim, pod)) fn(); },
        log: { who: ctl.label, verb: "PATCH", path: statusPath(pod), code: 200 }
      });
    }
    function base(sim, pod) {
      var hostIP = node(sim).status.addresses[0].address;
      return { hostIP: hostIP, hostIPs: [{ ip: hostIP }], startTime: pod.status.startTime || iso(sim.t), qosClass: pod.status.qosClass };
    }
    function ensureIP(sim, pod) {
      if (pod._ip) return pod._ip;
      var idx = node(sim).spec.podCIDR.split(".")[2];
      sim.ipNext[nodeName] = sim.ipNext[nodeName] || 2;
      return (pod._ip = "10.244." + idx + "." + (sim.ipNext[nodeName]++));
    }
    function cs(pod, state, ready) {
      var c = pod.spec.containers[0];
      var o = { name: c.name, image: c.image, imageID: pod._imageID || "", ready: ready, restartCount: pod._restarts || 0, started: !!state.running, state: state };
      if (pod._containerID && (state.running || state.terminated)) o.containerID = pod._containerID;
      if (pod._last && !state.terminated) o.lastState = { terminated: pod._last };
      return o;
    }
    function conds(sim, pod, ready, sandbox) {
      var c = pod.spec.containers[0].name;
      var sched = (pod.status.conditions || []).filter(function (x) { return x.type === "PodScheduled"; })[0] || cond("PodScheduled", "True", sim.t);
      var keep = function (type, status, reason, msg) {
        var old = (pod.status.conditions || []).filter(function (x) { return x.type === type; })[0];
        var n = cond(type, status, sim.t, reason, msg);
        if (old && old.status === status) n.lastTransitionTime = old.lastTransitionTime;
        return n;
      };
      return [
        keep("PodReadyToStartContainers", sandbox ? "True" : "False"),
        keep("Initialized", "True"),
        ready ? keep("Ready", "True") : keep("Ready", "False", "ContainersNotReady", "containers with unready status: [" + c + "]"),
        ready ? keep("ContainersReady", "True") : keep("ContainersReady", "False", "ContainersNotReady", "containers with unready status: [" + c + "]"),
        sched
      ];
    }

    function start(sim, pod) {
      pod._stage = "creating";
      if (KL.attachDisks) KL.attachDisks(sim, pod);
      var c = pod.spec.containers[0];
      report(sim, pod, "status: ContainerCreating", 0, function () {
        if (!cached(sim, c.image) || c.imagePullPolicy === "Always") sim.event("Normal", "Pulling", pod, "kubelet", 'Pulling image "' + c.image + '"');
        sim.update(pod, ctl.name, function (o) {
          o.status = Object.assign({ phase: "Pending", conditions: conds(sim, o, false, false) }, base(sim, o), {
            containerStatuses: [cs(o, { waiting: { reason: "ContainerCreating" } }, false)]
          });
        });
        if (usesConfig(pod)) readConfig(sim, pod); else pull(sim, pod);
      });
    }

    // Before starting, the kubelet fetches the ConfigMaps / Secrets the pod uses (and keeps watching them).
    function readConfig(sim, pod, retry) {
      var r = refsOf(pod), seen = {}, srcs = [];
      r.env.concat(r.vols).forEach(function (x) { if (x.kind && !seen[x.kind + x.name]) { seen[x.kind + x.name] = 1; srcs.push(x); } });
      var kinds = srcs.map(function (x) { return x.kind; }).filter(function (k, i, a) { return a.indexOf(k) === i; });
      sim.send({
        from: comp, to: "api", tone: "kubelet", delay: retry || 0, label: "GET " + kinds.join(" + "), sub: srcs.map(function (x) { return x.name; }).join(", ") + (retry ? " (retry)" : ""),
        apply: function () { if (!sim.down[nodeName] && alive(sim, pod)) mount(sim, pod); },
        log: { who: ctl.label, verb: "GET", path: apiPath(srcs[0].kind, pod.metadata.namespace, srcs[0].name) + (srcs.length > 1 ? " …" : ""), code: 200 }
      });
    }
    // Volumes first: a missing ConfigMap/Secret volume keeps the pod in ContainerCreating (FailedMount).
    function mount(sim, pod) {
      var ns = pod.metadata.namespace, r = refsOf(pod);
      var miss = r.vols.filter(function (v) { return !v.optional && !sim.get(v.kind, ns, v.name); })[0];
      if (miss) {
        sim.event("Warning", "FailedMount", pod, "kubelet", 'MountVolume.SetUp failed for volume "' + miss.vol + '" : ' + miss.kind.toLowerCase() + ' "' + miss.name + '" not found');
        var n = pod._mountFails = (pod._mountFails || 0) + 1;
        readConfig(sim, pod, BACKOFF[Math.min(n - 1, BACKOFF.length - 1)]);
        return;
      }
      pod._files = {};
      r.vols.forEach(function (v) { var src = sim.get(v.kind, ns, v.name); pod._files[v.vol] = src ? dataOf(src) : {}; });
      if (KL.attachDisks) KL.attachDisks(sim, pod);
      pull(sim, pod);
    }
    // A mounted ConfigMap/Secret changed: the kubelet rewrites the files on its next periodic sync of the pod
    // (every 60 s here), not right away. Env vars are never updated in a running container.
    function syncFiles(sim, pod) {
      var k = "files:" + pod.metadata.uid;
      if (sim.expect[k]) return;
      sim.expect[k] = 1;
      var per = 60, since = sim.t - (pod._started || sim.t), wait = per - (since % per);
      if (wait < 2) wait += per;
      wait = Math.round(wait * 10) / 10;
      var mounts = (pod.spec.containers[0].volumeMounts || []).map(function (m) { return m.mountPath; }).join(", ");
      sim.send({
        from: comp, to: "pod:" + pod.metadata.name, tone: "kubelet", delay: wait, label: "update mounted files", sub: mounts + " (periodic sync)",
        apply: function () {
          delete sim.expect[k];
          if (sim.down[nodeName] || !alive(sim, pod) || !pod._files) return;
          refsOf(pod).vols.forEach(function (v) { var src = sim.get(v.kind, pod.metadata.namespace, v.name); if (src) pod._files[v.vol] = dataOf(src); });
        }
      });
    }
    // An env var points at a ConfigMap/Secret (or key) that doesn't exist: CreateContainerConfigError, retried with back-off.
    function configError(sim, pod, msg) {
      var c = pod.spec.containers[0];
      sim.event("Warning", "Failed", pod, "kubelet", "Error: " + msg);
      sim.update(pod, ctl.name, function (o) {
        var ip = ensureIP(sim, o);
        o.status = Object.assign({ phase: "Pending", conditions: conds(sim, o, false, true) }, base(sim, o), {
          podIP: ip, podIPs: [{ ip: ip }],
          containerStatuses: [cs(o, { waiting: { reason: "CreateContainerConfigError", message: msg } }, false)]
        });
      });
      var n = pod._cfgFails = (pod._cfgFails || 0) + 1, wait = BACKOFF[Math.min(n - 1, BACKOFF.length - 1)];
      report(sim, pod, "retry: create container", wait, function () {
        sim.event("Normal", "Pulled", pod, "kubelet", 'Container image "' + c.image + '" already present on machine');
        run(sim, pod);
      }, "(after " + wait + "s back-off)");
    }

    function pull(sim, pod) {
      var c = pod.spec.containers[0];
      if (imageBad(c.image)) {
        report(sim, pod, "status: ErrImagePull", 1.4, function () {
          var why = 'failed to pull and unpack image "docker.io/library/' + c.image + '": failed to resolve reference "docker.io/library/' + c.image + '": docker.io/library/' + c.image + ": not found";
          sim.event("Warning", "Failed", pod, "kubelet", 'Failed to pull image "' + c.image + '": rpc error: code = NotFound desc = ' + why);
          sim.event("Warning", "Failed", pod, "kubelet", "Error: ErrImagePull");
          sim.update(pod, ctl.name, function (o) {
            var ip = ensureIP(sim, o);
            o.status = Object.assign({ phase: "Pending", conditions: conds(sim, o, false, true) }, base(sim, o), {
              podIP: ip, podIPs: [{ ip: ip }],
              containerStatuses: [cs(o, { waiting: { reason: "ErrImagePull", message: "rpc error: code = NotFound desc = " + why } }, false)]
            });
          });
          var n = pod._pullFails = (pod._pullFails || 0) + 1, wait = BACKOFF[Math.min(n - 1, BACKOFF.length - 1)];
          report(sim, pod, "status: ImagePullBackOff", 0.6, function () {
            sim.event("Normal", "BackOff", pod, "kubelet", 'Back-off pulling image "' + c.image + '"');
            sim.event("Warning", "Failed", pod, "kubelet", "Error: ImagePullBackOff");
            sim.update(pod, ctl.name, function (o) {
              o.status.containerStatuses = [cs(o, { waiting: { reason: "ImagePullBackOff", message: 'Back-off pulling image "' + c.image + '"' } }, false)];
            });
            report(sim, pod, "retry image pull", wait, function () {
              sim.event("Normal", "Pulling", pod, "kubelet", 'Pulling image "' + c.image + '"');
              pull(sim, pod);
            }, "(after " + wait + "s back-off)");
          });
        }, "(" + c.image + " not found)");
        return;
      }
      var hit = cached(sim, c.image) && c.imagePullPolicy !== "Always";
      var t = hit ? 0.4 : Math.round((1.6 + sim.rand() * 1.6) * 10) / 10;
      report(sim, pod, "status: Running", t, function () {
        if (hit) sim.event("Normal", "Pulled", pod, "kubelet", 'Container image "' + c.image + '" already present on machine');
        else {
          sim.event("Normal", "Pulled", pod, "kubelet", 'Successfully pulled image "' + c.image + '" in ' + t + "s (" + t + "s including waiting)");
          (sim.cache[nodeName] = sim.cache[nodeName] || {})[c.image] = true;
        }
        pod._imageID = imageRef(c.image) + "@sha256:" + sim.hex(16) + "…";
        run(sim, pod);
      }, hit ? "(image cached)" : "(pulled in " + t + "s)");
    }

    function setReady(v) {
      return function (o) {
        o.status.conditions = conds(sim0, o, v, true);
        o.status.containerStatuses = [cs(o, o.status.containerStatuses[0].state, v)];
      };
    }
    var sim0 = null;

    function run(sim, pod) {
      var c = pod.spec.containers[0], rp = c.readinessProbe, lp = c.livenessProbe, b = behavior(c);
      sim0 = sim;
      if (usesConfig(pod)) {
        var envr = resolveEnv(sim, pod);
        if (envr.error) { configError(sim, pod, envr.error); return; }
        pod._env = envr.env;
      } else if (c.env) pod._env = resolveEnv(sim, pod).env;
      pod._gen = (pod._gen || 0) + 1;
      pod._readyWanted = !rp;
      sim.event("Normal", "Created", pod, "kubelet", "Created container: " + c.name);
      sim.event("Normal", "Started", pod, "kubelet", "Started container " + c.name);
      pod._containerID = "containerd://" + sim.hex(16) + "…";
      pod._started = sim.t;
      sim.update(pod, ctl.name, function (o) {
        var ip = ensureIP(sim, o);
        o.status = Object.assign({ phase: "Running", conditions: conds(sim, o, !rp, true) }, base(sim, o), {
          podIP: ip, podIPs: [{ ip: ip }],
          containerStatuses: [cs(o, { running: { startedAt: iso(sim.t) } }, !rp)]
        });
      });
      pod._stage = "running";
      if (KL.onContainerStart) KL.onContainerStart(sim, pod);
      if (b.crash) { crash(sim, pod, b); return; }
      if (rp) readiness(sim, pod, rp, b);
      if (lp && b.healthyFor != null) liveness(sim, pod, lp, b);
    }

    // readiness: not Ready until the first probe passes; not Ready again after failureThreshold failures (no restart)
    function readiness(sim, pod, rp, b) {
      var gen = pod._gen, tm = probeTimes(rp, b.healthyFor != null ? b.healthyFor : Infinity);
      if (b.healthyFor == null || tm.first < b.healthyFor) {
        report(sim, pod, "status: Ready", tm.first, function () {
          if (pod._gen !== gen) return;
          pod._readyWanted = true;
          sim.update(pod, ctl.name, setReady(true));
        }, "(readiness probe passed)");
      }
      if (b.healthyFor != null) {
        report(sim, pod, "status: not Ready", tm.detect, function () {
          if (pod._gen !== gen) return;
          pod._readyWanted = false;
          sim.event("Warning", "Unhealthy", pod, "kubelet", "Readiness probe failed: " + probeMsg(rp) + "  (x" + tm.thr + " over " + (tm.thr - 1) * tm.per + "s)");
          sim.update(pod, ctl.name, setReady(false));
        }, "(readiness probe failed " + tm.thr + "×)");
      }
    }

    // liveness: after failureThreshold failures the kubelet kills the container and starts it again
    function liveness(sim, pod, lp, b) {
      var gen = pod._gen, c = pod.spec.containers[0], tm = probeTimes(lp, b.healthyFor);
      report(sim, pod, "kill container", tm.detect, function () {
        if (pod._gen !== gen) return;
        sim.event("Warning", "Unhealthy", pod, "kubelet", "Liveness probe failed: " + probeMsg(lp) + "  (x" + tm.thr + " over " + (tm.thr - 1) * tm.per + "s)");
        sim.event("Normal", "Killing", pod, "kubelet", "Container " + c.name + " failed liveness probe, will be restarted");
        pod._last = { containerID: pod._containerID, exitCode: 137, finishedAt: iso(sim.t), reason: "Error", startedAt: iso(pod._started) };
        pod._readyWanted = false;
        sim.update(pod, ctl.name, function (o) {
          o.status.conditions = conds(sim, o, false, true);
          o.status.containerStatuses = [cs(o, { terminated: pod._last }, false)];
        });
        report(sim, pod, "restart container", 1, function () {
          pod._restarts = (pod._restarts || 0) + 1;
          sim.event("Normal", "Pulled", pod, "kubelet", 'Container image "' + c.image + '" already present on machine');
          run(sim, pod);
        }, "(after liveness kill)");
      }, "(liveness probe failed " + tm.thr + "×)");
    }

    function crash(sim, pod, b) {
      var c = pod.spec.containers[0];
      report(sim, pod, "status: " + b.reason + " (exit " + b.code + ")", b.runtime, function () {
        pod._last = { containerID: pod._containerID, exitCode: b.code, finishedAt: iso(sim.t), reason: b.reason, startedAt: iso(pod._started) };
        sim.update(pod, ctl.name, function (o) {
          o.status.conditions = conds(sim, o, false, true);
          o.status.containerStatuses = [cs(o, { terminated: pod._last }, false)];
        });
        var n = pod._restarts || 0, wait = BACKOFF[Math.min(n, BACKOFF.length - 1)];
        report(sim, pod, "status: CrashLoopBackOff", 0.5, function () {
          var who = pod.metadata.name + "_" + pod.metadata.namespace + "(" + pod.metadata.uid + ")";
          sim.event("Warning", "BackOff", pod, "kubelet", "Back-off restarting failed container " + c.name + " in pod " + who);
          sim.update(pod, ctl.name, function (o) {
            o.status.containerStatuses = [cs(o, { waiting: { reason: "CrashLoopBackOff", message: "back-off " + wait + "s restarting failed container=" + c.name + " pod=" + who } }, false)];
          });
          report(sim, pod, "restart container", wait, function () {
            pod._restarts = (pod._restarts || 0) + 1;
            sim.event("Normal", "Pulled", pod, "kubelet", 'Container image "' + c.image + '" already present on machine');
            run(sim, pod);
          }, "(after " + wait + "s back-off)");
        });
      }, b.oom ? "(used more memory than its limit)" : "(exited after " + b.runtime + "s)");
    }

    // The machine is back: report the node Ready, then re-report pods the node controller marked not ready.
    ctl.back = function (sim) {
      var n = node(sim);
      sim.send({
        from: comp, to: "api", tone: "kubelet", label: "node status: Ready", sub: nodeName + " is back",
        apply: function () {
          sim.update(n, ctl.name, function (o) {
            o.status.conditions = [
              { type: "MemoryPressure", status: "False", reason: "KubeletHasSufficientMemory" },
              { type: "DiskPressure", status: "False", reason: "KubeletHasNoDiskPressure" },
              { type: "PIDPressure", status: "False", reason: "KubeletHasSufficientPID" },
              { type: "Ready", status: "True", reason: "KubeletReady", message: "kubelet is posting ready status" }
            ];
          });
          sim.event("Normal", "NodeReady", n, "kubelet", "Node " + nodeName + " status is now: NodeReady");
          sim.send({
            from: "cm", to: "api", tone: "ctrl", label: "remove taints", sub: nodeName + ": node.kubernetes.io/unreachable",
            apply: function () {
              sim.update(n, "node-lifecycle-controller", function (o) {
                o.spec.taints = (o.spec.taints || []).filter(function (t) { return t.key !== "node.kubernetes.io/unreachable"; });
                if (!o.spec.taints.length) delete o.spec.taints;
              });
            },
            log: { who: "node lifecycle controller", verb: "PATCH", path: "/api/v1/nodes/" + nodeName, code: 200 }
          });
          sim.resume(comp);   // the watch reconnects: everything that happened meanwhile arrives now
          sim.list("Pod").forEach(function (p) {
            if (p.spec.nodeName === nodeName && !p.metadata.deletionTimestamp && p._stage === "running" && p._readyWanted && !podReady(p))
              report(sim, p, "status: Ready", 0.3, function () { sim.update(p, ctl.name, setReady(true)); }, "(still running)");
          });
        },
        log: { who: ctl.label, verb: "PATCH", path: "/api/v1/nodes/" + nodeName + "/status", code: 200 }
      });
    };

    // The pod got a deletionTimestamp: stop the container (SIGTERM), then tell the API server it's gone.
    function stop(sim, pod) {
      pod._stage = "stopping";
      var c = pod.spec.containers[0], wasRunning = podReady(pod);
      sim.event("Normal", "Killing", pod, "kubelet", "Stopping container " + c.name);
      sim.send({
        from: comp, to: "api", tone: "kubelet", delay: wasRunning ? 0.8 : 0.2, label: "DELETE pod (grace 0)", sub: short(pod) + " stopped",
        apply: function () {
          if (sim.get("Pod", pod.metadata.namespace, pod.metadata.name) === pod) sim.remove(pod, ctl.name);
          if (KL.onContainerStop) KL.onContainerStop(sim, pod);
        },
        log: { who: ctl.label, verb: "DELETE", path: apiPath("Pod", pod.metadata.namespace, pod.metadata.name), code: 200 }
      });
    }
    return ctl;
  }

  // ------------------------------------------------------------------ node lifecycle (docker stop / start a node)
  var NODE_GRACE = 40, TOLERATION = 300;
  KL.nodeDown = function (sim, name) {
    if (sim.down[name]) return;
    sim.down[name] = true;
    sim.pause("kubelet:" + name);          // its kubelet is gone: no heartbeats, no watch connection
    var n = sim.get("Node", "", name), mine = function () {
      return sim.list("Pod", "default").filter(function (p) { return p.spec.nodeName === name && !p.metadata.deletionTimestamp; });
    };
    sim.send({
      from: "cm", to: "api", tone: "ctrl", delay: NODE_GRACE, label: "node status: Unknown", sub: name + ": no heartbeat for " + NODE_GRACE + "s",
      apply: function () {
        if (!sim.down[name]) return;
        sim.update(n, "node-lifecycle-controller", function (o) {
          o.status.conditions.forEach(function (c) { c.status = "Unknown"; c.reason = "NodeStatusUnknown"; c.message = "Kubelet stopped posting node status."; });
          o.spec.taints = (o.spec.taints || []).filter(function (t) { return t.key !== "node.kubernetes.io/unreachable"; }).concat([
            { effect: "NoSchedule", key: "node.kubernetes.io/unreachable", timeAdded: iso(sim.t) },
            { effect: "NoExecute", key: "node.kubernetes.io/unreachable", timeAdded: iso(sim.t) }]);
        });
        sim.event("Normal", "NodeNotReady", n, "node-controller", "Node " + name + " status is now: NodeNotReady");
        mine().forEach(function (p) {
          sim.update(p, "node-lifecycle-controller", function (o) {
            (o.status.conditions || []).forEach(function (c) { if (c.type === "Ready") { c.status = "False"; c.lastTransitionTime = iso(sim.t); } });
          });
          sim.event("Warning", "NodeNotReady", p, "node-controller", "Node is not ready");
        });
        sim.send({
          from: "cm", to: "api", tone: "ctrl", delay: TOLERATION, label: "evict pods", sub: name + ": unreachable for " + TOLERATION + "s",
          apply: function () {
            if (!sim.down[name]) return;
            mine().forEach(function (p) {
              sim.del(p, "taint-eviction-controller");
              sim.event("Normal", "TaintManagerEviction", p, "taint-eviction-controller", "Marking for deletion Pod " + p.metadata.namespace + "/" + p.metadata.name);
            });
          },
          log: { who: "taint eviction controller", verb: "DELETE", path: "/api/v1/namespaces/default/pods/… (on " + name + ")", code: 200 }
        });
      },
      log: { who: "node lifecycle controller", verb: "PATCH", path: "/api/v1/nodes/" + name + "/status", code: 200 }
    });
  };
  KL.nodeUp = function (sim, name) {
    if (!sim.down[name]) return;
    sim.down[name] = false;
    sim.controllers.filter(function (c) { return c.name === "kubelet:" + name; })[0].back(sim);
  };
  // "docker stop|start <node>" (in kind, a node is a Docker container)
  KL.docker = function (sim, line) {
    sim.print("$ docker " + line);
    var p = line.trim().split(/\s+/), node = p[1];
    if (!/^(stop|start)$/.test(p[0]) || !sim.get("Node", "", node)) { sim.print("docker: in Kube Lab only `docker stop <node>` and `docker start <node>` work (e.g. docker stop kind-worker2)"); return; }
    if (node === "kind-control-plane") { sim.print("(Kube Lab keeps the control plane running; try a worker)"); return; }
    sim.print(node);
    if (p[0] === "stop") KL.nodeDown(sim, node); else KL.nodeUp(sim, node);
  };

  // ------------------------------------------------------------------ kube-proxy and CoreDNS (watchers, no writes)
  function makeProxy(nodeName) {
    return {
      name: "kube-proxy:" + nodeName, comp: "proxy:" + nodeName, label: "kube-proxy " + nodeName.replace("kind-", ""),
      interest: function (w) { return (w.obj.kind === "Service" && w.obj.metadata.namespace === "default") || w.obj.kind === "EndpointSlice"; },
      reconcile: function (sim) {
        var r = sim.rules[nodeName] = {};
        sim.list("Service").forEach(function (s) {
          var slice = sim.list("EndpointSlice", s.metadata.namespace).filter(function (e) { return e.metadata.labels["kubernetes.io/service-name"] === s.metadata.name; })[0];
          r[s.spec.clusterIP] = slice ? slice.endpoints.filter(function (e) { return e.conditions.ready; }).map(function (e) { return e.addresses[0]; }) : [];
        });
      }
    };
  }
  var coreDNS = {
    name: "coredns", comp: "dns", label: "CoreDNS",
    interest: function (w) { return w.obj.kind === "Service" && w.obj.metadata.namespace === "default" && w.obj.metadata.name !== "kubernetes"; },
    reconcile: function () {}
  };
  KL.dnsName = function (svc) { return svc.metadata.name + "." + svc.metadata.namespace + ".svc." + CLUSTER_DOMAIN; };

  // ------------------------------------------------------------------ the cluster (kind: 1 control plane + 3 workers)
  KL.WORKERS = ["kind-worker", "kind-worker2", "kind-worker3"];
  var VERSION = "v1.34.0";

  function makeNode(name, i, cp) {
    var labels = { "beta.kubernetes.io/arch": "arm64", "beta.kubernetes.io/os": "linux", "kubernetes.io/arch": "arm64", "kubernetes.io/hostname": name, "kubernetes.io/os": "linux" };
    if (cp) labels["node-role.kubernetes.io/control-plane"] = "";
    var spec = { podCIDR: "10.244." + i + ".0/24", podCIDRs: ["10.244." + i + ".0/24"], providerID: "kind://docker/kind/" + name };
    if (cp) spec.taints = [{ effect: "NoSchedule", key: "node-role.kubernetes.io/control-plane" }];
    return {
      apiVersion: "v1", kind: "Node", metadata: { name: name, labels: labels }, spec: spec,
      status: {
        addresses: [{ address: "172.18.0." + (i + 2), type: "InternalIP" }, { address: name, type: "Hostname" }],
        allocatable: { cpu: "2", "ephemeral-storage": "61202244Ki", memory: "4010312Ki", pods: "110" },
        capacity: { cpu: "2", "ephemeral-storage": "61202244Ki", memory: "4010312Ki", pods: "110" },
        conditions: [
          { type: "MemoryPressure", status: "False", reason: "KubeletHasSufficientMemory" },
          { type: "DiskPressure", status: "False", reason: "KubeletHasNoDiskPressure" },
          { type: "PIDPressure", status: "False", reason: "KubeletHasSufficientPID" },
          { type: "Ready", status: "True", reason: "KubeletReady", message: "kubelet is posting ready status" }
        ],
        nodeInfo: { architecture: "arm64", containerRuntimeVersion: "containerd://2.1.3", kernelVersion: "6.10.14-linuxkit", kubeProxyVersion: VERSION, kubeletVersion: VERSION, operatingSystem: "linux", osImage: "Debian GNU/Linux 12 (bookworm)" }
      }
    };
  }
  function systemPod(sim, name, node, ip, age, labels) {
    var p = {
      apiVersion: "v1", kind: "Pod", metadata: { name: name, namespace: "kube-system", labels: labels || {} },
      spec: { nodeName: node, containers: [{ name: name.split("-")[0], image: "registry.k8s.io/" + name.split("-")[0], resources: {} }] },
      status: { phase: "Running", podIP: ip, hostIP: ip, containerStatuses: [{ name: name.split("-")[0], ready: true, restartCount: 0, state: { running: {} } }] }
    };
    p._stage = "running";
    sim.seed(p, age);
  }

  KL.makeCluster = function (seed) {
    var sim = new Sim(seed), age = 900;
    sim.seed(makeNode("kind-control-plane", 0, true), age);
    KL.WORKERS.forEach(function (n, i) { sim.seed(makeNode(n, i + 1, false), age - 20); });
    var cp = "kind-control-plane", cpIP = "172.18.0.2";
    ["etcd", "kube-apiserver", "kube-controller-manager", "kube-scheduler"].forEach(function (c) { systemPod(sim, c + "-" + cp, cp, cpIP, age, { component: c, tier: "control-plane" }); });
    [cp].concat(KL.WORKERS).forEach(function (n, i) {
      var ip = "172.18.0." + (i + 2);
      systemPod(sim, "kube-proxy-" + sim.suffix(5), n, ip, age - 20, { "k8s-app": "kube-proxy" });
      systemPod(sim, "kindnet-" + sim.suffix(5), n, ip, age - 20, { app: "kindnet" });
    });
    var dnsHash = sim.suffix(10);
    systemPod(sim, "coredns-" + dnsHash + "-" + sim.suffix(5), cp, "10.244.0.2", age - 10, { "k8s-app": "kube-dns" });
    systemPod(sim, "coredns-" + dnsHash + "-" + sim.suffix(5), cp, "10.244.0.3", age - 10, { "k8s-app": "kube-dns" });
    sim.seed({ apiVersion: "v1", kind: "Service", metadata: { name: "kubernetes", namespace: "default", labels: { component: "apiserver", provider: "kubernetes" } },
      spec: { clusterIP: "10.96.0.1", clusterIPs: ["10.96.0.1"], internalTrafficPolicy: "Cluster", ipFamilies: ["IPv4"], ipFamilyPolicy: "SingleStack", ports: [{ name: "https", port: 443, protocol: "TCP", targetPort: 6443 }], sessionAffinity: "None", type: "ClusterIP" }, status: { loadBalancer: {} } }, age);
    sim.seed({ apiVersion: "v1", kind: "Service", metadata: { name: "kube-dns", namespace: "kube-system", labels: { "k8s-app": "kube-dns", "kubernetes.io/name": "CoreDNS" } },
      spec: { clusterIP: "10.96.0.10", clusterIPs: ["10.96.0.10"], ports: [{ name: "dns", port: 53, protocol: "UDP", targetPort: 53 }, { name: "dns-tcp", port: 53, protocol: "TCP", targetPort: 53 }, { name: "metrics", port: 9153, protocol: "TCP", targetPort: 9153 }], selector: { "k8s-app": "kube-dns" }, type: "ClusterIP" }, status: { loadBalancer: {} } }, age);

    // Every namespace has this ConfigMap (the cluster CA, for pods that call the API server). Fixed uid: no random draws.
    sim.seed({ apiVersion: "v1", kind: "ConfigMap", metadata: { name: "kube-root-ca.crt", namespace: "default", uid: "5c0e7a1d-2b9f-4e61-8a3c-0d4f6b1e9a72", annotations: { "kubernetes.io/description": "Contains a CA bundle that can be used to verify the kube-apiserver when using internal endpoints such as the internal service IP or kubernetes.default.svc. No other usage is guaranteed across distributions of Kubernetes clusters." } },
      data: { "ca.crt": "-----BEGIN CERTIFICATE-----  (kind's cluster CA)  -----END CERTIFICATE-----" } }, age);

    if (KL.seedExtras) KL.seedExtras(sim);   // fixed names/uids only: no random draws
    sim.addons = {};      // ingress: "starting" | "ready", metrics: "starting" | "ready"
    sim.controllers = [deploymentController, replicaSetController, endpointSliceController, garbageCollector, scheduler]
      .concat(KL.extraControllers ? KL.extraControllers() : [])
      .concat(KL.WORKERS.map(makeKubelet)).concat(KL.WORKERS.map(makeProxy)).concat([coreDNS]);
    return sim;
  };

  // for js/addons.js (Ingress controller, metrics-server, HorizontalPodAutoscaler controller)
  KL.simx = { cond: cond, sameStatus: sameStatus, ownedBy: ownedBy, statusUpdate: statusUpdate, alive: alive, prune: prune, pct: pct, BACKOFF: BACKOFF };
})();
