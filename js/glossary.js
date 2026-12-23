/* Kube Lab · glossary.js
 * Key terms in plain words. Terms in the lesson text get a dotted underline: hover for the definition,
 * click to open the Glossary (also: sidebar → Reference → Glossary, or the G key).
 * Each entry: [term, category, definition, lesson id that teaches it, words to link in lesson text (case-sensitive)]
 */
(function () {
  "use strict";
  var T = [
    // basics
    ["Container", "Basics", "A running copy of an image: an isolated process with its own files and network. Many containers can run from one image.", "intro", ["container", "containers", "Container"]],
    ["Image", "Basics", "A package of an app plus everything it needs (libraries, settings), stored in layers. Named like nginx:1.27 (name:tag).", "intro", ["image", "images"]],
    ["Registry", "Basics", "Where images are stored and pulled from, e.g. Docker Hub (docker.io) or registry.k8s.io.", "intro", ["registry"]],
    ["Cluster", "Basics", "A set of machines (nodes) run by Kubernetes as one system: a control plane plus worker nodes.", "tour", ["cluster"]],
    ["Node", "Basics", "A machine that's part of the cluster. Worker nodes run your pods; the control-plane node runs Kubernetes itself. In kind, each node is a Docker container.", "tour", ["node", "nodes", "worker node", "worker nodes"]],
    ["kind", "Basics", "Kubernetes IN Docker: a tool that runs a whole cluster on your laptop, each node as a Docker container. This lab is a simulated kind cluster.", "tour", ["kind cluster"]],
    ["kubectl", "Basics", "The command-line client for Kubernetes. Every kubectl command is an HTTPS request to the API server.", "tour", []],
    ["Manifest (YAML)", "Basics", "A file describing objects you want (kind, metadata, spec). `kubectl apply -f file.yaml` sends it to the API server.", "deployment", ["manifest", "YAML"]],
    ["Desired state", "Basics", "What you asked for (the spec), e.g. “3 copies of nginx”. Kubernetes keeps comparing it with what actually exists and fixes differences.", "intro", ["desired state"]],
    ["Namespace", "Basics", "A folder for objects inside one cluster. Everything in this lab lives in “default”; Kubernetes' own parts live in “kube-system”.", "tour", ["namespace", "namespaces"]],
    ["Label", "Basics", "A key=value tag on an object, like app=web. Services, Deployments and NetworkPolicies find their pods by label.", "deployment", ["label", "labels", "labelled"]],
    ["Selector", "Basics", "A label query, like app=web. “Select every pod with this label.”", "deployment", ["selector"]],
    ["Spec and status", "Basics", "Every object has a spec (what you want, written by you) and a status (what's happening, written by Kubernetes). In the Inspector: blue = spec, green = status.", "deployment", ["spec", "status"]],
    // control plane
    ["Control plane", "Control plane", "The brain of the cluster: API server, etcd, scheduler and controller manager. It decides; the nodes do.", "tour", ["control plane"]],
    ["API server", "Control plane", "kube-apiserver, the front door and hub. Checks every request, stores objects in etcd and notifies everyone watching. Components never talk to each other directly.", "tour", ["API server"]],
    ["etcd", "Control plane", "A consistent key-value database: the cluster's memory and source of truth. Only the API server reads and writes it.", "tour", ["etcd"]],
    ["Scheduler", "Control plane", "kube-scheduler: picks a node for each new pod (filter nodes that can't run it, score the rest) and writes its choice. It never starts containers.", "tour", ["scheduler"]],
    ["Controller manager", "Control plane", "kube-controller-manager: runs many controllers (Deployment, ReplicaSet, EndpointSlice, Node …) in one process.", "tour", ["controller manager"]],
    ["Controller", "Control plane", "A control loop: watch objects, compare the spec with reality, act to close the gap, repeat. Kubernetes is built out of these.", "deployment", ["controller", "controllers", "control loop", "control loops"]],
    ["Watch", "Control plane", "A long-running request that streams changes. Controllers, the scheduler and kubelets watch the API server instead of asking over and over.", "deployment", ["watch event", "watch events", "watches"]],
    ["Reconcile", "Control plane", "What a controller does each time it looks: make reality match the desired state.", "deployment", ["reconcile", "reconciles"]],
    ["Event", "Control plane", "A short record of something that happened (Scheduled, Pulled, Started, Killing, FailedScheduling …). See them with `kubectl get events` or `describe`.", "deployment", ["Events", "events"]],
    // nodes
    ["kubelet", "Nodes", "The agent on every node. Watches the pods assigned to its node, starts their containers through the container runtime, reports status and sends heartbeats.", "tour", ["kubelet", "kubelets"]],
    ["Container runtime", "Nodes", "The software that actually runs containers on a node. kind uses containerd.", "deployment", ["containerd", "container runtime"]],
    ["kube-proxy", "Nodes", "Runs on every node and programs packet rules so that a Service's IP reaches one of its ready pods.", "services", ["kube-proxy"]],
    ["Taint and toleration", "Nodes", "A taint on a node keeps pods off unless they tolerate it. The control-plane node is tainted, so your pods run on workers.", "node-trouble", ["taint", "taints", "toleration"]],
    ["Cordon and drain", "Nodes", "Cordon marks a node “no new pods”. Drain cordons it and evicts its pods so they move elsewhere (for maintenance).", "node-trouble", ["cordon", "Cordon", "drain", "Drain"]],
    // workloads
    ["Pod", "Workloads", "The smallest thing Kubernetes runs: one or more containers that share an IP and run together on one node. Usually created for you by a Deployment.", "intro", ["Pod", "pod", "pods", "Pods"]],
    ["Deployment", "Workloads", "Keeps a number of identical pods running and updates them safely (rolling update). You'll create Deployments far more often than pods.", "deployment", ["Deployment", "Deployments", "deployment"]],
    ["ReplicaSet", "Workloads", "Keeps N copies of one pod template running. A Deployment creates one per version of its template; you rarely touch them directly.", "deployment", ["ReplicaSet", "ReplicaSets"]],
    ["Replica", "Workloads", "One copy of a pod. replicas: 3 = three identical pods.", "scaling", ["replica", "replicas"]],
    ["Rolling update", "Workloads", "Replacing pods with a new version a few at a time, so the app keeps serving. Controlled by maxSurge and maxUnavailable.", "rolling-update", ["rolling update", "rollout"]],
    ["Rollback", "Workloads", "Going back to the previous version: `kubectl rollout undo` scales an older ReplicaSet back up.", "rolling-update", ["rollback", "roll back"]],
    ["Self-healing", "Workloads", "Controllers replace pods that disappear, and kubelets restart containers that crash.", "self-healing", ["self-healing"]],
    // networking
    ["Service", "Networking", "A stable name and virtual IP (ClusterIP) in front of a changing set of pods picked by label.", "services", ["Service", "Services"]],
    ["ClusterIP", "Networking", "The virtual IP a Service gets (10.96.x.y here). No process listens on it; kube-proxy rules forward it to pod IPs.", "services", ["ClusterIP"]],
    ["EndpointSlice", "Networking", "The list of pod IPs behind a Service, kept up to date by a controller. Only ready pods get traffic.", "services", ["EndpointSlice", "EndpointSlices", "endpoints"]],
    ["CoreDNS", "Networking", "The cluster's DNS server. Turns a Service name like web into its ClusterIP.", "services", ["CoreDNS", "DNS"]],
    ["Ingress", "Networking", "HTTP routing rules from outside the cluster to Services (by host and path). Needs an Ingress controller to do anything.", "ingress", ["Ingress", "Ingresses"]],
    ["Ingress controller", "Networking", "A pod (e.g. ingress-nginx) that reads Ingress rules and actually routes the traffic.", "ingress", ["Ingress controller", "ingress-nginx"]],
    ["NetworkPolicy", "Networking", "Firewall rules for pods, by label. Once a policy selects a pod, only allowed traffic reaches it (or leaves it).", "network-policy", ["NetworkPolicy", "NetworkPolicies"]],
    // health & resources
    ["Readiness probe", "Health & resources", "A check that says “ready for traffic”. Failing it removes the pod from its Service's endpoints; nothing restarts.", "probes-limits", ["readiness probe", "readinessProbe", "readiness"]],
    ["Liveness probe", "Health & resources", "A check that says “still alive”. Failing it makes the kubelet restart the container.", "probes-limits", ["liveness probe", "livenessProbe"]],
    ["Requests and limits", "Health & resources", "Requests = what a container is guaranteed (used for scheduling). Limits = the most it may use; over the memory limit it's killed (OOMKilled).", "probes-limits", ["CPU requests", "memory limit", "resource limits", "limits"]],
    ["OOMKilled", "Health & resources", "The container used more memory than its limit and the kernel killed it (exit code 137).", "probes-limits", ["OOMKilled"]],
    ["HPA", "Health & resources", "HorizontalPodAutoscaler: changes a Deployment's replicas to keep average CPU near a target.", "hpa", ["HPA", "HorizontalPodAutoscaler"]],
    ["metrics-server", "Health & resources", "Collects CPU and memory from every kubelet for `kubectl top` and the HPA.", "hpa", ["metrics-server"]],
    // config & storage
    ["ConfigMap", "Config & storage", "Plain key/value settings kept outside the image. Pods read them as env vars or files.", "config-secrets", ["ConfigMap", "ConfigMaps"]],
    ["Secret", "Config & storage", "Like a ConfigMap, for passwords and keys. Stored base64-encoded, which is NOT encryption.", "config-secrets", ["Secret", "Secrets"]],
    ["PersistentVolumeClaim", "Config & storage", "PVC: a request for storage (size + access mode). Pods mount the claim; the data outlives the pod.", "storage", ["PersistentVolumeClaim", "PVC", "PVCs", "claim"]],
    ["PersistentVolume", "Config & storage", "PV: the real storage behind a PVC (here a directory on one node). Usually made automatically by a provisioner.", "storage", ["PersistentVolume", "PV", "PVs"]],
    ["StorageClass", "Config & storage", "A recipe for making volumes: which provisioner and when to bind. kind's default is “standard” (local-path).", "storage", ["StorageClass"]],
    ["Finalizer", "Config & storage", "A marker that delays deletion until some controller has cleaned up (e.g. pvc-protection keeps a PVC while a pod uses it).", "storage", ["finalizer"]],
    // troubleshooting
    ["Pending", "Troubleshooting", "The pod is accepted but not running yet: no node fits (see FailedScheduling), or it waits for a volume.", "scaling", ["Pending"]],
    ["CrashLoopBackOff", "Troubleshooting", "The container keeps crashing; the kubelet waits longer before each restart (10 s, 20 s, 40 s … up to 5 min).", "self-healing", ["CrashLoopBackOff"]],
    ["ImagePullBackOff", "Troubleshooting", "The image can't be pulled (wrong name or tag, no access); the kubelet retries with growing waits.", "rolling-update", ["ImagePullBackOff", "ErrImagePull"]],
    ["Garbage collector", "Troubleshooting", "Deletes objects whose owner is gone (via ownerReferences): delete a Deployment and its ReplicaSets and pods go too.", "self-healing", ["garbage collector", "ownerReferences"]]
  ];
  var BY = {};
  T.forEach(function (t) { BY[t[0]] = t; });
  // text with `code` spans
  function rich(elm, text) {
    text.split(/(`[^`]+`)/).forEach(function (part) {
      if (/^`[^`]+`$/.test(part)) { var c = document.createElement("code"); c.textContent = part.slice(1, -1); elm.appendChild(c); }
      else elm.appendChild(document.createTextNode(part));
    });
    return elm;
  }
  function lessonOf(id) { return (KL.LESSONS || []).filter(function (l) { return l.id === id; })[0]; }

  // ---------------- hover definition (one floating box for the whole page)
  var tip;
  function showTip(span, t) {
    if (!tip) { tip = document.createElement("div"); tip.className = "gl-tip"; document.body.appendChild(tip); }
    tip.innerHTML = "";
    var b = document.createElement("b"); b.textContent = t[0]; tip.appendChild(b);
    tip.appendChild(rich(document.createElement("div"), t[2]));
    var s = document.createElement("small"); s.textContent = "Click for the Glossary"; tip.appendChild(s);
    tip.classList.add("on");
    var r = span.getBoundingClientRect(), w = tip.offsetWidth, hgt = tip.offsetHeight;
    var x = Math.max(8, Math.min(window.innerWidth - w - 8, r.left + r.width / 2 - w / 2)), y = r.top - hgt - 8;
    if (y < 8) y = r.bottom + 8;
    tip.style.left = x + "px"; tip.style.top = y + "px";
  }
  function hideTip() { if (tip) tip.classList.remove("on"); }

  // ---------------- link terms in lesson text: first mention of each term per step
  var WORDS = [];
  T.forEach(function (t) { t[4].forEach(function (w) { WORDS.push([w, t[0]]); }); });
  WORDS.sort(function (a, b) { return b[0].length - a[0].length; });
  var RE = new RegExp("(^|[^\\w-])(" + WORDS.map(function (w) { return w[0].replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }).join("|") + ")(?![\\w-])", "g");
  var WMAP = {};
  WORDS.forEach(function (w) { WMAP[w[0]] = w[1]; });

  function link(box) {
    if (!box) return;
    var used = {}, ps = box.querySelectorAll(".story > p, .tryit > p");
    [].forEach.call(ps, function (p) {
      [].slice.call(p.childNodes).forEach(function (node) {
        if (node.nodeType !== 3) return;          // text only: never inside `code`
        var s = node.nodeValue, out = document.createDocumentFragment(), last = 0, m, any = false;
        RE.lastIndex = 0;
        while ((m = RE.exec(s))) {
          var word = m[2], key = WMAP[word], at = m.index + m[1].length;
          if (!key || used[key] || Object.keys(used).length >= 7) continue;     // a few per step is enough
          used[key] = 1; any = true;
          out.appendChild(document.createTextNode(s.slice(last, at)));
          var sp = document.createElement("span");
          sp.className = "gl"; sp.textContent = word; sp.dataset.term = key;
          out.appendChild(sp);
          last = at + word.length;
        }
        if (!any) return;
        out.appendChild(document.createTextNode(s.slice(last)));
        p.replaceChild(out, node);
      });
    });
  }
  var HAS_DOM = typeof document !== "undefined";     // (headless test runs load this file without a page)
  if (HAS_DOM) document.addEventListener("mouseover", function (e) {
    var sp = e.target.closest && e.target.closest(".gl");
    if (sp) showTip(sp, BY[sp.dataset.term]); else if (tip && tip.classList.contains("on") && !e.target.closest(".gl-tip")) hideTip();
  });
  if (HAS_DOM) document.addEventListener("click", function (e) {
    var sp = e.target.closest && e.target.closest(".gl");
    if (sp) { hideTip(); open(sp.dataset.term); }
  });

  // ---------------- the Glossary panel
  var modal, list, search;
  function build() {
    modal = document.createElement("div"); modal.className = "gl-modal"; modal.hidden = true;
    var panel = document.createElement("div"); panel.className = "gl-panel panel"; panel.setAttribute("role", "dialog"); panel.setAttribute("aria-label", "Glossary");
    var head = document.createElement("div"); head.className = "pane-head gl-head";
    var tt = document.createElement("b"); tt.className = "pane-title"; tt.textContent = "Glossary"; head.appendChild(tt);
    var hint = document.createElement("span"); hint.className = "pane-hint"; hint.textContent = T.length + " key terms in plain words"; head.appendChild(hint);
    var sp = document.createElement("span"); sp.className = "spacer"; head.appendChild(sp);
    var x = document.createElement("button"); x.className = "btn ghost icon"; x.textContent = "✕"; x.title = "Close (Esc)"; x.addEventListener("click", close); head.appendChild(x);
    panel.appendChild(head);
    search = document.createElement("input"); search.className = "gl-search"; search.placeholder = "Search: pod, Service, probe …"; search.type = "search";
    search.addEventListener("input", render); panel.appendChild(search);
    list = document.createElement("div"); list.className = "gl-list"; panel.appendChild(list);
    modal.appendChild(panel);
    modal.addEventListener("click", function (e) { if (e.target === modal) close(); });
    document.body.appendChild(modal);
  }
  function render() {
    var q = (search.value || "").toLowerCase().trim(), cat = null;
    list.innerHTML = "";
    T.forEach(function (t) {
      if (q && (t[0] + " " + t[2] + " " + t[4].join(" ")).toLowerCase().indexOf(q) < 0) return;
      if (t[1] !== cat) { cat = t[1]; var c = document.createElement("div"); c.className = "gl-cat"; c.textContent = cat; list.appendChild(c); }
      var row = document.createElement("div"); row.className = "gl-row"; row.id = "gl-" + t[0].replace(/\W+/g, "-");
      var b = document.createElement("b"); b.textContent = t[0]; row.appendChild(b);
      var d = rich(document.createElement("div"), t[2]); d.className = "gl-def"; row.appendChild(d);
      var L = lessonOf(t[3]);
      if (L) {
        var a = document.createElement("a"); a.href = "#" + L.id; a.className = "gl-learn"; a.textContent = "Lesson " + L.num + ": " + L.name + " →";
        a.addEventListener("click", function (e) { e.preventDefault(); close(); KL.app.go(L.id, 0, true); });
        row.appendChild(a);
      }
      list.appendChild(row);
    });
    if (!list.firstChild) { var n = document.createElement("div"); n.className = "gl-none"; n.textContent = "No term matches “" + search.value + "”."; list.appendChild(n); }
  }
  function open(term) {
    if (!modal) build();
    search.value = "";
    render();
    modal.hidden = false;
    if (term) {
      var row = document.getElementById("gl-" + term.replace(/\W+/g, "-"));
      if (row) { row.scrollIntoView({ block: "center" }); row.classList.add("hit"); setTimeout(function () { row.classList.remove("hit"); }, 1600); }
    } else { list.scrollTop = 0; search.focus(); }
  }
  function close() { if (modal) modal.hidden = true; }
  if (HAS_DOM) document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && modal && !modal.hidden) { close(); return; }
    if (e.metaKey || e.ctrlKey || e.altKey || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
    if (e.key === "g" || e.key === "G") { e.preventDefault(); if (modal && !modal.hidden) close(); else open(); }
  });

  KL.glossary = { link: link, open: open, close: close, terms: T };
})();
