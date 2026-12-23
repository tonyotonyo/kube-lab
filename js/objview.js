/* Kube Lab · objview.js
 * Page 2 of the diagram: the objects themselves (namespace default) and how they point at each other.
 *   HPA → Deployment → ReplicaSet → Pods ← EndpointSlice ← Service ← Ingress
 *   ConfigMaps / Secrets → the Deployment (or bare pod) that uses them · Nodes with their pods.
 * Drawn from the same simulated cluster as page 1, after every wave: new objects pop in, deleted ones fade out,
 * changed ones flash yellow (like the YAML panel). While a wave travels, the top line says who is talking to whom.
 */
(function () {
  "use strict";
  var NS = "http://www.w3.org/2000/svg";
  function el(tag, attrs, parent, text) {
    var e = document.createElementNS(NS, tag);
    for (var k in attrs) e.setAttribute(k, attrs[k]);
    if (text != null) e.textContent = text;
    if (parent) parent.appendChild(e);
    return e;
  }

  // ---- layout (viewBox 0 0 1000 640). Top area is laid out in its own coordinates, then scaled to fit.
  var COL = {
    hpa: { x: 10, w: 104, t: "HPA · Policies" },
    dep: { x: 126, w: 134, t: "Deployments" },
    rs: { x: 272, w: 132, t: "ReplicaSets" },
    pods: { x: 418, w: 256, t: "Pods" },
    eps: { x: 690, w: 102, t: "EndpointSlices" },
    svc: { x: 804, w: 100, t: "Services" },
    ing: { x: 916, w: 76, t: "Ingress" }
  };
  var CW = 80, CH = 50, ROW = CH + 8;
  var TOP_Y = 76, TOP_MAX = 472 - TOP_Y;          // top area: y 76 … 472
  var BAND_Y = 484, BAND_H = 128;                  // bottom band: config & secrets | nodes
  var CFG = { x: 10, w: 300 }, STO = { x: 318, w: 250 }, NODES = { x: 574, w: 418 };
  var CHIP = { w: 134, h: 42 }, SCHIP = { w: 108, h: 46 };
  function nodeCardX(i) { return NODES.x + 12 + i * 135; }

  function boxH(lines) { return 12 + lines * 14.5; }
  // each kind's color (same tones as page 1) and the shape it's drawn as
  var KIND_TONE = { deploy: "ctrl", rs: "ctrl", svc: "net", eps: "net", ing: "net", hpa: "sched", cm: "watch", secret: "etcd", pvc: "kubectl", pv: "kubectl", node: "kubelet", netpol: "bad" };
  var TEXT_X = { pvc: 9, eps: 3 };
  var KIND_INFO = {
    deploy: "What you want running: a pod template + a replica count. The Deployment controller makes one ReplicaSet per template version and moves pods between them.",
    rs: "Keeps N identical pods alive. One per pod-template version; old ones stay at 0 replicas so a rollback is instant.",
    svc: "A stable name and virtual IP for the pods its selector matches. kube-proxy sends traffic to the ready ones.",
    eps: "The pod IPs behind a Service, kept up to date by the EndpointSlice controller. Dots: green = ready, amber = not ready, red = terminating.",
    ing: "HTTP routing rules from outside to Services. Nothing happens until an Ingress controller applies them.",
    hpa: "Scales a Deployment to keep average CPU near the target. The bar is CPU use; the mark is the target.",
    cm: "Plain settings. Pods read them as env vars (once, at start) or as files (kept in sync).",
    secret: "Values stored base64-encoded: an encoding, not encryption. Pods read them as env vars or files.",
    pvc: "A request for storage (size + access mode). Bound to one PV.",
    pv: "The real storage: here a directory on one node’s disk, so pods using it must run there.",
    node: "A machine that runs pods. Its kubelet sends heartbeats; without them it turns NotReady.",
    netpol: "An allow-list firewall for the pods it selects. The red walls mark which side it guards (in = solid, out = dashed)."
  };
  function rrect(x, y, w, h, r) {
    return "M" + (x + r) + " " + y + "H" + (x + w - r) + "Q" + (x + w) + " " + y + " " + (x + w) + " " + (y + r) + "V" + (y + h - r) + "Q" + (x + w) + " " + (y + h) + " " + (x + w - r) + " " + (y + h) +
      "H" + (x + r) + "Q" + x + " " + (y + h) + " " + x + " " + (y + h - r) + "V" + (y + r) + "Q" + x + " " + y + " " + (x + r) + " " + y + "Z";
  }
  // outline of each kind, inside (0,0)-(w,h); ghosts = extra copies drawn behind (stack / copies)
  function outline(kind, w, h) {
    var m = h / 2;
    switch (kind) {
      case "deploy": return { d: rrect(0, 0, w, h, 10), ghosts: [[8, 8], [4, 4]] };
      case "rs": return { d: rrect(0, 0, w, h, 10), ghosts: [[5, 5]] };
      case "svc": return { d: rrect(0, 0, w, h, 18), ports: true };
      case "eps": return { d: "M10 0H" + (w - 10) + "Q" + w + " 0 " + w + " 10V" + (m - 6) + "A6 6 0 0 0 " + w + " " + (m + 6) + "V" + (h - 10) + "Q" + w + " " + h + " " + (w - 10) + " " + h +
        "H10Q0 " + h + " 0 " + (h - 10) + "V" + (m + 6) + "A6 6 0 0 0 0 " + (m - 6) + "V10Q0 0 10 0Z" };
      case "ing": return { d: "M8 0H" + (w - 13) + "L" + w + " " + m + "L" + (w - 13) + " " + h + "H8Q0 " + h + " 0 " + (h - 8) + "V8Q0 0 8 0Z" };
      case "cm": case "secret": return { d: "M8 0H" + (w - 13) + "L" + w + " 13V" + (h - 8) + "Q" + w + " " + h + " " + (w - 8) + " " + h + "H8Q0 " + h + " 0 " + (h - 8) + "V8Q0 0 8 0Z", fold: true };
      case "pvc": return { d: "M13 0H" + (w - 8) + "Q" + w + " 0 " + w + " 8V" + (h - 8) + "Q" + w + " " + h + " " + (w - 8) + " " + h + "H13L0 " + m + "Z", hole: true };
      case "pv": return { d: "M0 6V" + (h - 6) + "A" + (w / 2) + " 6 0 0 0 " + w + " " + (h - 6) + "V6A" + (w / 2) + " 6 0 0 0 0 6Z", lid: true };
      case "netpol": return { d: "M10 0H" + (w - 10) + "Q" + w + " 0 " + w + " 10V" + (h - 12) + "Q" + w + " " + (h + 2) + " " + (w / 2) + " " + (h + 9) + "Q0 " + (h + 2) + " 0 " + (h - 12) + "V10Q0 0 10 0Z" };
      default: return { d: rrect(0, 0, w, h, 10) };
    }
  }
  // a thin progress bar at the bottom of a box: ready / wanted
  function bar(g, w, h, frac, cls) {
    el("rect", { x: 8, y: h - 6, width: w - 16, height: 3, rx: 1.5, class: "pbar-bg" }, g);
    el("rect", { x: 8, y: h - 6, width: Math.max(0, Math.min(1, frac)) * (w - 16), height: 3, rx: 1.5, class: "pbar " + (cls || "") }, g);
  }
  function drawShape(g, kind, w, h) {
    var o = outline(kind, w, h), tone = KIND_TONE[kind];
    (o.ghosts || []).forEach(function (gh) { el("path", { d: rrect(gh[0], gh[1], w, h, 10), class: "sg" }, g); });
    el("path", { d: o.d, transform: "translate(0,2)", class: "shadow" }, g);
    el("path", { d: o.d, class: "sb" }, g);
    el("path", { d: o.d, class: "sm", fill: tone ? "url(#kl-gr2-" + tone + ")" : "none" }, g);
    if (o.ports) { el("circle", { cx: 0, cy: h / 2, r: 4, class: "sport" }, g); el("circle", { cx: w, cy: h / 2, r: 4, class: "sport" }, g); }
    if (o.fold) el("path", { d: "M" + (w - 13) + " 0V13H" + w, class: "sfold" }, g);
    if (o.hole) el("circle", { cx: 7, cy: h / 2, r: 2.4, class: "sport" }, g);
    if (o.lid) el("ellipse", { cx: w / 2, cy: 6, rx: w / 2, ry: 6, class: "slid" }, g);
    if (kind === "secret") KL.icon(g, "secret", w - 21, h / 2 - 6, 14, "kico");
    if (kind === "node") {
      el("circle", { cx: w - 22, cy: 10, r: 3, class: "led led-pwr" }, g);
      el("circle", { cx: w - 12, cy: 10, r: 3, class: "led led-act" }, g);
    }
  }
  var KIND_ICON = { deploy: "deploy", rs: "rs", svc: "svc", eps: "eps", ing: "ingress", hpa: "hpa", cm: "cm2", secret: "secret", pvc: "pvc", pv: "disk", node: "server", netpol: "netpol" };
  function fit(s, w, fs, mono) {
    s = String(s == null ? "" : s);
    var max = Math.max(3, Math.floor((w - 10) / (fs * (mono ? 0.61 : 0.55))));
    return s.length > max ? s.slice(0, max - 1) + "…" : s;
  }
  function shortName(n) {
    var parts = n.split("-");
    return parts.length >= 3 ? parts.slice(0, -2).join("-") + "-" + parts[parts.length - 1] : n;
  }
  function stClass(s) {
    if (s === "Running") return "st-running";
    if (s === "ContainerCreating") return "st-creating";
    if (s === "Terminating") return "st-terminating";
    if (/CrashLoop|Error|OOM|ImagePull|ErrImage/.test(s)) return "st-crash";
    return "st-pending";
  }
  function stText(s, p) {
    var r = ((p.status.containerStatuses || [])[0] || {}).restartCount;
    if (s === "ContainerCreating") return "Creating";
    if (s === "CrashLoopBackOff") return "CrashLoop ↻" + r;
    if (s === "ImagePullBackOff") return "PullBackOff";
    if (s === "Error") return "Error ↻" + (r || 0);
    if (s === "CreateContainerConfigError") return "ConfigError";
    if (s === "Running" && r) return "Running ↻" + r;
    return s;
  }
  function keyOf(o) { return o.kind + "/" + (o.metadata.namespace || "") + "/" + o.metadata.name; }
  function compName(id) {
    var N = { kubectl: "you", api: "API server", etcd: "etcd", sched: "scheduler", cm: "controller manager", dns: "CoreDNS", ingress: "ingress-nginx", ms: "metrics-server", lpp: "local-path-provisioner" };
    if (N[id]) return N[id];
    if (/^kubelet:/.test(id)) return "kubelet@" + id.slice(8).replace("kind-", "");
    if (/^proxy:/.test(id)) return "kube-proxy@" + id.slice(6).replace("kind-", "");
    if (/^pod:/.test(id)) return id.slice(4);
    return id;
  }
  // smooth S-curve between two points (left → right or right → left)
  function curve(x1, y1, x2, y2) {
    var mx = (x1 + x2) / 2;
    return "M" + x1.toFixed(1) + " " + y1.toFixed(1) + " C" + mx.toFixed(1) + " " + y1.toFixed(1) + " " + mx.toFixed(1) + " " + y2.toFixed(1) + " " + x2.toFixed(1) + " " + y2.toFixed(1);
  }
  function vcurve(x1, y1, x2, y2) {
    var my = (y1 + y2) / 2;
    return "M" + x1.toFixed(1) + " " + y1.toFixed(1) + " C" + x1.toFixed(1) + " " + my.toFixed(1) + " " + x2.toFixed(1) + " " + my.toFixed(1) + " " + x2.toFixed(1) + " " + y2.toFixed(1);
  }
  // Stack boxes in one column: each wants a y; push down so none overlap. Infinity = "after the others".
  function pack(items, gap) {
    var y = 0;
    items.slice().sort(function (a, b) { return a.want - b.want; }).forEach(function (it) {
      it.y = Math.max(isFinite(it.want) ? it.want : y, y);
      y = it.y + it.h + gap;
    });
    return y;
  }

  function ObjView(svg, onPick) {
    this.svg = svg; this.onPick = onPick;
    this.items = {}; this.links = {}; this.selected = null;
    this.visible = false; this.lastSim = null;
    this.build();
  }

  ObjView.prototype.build = function () {
    var svg = this.svg;
    svg.setAttribute("viewBox", "0 0 1000 640");
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    var defs = KL.svgDots(svg, "kl-dots-2");
    ["kubectl", "watch", "etcd", "sched", "ctrl", "net", "kubelet", "bad"].forEach(function (t) {
      var lg = el("linearGradient", { id: "kl-gr2-" + t, x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
      el("stop", { offset: 0, style: "stop-color: var(--" + t + "); stop-opacity: .24" }, lg);
      el("stop", { offset: 1, style: "stop-color: var(--" + t + "); stop-opacity: .06" }, lg);
    });
    this.gAct = el("g", { class: "act" }, svg);
    this.gBand = el("g", { class: "oband" }, svg);
    this.gCross = el("g", { class: "olinks" }, svg);       // ConfigMap/Secret → user: under every box
    this.gTop = el("g", { class: "otop" }, svg);
    this.gHead = el("g", { class: "ohead" }, this.gTop);
    this.gTopLinks = el("g", { class: "olinks" }, this.gTop);
    this.gTopBoxes = el("g", {}, this.gTop);
    this.gBandBoxes = el("g", {}, svg);
    this.gEmpty = el("g", { class: "oempty" }, svg);
    this.gLegend = el("g", { class: "olegend" }, svg);

    var self = this;
    Object.keys(COL).forEach(function (k) {
      var c = COL[k];
      el("text", { x: c.x + c.w / 2, y: -10, class: "ocol-title" }, self.gHead, c.t);
    });
    // bottom band frames
    [[CFG, "ConfigMaps & Secrets"], [STO, "Storage"], [NODES, "Nodes (workers)"]].forEach(function (b) {
      el("rect", { x: b[0].x, y: BAND_Y, width: b[0].w, height: BAND_H, rx: 12, class: "oband-frame" }, self.gBand);
      el("text", { x: b[0].x + 12, y: BAND_Y + 17, class: "oband-label" }, self.gBand, b[1]);
    });
    this.cfgMore = el("text", { x: CFG.x + CFG.w - 12, y: BAND_Y + 17, class: "oband-more" }, this.gBand, "");
    this.cfgNone = el("text", { x: CFG.x + CFG.w / 2, y: BAND_Y + 72, class: "onone" }, this.gBand, "none yet · create configmap / secret");
    this.stoMore = el("text", { x: STO.x + STO.w - 12, y: BAND_Y + 17, class: "oband-more" }, this.gBand, "");
    this.stoNone = el("text", { x: STO.x + STO.w / 2, y: BAND_Y + 72, class: "onone" }, this.gBand, "no PVCs yet");

    // activity: what the current wave is doing (top right)
    this.actLines = [0, 1].map(function (i) { return el("text", { x: 990, y: 20 + i * 16, class: "act-line" }, self.gAct, ""); });

    // empty hint
    this.emptyT = [
      el("text", { x: 546, y: 230, class: "oempty-t" }, this.gEmpty, "No workloads in namespace default yet"),
      el("text", { x: 546, y: 254, class: "oempty-s" }, this.gEmpty, "kubectl create deployment web --image=nginx --replicas=3")
    ];

    // legend (bottom row)
    var lx = 12, ly = 630, g = this.gLegend;
    [["st-running", "Running"], ["st-creating", "Starting"], ["st-pending", "Pending"], ["st-crash", "Failing"], ["st-terminating", "Terminating"]].forEach(function (s) {
      var it = el("g", { class: "pod " + s[0], transform: "translate(" + lx + "," + (ly - 9) + ")" }, g);
      el("path", { d: "M3 0H11L14 5.5L11 11H3L0 5.5Z", class: "pb" }, it);
      el("text", { x: lx + 19, y: ly, class: "olg-t" }, g, s[1]);
      lx += 26 + s[1].length * 6.1;
    });
    [["lk own", "owns"], ["lk ep-ready", "endpoint ready"], ["lk ep-notready", "not ready"], ["lk wall in", "policy"], ["", "uses:"], ["lk uses-cm", "ConfigMap"], ["lk uses-secret", "Secret"], ["lk uses-pvc", "PVC"]].forEach(function (s) {
      if (!s[0]) { el("text", { x: lx, y: ly, class: "olg-t" }, g, s[1]); lx += 34; return; }
      el("path", { d: "M" + lx + " " + (ly - 4) + " h20", class: s[0] }, g);
      el("text", { x: lx + 25, y: ly, class: "olg-t" }, g, s[1]);
      lx += 32 + s[1].length * 6.1;
    });
  };

  ObjView.prototype.show = function (on) {
    this.visible = !!on;
    if (on) this.quiet = true;     // first draw after switching pages: no pop-in for everything
  };

  ObjView.prototype.clear = function () {
    var self = this;
    Object.keys(this.items).forEach(function (k) { self.items[k].g.remove(); });
    Object.keys(this.links).forEach(function (k) { self.links[k].remove(); });
    this.items = {}; this.links = {};
  };

  // ---- one box / chip. Kept by key (uid) so it can move, flash and fade instead of being redrawn.
  ObjView.prototype.box = function (o) {
    var it = this.items[o.key], self = this;
    o.seen[o.key] = 1;
    if (!it) {
      var g = el("g", { class: o.cls }, o.layer);
      g.style.transform = "translate(" + o.x + "px," + o.y + "px)";
      var inner = el("g", { class: "ob-in" }, g);
      var km = /\bk-(\w+)/.exec(o.cls), kind = km && km[1], ico = kind && KIND_ICON[kind];
      var shp = el("g", { class: "shp" }, inner);
      if (o.pod) { el("path", { d: KL.podPath(o.w, o.h), transform: "translate(0,2)", class: "pshadow" }, shp); el("path", { d: KL.podPath(o.w, o.h), class: "pb" }, shp); }
      else if (kind) drawShape(shp, kind, o.w, o.h);
      else el("rect", { x: 0, y: 0, width: o.w, height: o.h, class: "sm" }, shp);
      var dx = TEXT_X[kind] || 0;
      if (ico && kind !== "secret") KL.icon(inner, ico, 7 + dx, kind === "pv" ? 13.5 : 4.5, 13, "kico");
      var ex = el("g", { class: "ex" }, inner);
      var tx = el("g", {}, inner);
      it = this.items[o.key] = { g: g, inner: inner, shp: shp, ex: ex, tx: tx, sig: o.sig, pick: o.pick, ico: !!ico && kind !== "secret", kind: kind, dx: dx, w: o.w, h: o.h };
      if (o.pick) g.addEventListener("click", function () { if (self.onPick) self.onPick(it.pick); });
      g.addEventListener("mouseenter", function () { if (it.tip) KL.sceneTip(self.svg.parentNode, it.shp, it.tip[0], it.tip[1]); });
      g.addEventListener("mouseleave", function () { KL.sceneTip(self.svg.parentNode, null); });
      if (o.anim) { g.classList.add("enter"); setTimeout(function () { g.classList.remove("enter"); }, 600); }
    } else if (o.anim && it.sig !== o.sig) {
      it.inner.classList.remove("flash"); void it.inner.getBBox; it.inner.classList.add("flash");
      clearTimeout(it.ft); it.ft = setTimeout(function () { it.inner.classList.remove("flash"); }, 1300);
    }
    it.sig = o.sig; it.pick = o.pick;
    var keep = /\b(enter)\b/.test(it.g.getAttribute("class")) ? " enter" : "";
    it.g.setAttribute("class", o.cls + keep + (o.pick && o.pick === this.selected ? " sel" : ""));
    if (it.g.parentNode !== o.layer) o.layer.appendChild(it.g);
    it.g.style.transform = "translate(" + o.x + "px," + o.y + "px)";
    if (!o.pod && it.kind && (it.w !== o.w || it.h !== o.h)) {     // size changed: redraw the outline
      while (it.shp.firstChild) it.shp.removeChild(it.shp.firstChild);
      drawShape(it.shp, it.kind, o.w, o.h); it.w = o.w; it.h = o.h;
    }
    it.tip = o.tip || null;
    while (it.ex.firstChild) it.ex.removeChild(it.ex.firstChild);
    if (o.ex) o.ex(it.ex, o.w, o.h);
    while (it.tx.firstChild) it.tx.removeChild(it.tx.firstChild);
    o.lines.forEach(function (ln) {
      var indent = (it.ico && ln.c === "ok-kind" ? 23 : 8) + (ln.mid ? 0 : it.dx);
      var t = el("text", { x: ln.mid ? o.w / 2 : indent, y: ln.y, class: ln.c + (ln.mid ? " mid" : "") }, it.tx, fit(ln.t, o.w - indent + 8, ln.fs || 11, /name|det2|node/.test(ln.c)));
      if (ln.fs) t.style.fontSize = ln.fs.toFixed(1) + "px";    // the size the text was fitted for (long pod names shrink)
    });
    return it;
  };

  ObjView.prototype.link = function (key, d, cls, seen, anim) {
    seen[key] = 1;
    var p = this.links[key];
    if (!p) {
      p = this.links[key] = el("path", { d: d, class: cls + (anim ? " lk-enter" : "") }, null);
      if (anim) setTimeout(function () { p.classList.remove("lk-enter"); }, 700);
    }
    p.setAttribute("d", d);
    p.setAttribute("class", cls + (p.classList.contains("lk-enter") ? " lk-enter" : ""));
    return p;
  };

  // ---- the picture
  ObjView.prototype.render = function (sim) {
    if (!this.visible) return;
    var self = this, ns = "default", owner = KL.simutil.owner;
    if (sim !== this.lastSim) { this.clear(); this.lastSim = sim; this.quiet = true; }
    var anim = !this.quiet;
    this.quiet = false;
    this.actLines.forEach(function (t) { t.classList.add("past"); });

    var deps = sim.list("Deployment", ns), rss = sim.list("ReplicaSet", ns), pods = sim.list("Pod", ns);
    var svcs = sim.list("Service", ns), slices = sim.list("EndpointSlice", ns), ings = sim.list("Ingress", ns);
    var hpas = sim.list("HorizontalPodAutoscaler", ns);
    var cms = sim.list("ConfigMap", ns).filter(function (c) { return c.metadata.name !== "kube-root-ca.crt"; }), secs = sim.list("Secret", ns);
    function ownedBy(list, o) { return list.filter(function (x) { var r = owner(x); return r && r.uid === o.metadata.uid; }); }

    // groups: one per Deployment (its ReplicaSets newest first, each with its pods), then lone ReplicaSets, then bare pods
    var used = {}, groups = [];
    deps.forEach(function (d) {
      var mine = ownedBy(rss, d).sort(function (a, b) { return KL.simutil.rev(b) - KL.simutil.rev(a); });
      mine.forEach(function (r) { used[r.metadata.uid] = 1; });
      groups.push({ dep: d, blocks: mine.map(function (r) { var ps = ownedBy(pods, r); ps.forEach(function (p) { used[p.metadata.uid] = 1; }); return { rs: r, pods: ps }; }) });
    });
    rss.forEach(function (r) {
      if (used[r.metadata.uid]) return;
      var ps = ownedBy(pods, r); ps.forEach(function (p) { used[p.metadata.uid] = 1; });
      groups.push({ dep: null, blocks: [{ rs: r, pods: ps }] });
    });
    var bare = pods.filter(function (p) { return !used[p.metadata.uid]; });
    if (bare.length) groups.push({ dep: null, bare: true, blocks: [{ rs: null, pods: bare }] });

    var seen = {}, lseen = {}, pos = {}, y = 0;
    var DEP_H = boxH(4), RS_H = boxH(3);
    groups.forEach(function (g) {
      var gy = y, by = y;
      g.blocks.forEach(function (b, i) {
        var rows = Math.max(1, Math.ceil(b.pods.length / 3));
        var hh = Math.max(b.rs ? RS_H : 0, rows * ROW - 8);
        b.y = by; b.h = hh;
        by += hh + (i < g.blocks.length - 1 ? 8 : 0);
      });
      g.y = gy; g.h = Math.max(g.dep ? DEP_H : 0, by - gy);
      y = gy + g.h + 18;
    });
    var groupsEnd = y;

    // pods + ReplicaSets + Deployments
    groups.forEach(function (g) {
      if (g.dep) {
        var d = g.dep, st = d.status || {}, img = ((d.spec.template.spec.containers || [])[0] || {}).image || "";
        var p = pos[d.metadata.uid] = { x: COL.dep.x, y: g.y, w: COL.dep.w, h: DEP_H };
        self.box({ key: d.metadata.uid, layer: self.gTopBoxes, x: p.x, y: p.y, w: p.w, h: p.h, cls: "ob obox k-deploy", pick: keyOf(d), seen: seen, anim: anim,
          tip: ["Deployment " + d.metadata.name, KIND_INFO.deploy + " Now: want " + d.spec.replicas + ", ready " + (st.readyReplicas || 0) + ", image " + img + "."],
          ex: function (gg, w, h) { bar(gg, w, h, (st.readyReplicas || 0) / Math.max(1, d.spec.replicas), (st.readyReplicas || 0) < d.spec.replicas ? "warn" : ""); },
          sig: [d.spec.replicas, st.readyReplicas, st.updatedReplicas, img, KL.simutil.rev(d)].join("|"),
          lines: [{ t: "Deployment", c: "ok-kind", y: 15, fs: 10 }, { t: d.metadata.name, c: "ok-name", y: 30, fs: 12.5 },
            { t: "want " + d.spec.replicas + " · ready " + (st.readyReplicas || 0) + "/" + d.spec.replicas, c: "ok-det" + ((st.readyReplicas || 0) < d.spec.replicas ? " warn" : ""), y: 45 },
            { t: img + " · rev " + KL.simutil.rev(d), c: "ok-det2", y: 59, fs: 10 }] });
      } else if (g.bare) {
        self.box({ key: "bare-note", layer: self.gTopBoxes, x: COL.dep.x, y: g.y, w: COL.dep.w + COL.rs.w + 12, h: 34, cls: "ob obox onote", seen: seen, anim: anim, sig: "",
          lines: [{ t: "Bare pods (no owner)", c: "ok-name", y: 15, fs: 11.5 }, { t: "deleted = gone, nothing recreates them", c: "ok-det2", y: 28, fs: 10 }] });
      }
      g.blocks.forEach(function (b) {
        if (b.rs) {
          var r = b.rs, rst = r.status || {}, old = r.spec.replicas === 0 && b.pods.length === 0;
          var rp = pos[r.metadata.uid] = { x: COL.rs.x, y: b.y, w: COL.rs.w, h: RS_H };
          self.box({ key: r.metadata.uid, layer: self.gTopBoxes, x: rp.x, y: rp.y, w: rp.w, h: rp.h, cls: "ob obox k-rs" + (old ? " old" : ""), pick: keyOf(r), seen: seen, anim: anim,
            tip: ["ReplicaSet " + r.metadata.name, KIND_INFO.rs + (old ? " This one is an old version, kept at 0." : " Now: want " + r.spec.replicas + ", ready " + (rst.readyReplicas || 0) + ".")],
            ex: old ? null : function (gg, w, h) { bar(gg, w, h, (rst.readyReplicas || 0) / Math.max(1, r.spec.replicas), (rst.readyReplicas || 0) < r.spec.replicas ? "warn" : ""); },
            sig: [r.spec.replicas, rst.readyReplicas].join("|"),
            lines: [{ t: "ReplicaSet" + (KL.simutil.rev(r) ? " · rev " + KL.simutil.rev(r) : ""), c: "ok-kind", y: 15, fs: 10 }, { t: r.metadata.name, c: "ok-name", y: 30, fs: 11.5 },
              { t: old ? "0 pods · kept for rollback" : "want " + r.spec.replicas + " · ready " + (rst.readyReplicas || 0), c: "ok-det" + (!old && (rst.readyReplicas || 0) < r.spec.replicas ? " warn" : ""), y: 45 }] });
          if (g.dep) {
            var dp = pos[g.dep.metadata.uid];
            self.link("own:" + r.metadata.uid, curve(dp.x + dp.w, dp.y + Math.min(dp.h, 40) / 2 + 6, rp.x, rp.y + rp.h / 2), "lk own" + (old ? " old" : ""), lseen, anim);
          }
        }
        b.pods.forEach(function (p, i) {
          var x = COL.pods.x + (i % 3) * (CW + 8), yy = b.y + Math.floor(i / 3) * ROW;
          pos[p.metadata.uid] = { x: x, y: yy, w: CW, h: CH };
          var status = KL.podStatus(p), notReady = status === "Running" && !KL.podReady(p);
          var node = p.spec.nodeName ? p.spec.nodeName.replace("kind-", "") : "no node yet";
          self.box({ key: p.metadata.uid, layer: self.gTopBoxes, x: x, y: yy, w: CW, h: CH, pod: true,
            tip: [p.metadata.name, (notReady ? "Running but not ready" : status) + (p.spec.nodeName ? " on " + p.spec.nodeName : " · not scheduled yet") + (p.status.podIP ? " · IP " + p.status.podIP : "") + ". Click to see its YAML."],
            cls: "pod ob " + (notReady ? "st-creating" : stClass(status)), pick: keyOf(p), seen: seen, anim: anim, sig: "",
            lines: [{ t: shortName(p.metadata.name), c: "pod-name", y: 16, mid: true, shrink: true, fs: Math.max(7, Math.min(12, (CW - 8) / (shortName(p.metadata.name).length * 0.61))) }, { t: notReady ? "Not ready" : stText(status, p), c: "pod-st", y: 31, mid: true },
              { t: node, c: "pod-node", y: 44, mid: true, fs: 9.5 }] });
        });
        if (b.rs && b.pods.length) {
          var rp2 = pos[b.rs.metadata.uid], xm = COL.pods.x - 7, rows = Math.ceil(b.pods.length / 3);
          var y0 = b.y + CH / 2, y1 = b.y + (rows - 1) * ROW + CH / 2, d2 = "M" + (rp2.x + rp2.w) + " " + (rp2.y + rp2.h / 2) + " H" + xm + " M" + xm + " " + Math.min(y0, rp2.y + rp2.h / 2) + " V" + Math.max(y1, rp2.y + rp2.h / 2);
          for (var k = 0; k < rows; k++) d2 += " M" + xm + " " + (b.y + k * ROW + CH / 2) + " H" + COL.pods.x;
          self.link("comb:" + b.rs.metadata.uid, d2, "lk own", lseen, anim);
        }
      });
    });

    // Services: next to the pods they select (or the Deployment whose template they'd select)
    function groupFor(sel) {
      if (!sel || !Object.keys(sel).length) return null;
      for (var i = 0; i < groups.length; i++) {
        var g = groups[i];
        if (g.blocks.some(function (b) { return b.pods.some(function (p) { return KL.simutil.matches(sel, p.metadata.labels); }); })) return g;
        if (g.dep && KL.simutil.matches(sel, (g.dep.spec.template.metadata || {}).labels)) return g;
      }
      return null;
    }
    var SVC_H = boxH(4), svcItems = svcs.map(function (s) {
      var g = groupFor(s.spec.selector);
      return { o: s, h: SVC_H, want: g ? g.y : Infinity };
    });
    var svcEnd = pack(svcItems, 10);
    var svcPos = {};
    svcItems.forEach(function (it) {
      var s = it.o, port = (s.spec.ports || [])[0] || {}, sys = s.metadata.name === "kubernetes";
      var p = svcPos[s.metadata.name] = pos[s.metadata.uid] = { x: COL.svc.x, y: it.y, w: COL.svc.w, h: it.h };
      self.box({ key: s.metadata.uid, layer: self.gTopBoxes, x: p.x, y: p.y, w: p.w, h: p.h, cls: "ob obox k-svc" + (sys ? " old" : ""), pick: keyOf(s), seen: seen, anim: anim,
        tip: ["Service " + s.metadata.name, sys ? "Created by Kubernetes: the API server itself, at 10.96.0.1." : KIND_INFO.svc + " ClusterIP " + s.spec.clusterIP + ", selector " + (KL.selText({ matchLabels: s.spec.selector }) || "none") + "."],
        sig: [s.spec.type, port.port, port.targetPort].join("|"),
        lines: [{ t: "Service", c: "ok-kind", y: 15, fs: 10 }, { t: s.metadata.name, c: "ok-name", y: 30, fs: 12.5 },
          { t: sys ? "the API server" : (s.spec.type || "ClusterIP") + " :" + (port.port || ""), c: "ok-det", y: 45, fs: 10.5 },
          { t: s.spec.clusterIP || "", c: "ok-det2", y: 59, fs: 10 }] });
      var slice = ownedBy(slices, s)[0];
      if (!slice) return;
      var eps = slice.endpoints || [], ready = eps.filter(function (e) { return e.conditions.ready; }).length;
      var ep = pos[slice.metadata.uid] = { x: COL.eps.x, y: it.y, w: COL.eps.w, h: it.h };
      self.box({ key: slice.metadata.uid, layer: self.gTopBoxes, x: ep.x, y: ep.y, w: ep.w, h: ep.h, cls: "ob obox k-eps", pick: keyOf(slice), seen: seen, anim: anim,
        tip: ["EndpointSlice " + slice.metadata.name, KIND_INFO.eps + " Now: " + ready + " of " + eps.length + " ready."],
        ex: function (gg, w) {
          eps.slice(0, 8).forEach(function (e, i) {
            el("circle", { cx: 15 + i * 10, cy: ep.h - 11, r: 3.4, class: "epdot " + (e.conditions.terminating ? "term" : e.conditions.ready ? "ready" : "notready") }, gg);
          });
        },
        sig: KL.simutil.canon(eps.map(function (e) { return [e.addresses[0], e.conditions.ready]; })),
        lines: [{ t: "EndpointSlice", c: "ok-kind", y: 15, fs: 10 }, { t: slice.metadata.name, c: "ok-name", y: 30, fs: 11 },
          { t: ready + " of " + eps.length + " ready", c: "ok-det" + (ready < eps.length || !eps.length ? " warn" : ""), y: 45 }] });
      self.link("svc-eps:" + slice.metadata.uid, "M" + p.x + " " + (p.y + p.h / 2) + " H" + (ep.x + ep.w), "lk own", lseen, anim);
      eps.forEach(function (e) {
        var pp = e.targetRef && pos[e.targetRef.uid];
        if (!pp) return;
        var cls = e.conditions.terminating ? "lk ep-term" : e.conditions.ready ? "lk ep-ready" : "lk ep-notready";
        self.link("ep:" + slice.metadata.uid + ":" + e.targetRef.uid, curve(ep.x, ep.y + ep.h / 2, pp.x + pp.w, pp.y + pp.h / 2), cls, lseen, anim);
      });
    });

    // Ingress: level with the Services it routes to
    var ING_H = boxH(4), ingItems = ings.map(function (i) {
      var ys = [];
      (i.spec.rules || []).forEach(function (r) { ((r.http || {}).paths || []).forEach(function (p) { var sp = svcPos[p.backend.service.name]; if (sp) ys.push(sp.y); }); });
      return { o: i, h: ING_H, want: ys.length ? Math.min.apply(null, ys) : Infinity };
    });
    var ingEnd = pack(ingItems, 10);
    ingItems.forEach(function (it) {
      var i = it.o, paths = [], lb = ((i.status.loadBalancer || {}).ingress || [])[0];
      var p = pos[i.metadata.uid] = { x: COL.ing.x, y: it.y, w: COL.ing.w, h: it.h };
      (i.spec.rules || []).forEach(function (r) { ((r.http || {}).paths || []).forEach(function (pp) { paths.push({ path: pp.path || "/", svc: pp.backend.service.name }); }); });
      var lines = [{ t: "Ingress", c: "ok-kind", y: 15, fs: 10 }, { t: i.metadata.name, c: "ok-name", y: 30, fs: 12 }];
      paths.slice(0, 2).forEach(function (pp, k) { lines.push({ t: pp.path + "→" + pp.svc, c: "ok-det2", y: 44 + k * 13, fs: 10 }); });
      if (!paths.length) lines.push({ t: lb ? "addr ok" : "no address", c: "ok-det2", y: 44, fs: 10 });
      self.box({ key: i.metadata.uid, layer: self.gTopBoxes, x: p.x, y: p.y, w: p.w, h: p.h, cls: "ob obox k-ing", pick: keyOf(i), seen: seen, anim: anim,
        tip: ["Ingress " + i.metadata.name, KIND_INFO.ing + (paths.length ? " Rules: " + paths.map(function (q) { return q.path + " → " + q.svc; }).join(", ") + "." : "") + (lb ? " Address: localhost." : " No address yet.")],
        sig: KL.simutil.canon(paths) + (lb ? 1 : 0), lines: lines });
      paths.forEach(function (pp) {
        var sp = svcPos[pp.svc];
        if (sp) self.link("ing:" + i.metadata.uid + ":" + pp.svc, curve(p.x, p.y + 30, sp.x + sp.w, sp.y + sp.h / 2), "lk route", lseen, anim);
      });
    });

    // HPAs: level with the Deployment they scale
    var HPA_H = boxH(4), hpaItems = hpas.map(function (h) {
      var d = sim.get("Deployment", ns, h.spec.scaleTargetRef.name), dp = d && pos[d.metadata.uid];
      return { o: h, h: HPA_H, want: dp ? dp.y : Infinity, dp: dp };
    });
    // NetworkPolicies share the left column, level with the pods they protect
    var nps = sim.list("NetworkPolicy", ns), NP_H = boxH(4);
    function selects(np, p) { var m = (np.spec.podSelector || {}).matchLabels || {}; return Object.keys(m).every(function (k) { return (p.metadata.labels || {})[k] === m[k]; }); }
    var npItems = nps.map(function (np) {
      var g = groups.filter(function (gr) { return gr.blocks.some(function (b) { return b.pods.some(function (p) { return selects(np, p); }); }); })[0];
      return { o: np, h: NP_H, want: g ? g.y : Infinity, np: true };
    });
    var hpaEnd = pack(hpaItems.concat(npItems), 10);
    hpaItems.forEach(function (it) {
      var h = it.o, st = h.status || {}, cur = ((st.currentMetrics || [])[0] || {}).resource, tgt = KL.hpaUtil ? KL.hpaUtil.cpuTarget(h) : "?";
      var p = pos[h.metadata.uid] = { x: COL.hpa.x, y: it.y, w: COL.hpa.w, h: it.h };
      self.box({ key: h.metadata.uid, layer: self.gTopBoxes, x: p.x, y: p.y, w: p.w, h: p.h, cls: "ob obox k-hpa", pick: keyOf(h), seen: seen, anim: anim,
        tip: ["HorizontalPodAutoscaler " + h.metadata.name, KIND_INFO.hpa + " Now: cpu " + (cur ? cur.current.averageUtilization + "%" : "unknown") + " (target " + tgt + "%), " + (st.currentReplicas || 0) + " pods."],
        ex: function (gg, w, hh) {
          var u = cur ? cur.current.averageUtilization : 0, t = +tgt || 50;
          el("rect", { x: 8, y: hh - 7, width: w - 16, height: 4, rx: 2, class: "pbar-bg" }, gg);
          el("rect", { x: 8, y: hh - 7, width: Math.min(1, u / (2 * t)) * (w - 16), height: 4, rx: 2, class: "pbar " + (u > t ? "hot" : "") }, gg);
          el("rect", { x: 8 + (w - 16) / 2 - 1, y: hh - 10, width: 2, height: 10, rx: 1, class: "pmark" }, gg);
        },
        sig: [st.currentReplicas, st.desiredReplicas, cur && cur.current.averageUtilization].join("|"),
        lines: [{ t: "HPA", c: "ok-kind", y: 15, fs: 10 }, { t: h.metadata.name, c: "ok-name", y: 30, fs: 12 },
          { t: "cpu " + (cur ? cur.current.averageUtilization + "%" : "?") + " / " + tgt + "%", c: "ok-det", y: 45, fs: 10.5 },
          { t: "min " + (h.spec.minReplicas || 1) + " · max " + h.spec.maxReplicas, c: "ok-det2", y: 59, fs: 10 }] });
      if (it.dp) self.link("hpa:" + h.metadata.uid, curve(p.x + p.w, p.y + p.h / 2, it.dp.x, it.dp.y + Math.min(it.dp.h, 40) / 2 + 6), "lk scale", lseen, anim);
    });

    function peerText(peers) {
      if (!peers || !peers.length) return "any";
      return peers.map(function (pe) {
        if (pe.ipBlock) return pe.ipBlock.cidr;
        var t = [];
        if (pe.namespaceSelector) t.push("ns " + (KL.selText(pe.namespaceSelector).replace("kubernetes.io/metadata.name=", "") || "any"));
        if (pe.podSelector) t.push(KL.selText(pe.podSelector) || "any pod");
        return t.join(" ");
      }).join(", ");
    }
    function ruleText(rules) {
      if (!rules || !rules.length) return "none (deny all)";
      return rules.map(function (r) { return peerText(r.from || r.to) + (r.ports && r.ports.length ? " :" + r.ports.map(function (q) { return q.port; }).join(",") : ""); }).join("; ");
    }
    var walls = {};
    npItems.forEach(function (it) {
      var np = it.o, types = np.spec.policyTypes || ["Ingress"], sel = KL.selText(np.spec.podSelector);
      var p = pos[np.metadata.uid] = { x: COL.hpa.x, y: it.y, w: COL.hpa.w, h: it.h };
      var lines = [{ t: "NetworkPolicy", c: "ok-kind", y: 15, fs: 10 }, { t: np.metadata.name, c: "ok-name", y: 30, fs: 10.5 },
        { t: "pods: " + (sel || "all"), c: "ok-det", y: 45, fs: 10 }];
      if (types.indexOf("Ingress") >= 0) lines.push({ t: "in: " + ruleText(np.spec.ingress), c: "ok-det2", y: 59, fs: 9.5 });
      else lines.push({ t: "out: " + ruleText(np.spec.egress), c: "ok-det2", y: 59, fs: 9.5 });
      self.box({ key: np.metadata.uid, layer: self.gTopBoxes, x: p.x, y: p.y, w: p.w, h: p.h, cls: "ob obox k-netpol", pick: keyOf(np), seen: seen, anim: anim,
        tip: ["NetworkPolicy " + np.metadata.name, KIND_INFO.netpol + " Selects " + (sel || "every pod") + "; " + (types.indexOf("Ingress") >= 0 ? "in: " + ruleText(np.spec.ingress) : "") + (types.indexOf("Egress") >= 0 ? " out: " + ruleText(np.spec.egress) : "") + "."],
        sig: KL.simutil.canon(np.spec), lines: lines });
      // a wall next to the protected pods: right side = incoming traffic (Ingress), left side = outgoing (Egress)
      groups.forEach(function (g) {
        g.blocks.forEach(function (b) {
          var hit = b.pods.filter(function (pd) { return selects(np, pd); });
          if (!hit.length) return;
          types.forEach(function (ty) {
            var ys = hit.map(function (pd) { return pos[pd.metadata.uid]; }).filter(Boolean);
            var k = ty + ":" + (b.rs ? b.rs.metadata.uid : "bare:" + g.y);
            var w = walls[k] = walls[k] || { ty: ty, y0: Infinity, y1: -Infinity, xs: [] };
            ys.forEach(function (q) { w.y0 = Math.min(w.y0, q.y); w.y1 = Math.max(w.y1, q.y + q.h); w.xs.push(q.x); });
          });
        });
      });
    });
    Object.keys(walls).forEach(function (k) {
      var w = walls[k], x = w.ty === "Ingress" ? COL.pods.x + COL.pods.w + 5 : Math.min.apply(null, w.xs) - 3;
      self.link("wall:" + k, "M" + x + " " + (w.y0 - 3) + " V" + (w.y1 + 3), "lk wall " + (w.ty === "Ingress" ? "in" : "out"), lseen, anim);
    });

    // fit the top area
    var total = Math.max(groupsEnd - 18, svcEnd - 10, ingEnd - 10, hpaEnd - 10, 1);
    var s = Math.min(1, TOP_MAX / total), tx = 500 * (1 - s);
    this.gTop.setAttribute("transform", "translate(" + tx.toFixed(1) + "," + TOP_Y + ") scale(" + s.toFixed(3) + ")");
    function toRoot(x, yy) { return [tx + x * s, TOP_Y + yy * s]; }
    var empty = !groups.length && svcs.length <= 1 && !ings.length && !hpas.length;
    this.gEmpty.style.display = empty ? "" : "none";

    // bottom band: ConfigMaps / Secrets (and missing ones that something refers to) + who uses them
    var consumers = [];
    groups.forEach(function (g) {
      if (g.dep) consumers.push({ refs: KL.refsOf({ spec: g.dep.spec.template.spec }), at: pos[g.dep.metadata.uid] });
      else g.blocks.forEach(function (b) { b.pods.forEach(function (p) { consumers.push({ refs: KL.refsOf(p), at: pos[p.metadata.uid] }); }); });
    });
    var srcs = cms.concat(secs).map(function (o) { return { kind: o.kind, name: o.metadata.name, o: o }; });
    consumers.forEach(function (c) {
      c.refs.env.concat(c.refs.vols).forEach(function (r) {
        if (!r.kind) return;
        if (!srcs.some(function (x) { return x.kind === r.kind && x.name === r.name; })) srcs.push({ kind: r.kind, name: r.name, missing: true, optional: r.optional });
      });
    });
    var shown = srcs.slice(0, 4), chipPos = {};
    this.cfgMore.textContent = srcs.length > 4 ? "+" + (srcs.length - 4) + " more" : "";
    this.cfgNone.style.display = srcs.length ? "none" : "";
    shown.forEach(function (x, i) {
      var cx = CFG.x + 12 + (i % 2) * (CHIP.w + 8), cy = BAND_Y + 26 + Math.floor(i / 2) * (CHIP.h + 8);
      var k = x.kind + "/" + x.name, sec = x.kind === "Secret";
      chipPos[k] = { x: cx, y: cy };
      var o = x.o, n = o ? Object.keys(o.data || {}).length : 0;
      self.box({ key: o ? o.metadata.uid : "missing:" + k, layer: self.gBandBoxes, x: cx, y: cy, w: CHIP.w, h: CHIP.h,
        cls: "ob obox " + (sec ? "k-secret" : "k-cm") + (x.missing ? " missing" : ""), pick: o ? keyOf(o) : null, seen: seen, anim: anim,
        tip: [x.kind + " " + x.name, x.missing ? "Referenced by a pod template but it doesn't exist: pods using it can't start (CreateContainerConfigError or FailedMount)." : KIND_INFO[sec ? "secret" : "cm"] + " Keys: " + Object.keys(o.data || {}).join(", ") + "."],
        sig: o ? o.metadata.resourceVersion : "missing",
        lines: [{ t: (sec ? "Secret" + (o && o.type ? " · " + o.type.replace("kubernetes.io/", "") : "") : "ConfigMap"), c: "ok-kind", y: 13, fs: 9.5 },
          { t: x.name, c: "ok-name", y: 26, fs: 11.5 },
          { t: x.missing ? (x.optional ? "not found (optional)" : "not found!") : n + " key" + (n === 1 ? "" : "s") + (sec ? " · base64" : ""), c: "ok-det" + (x.missing && !x.optional ? " bad" : ""), y: 38, fs: 9.5 }] });
    });
    consumers.forEach(function (c, ci) {
      if (!c.at) return;
      var done = {};
      c.refs.env.concat(c.refs.vols).forEach(function (r) {
        if (!r.kind) return;
        var k = r.kind + "/" + r.name, cp = chipPos[k];
        if (!cp || done[k]) return;
        done[k] = 1;
        var a = toRoot(c.at.x + c.at.w / 2, c.at.y + c.at.h);
        self.link("use:" + ci + ":" + k + ":" + c.at.x + ":" + c.at.y, vcurve(cp.x + CHIP.w / 2, cp.y, a[0], a[1]), "lk " + (r.kind === "Secret" ? "uses-secret" : "uses-cm"), lseen, anim);
      });
    });

    // storage: PVC → PV → the node whose disk holds the data
    var pvcs = sim.list("PersistentVolumeClaim", ns), sc = sim.list("StorageClass").filter(function (c) { return (c.metadata.annotations || {})["storageclass.kubernetes.io/is-default-class"] === "true"; })[0];
    this.stoNone.textContent = "no PVCs yet" + (sc ? " · default class: " + sc.metadata.name : "");
    this.stoNone.style.display = pvcs.length ? "none" : "";
    this.stoMore.textContent = pvcs.length > 2 ? "+" + (pvcs.length - 2) + " more" : "";
    var pvcPos = {};
    pvcs.slice(0, 2).forEach(function (c, i) {
      var cx = STO.x + 10, cy = BAND_Y + 26 + i * (SCHIP.h + 8), st = c.metadata.deletionTimestamp ? "Terminating" : c.status.phase;
      var size = (((c.spec.resources || {}).requests) || {}).storage || "";
      pvcPos[c.metadata.name] = { x: cx, y: cy };
      self.box({ key: c.metadata.uid, layer: self.gBandBoxes, x: cx, y: cy, w: SCHIP.w, h: SCHIP.h, cls: "ob obox k-pvc" + (st !== "Bound" ? " pending" : ""), pick: keyOf(c), seen: seen, anim: anim,
        tip: ["PersistentVolumeClaim " + c.metadata.name, KIND_INFO.pvc + " Status " + st + (c.spec.volumeName ? ", volume " + c.spec.volumeName : "") + "."],
        sig: st + (c.spec.volumeName || "") + ((c.metadata.annotations || {})["volume.kubernetes.io/selected-node"] || ""),
        lines: [{ t: "PVC · " + st, c: "ok-kind", y: 15, fs: 9.5 }, { t: c.metadata.name, c: "ok-name", y: 29, fs: 11.5 },
          { t: st === "Pending" ? ((c.metadata.annotations || {})["volume.kubernetes.io/selected-node"] ? "provisioning…" : "waits for a pod") : size + " · " + KL.accessModes(c.spec.accessModes), c: "ok-det" + (st !== "Bound" ? " warn" : ""), y: 41, fs: 9.5 }] });
      var pv = c.spec.volumeName && sim.get("PersistentVolume", "", c.spec.volumeName);
      if (!pv) pv = sim.list("PersistentVolume").filter(function (v) { return v.spec.claimRef && v.spec.claimRef.uid === c.metadata.uid; })[0];
      if (!pv) return;
      var px = STO.x + 10 + SCHIP.w + 14, pin = KL.pvPin(pv), ni = KL.WORKERS.indexOf(pin);
      self.box({ key: pv.metadata.uid, layer: self.gBandBoxes, x: px, y: cy, w: SCHIP.w, h: SCHIP.h, cls: "ob obox k-pv" + (pv.status.phase !== "Bound" ? " pending" : ""), pick: keyOf(pv), seen: seen, anim: anim,
        tip: ["PersistentVolume " + pv.metadata.name, KIND_INFO.pv + (pin ? " Node: " + pin + "." : "") + " Reclaim policy: " + pv.spec.persistentVolumeReclaimPolicy + "."],
        sig: pv.status.phase,
        lines: [{ t: "PV · " + pv.status.phase, c: "ok-kind", y: 22, fs: 9.5 }, { t: pv.metadata.name, c: "ok-name", y: 34, fs: 10.5 },
          { t: pin ? "disk on " + pin.replace("kind-", "") : pv.spec.capacity.storage, c: "ok-det2", y: 44, fs: 9 }] });
      self.link("pvc-pv:" + c.metadata.uid, "M" + (cx + SCHIP.w) + " " + (cy + SCHIP.h / 2) + " H" + px, "lk own", lseen, anim);
      if (ni >= 0) {
        var nx = nodeCardX(ni) + 64, ny = BAND_Y + 26, sx = px + SCHIP.w, sy = cy + SCHIP.h / 2;
        self.link("pin:" + pv.metadata.uid, "M" + sx + " " + sy + " C" + (sx + 30) + " " + sy + " " + nx + " " + (BAND_Y + 4) + " " + nx + " " + ny, "lk pinned", lseen, anim);
      }
    });
    // who mounts each claim: the Deployment's pod template, or a bare pod
    groups.forEach(function (g, gi) {
      var list = g.dep ? [{ spec: g.dep.spec.template.spec, at: pos[g.dep.metadata.uid] }] : [].concat.apply([], g.blocks.map(function (b) { return b.pods.map(function (p) { return { spec: p.spec, at: pos[p.metadata.uid] }; }); }));
      list.forEach(function (c, ci) {
        if (!c.at) return;
        KL.pvcClaims({ spec: c.spec }).forEach(function (cl) {
          var cp = pvcPos[cl.claim];
          if (!cp) return;
          var a = toRoot(c.at.x + c.at.w / 2, c.at.y + c.at.h);
          self.link("usepvc:" + gi + ":" + ci + ":" + cl.claim, vcurve(cp.x + SCHIP.w / 2, cp.y, a[0], a[1]), "lk uses-pvc", lseen, anim);
        });
      });
    });

    // nodes
    var allPods = sim.list("Pod");
    KL.WORKERS.forEach(function (n, i) {
      var node = sim.get("Node", "", n);
      if (!node) return;
      var rc = node.status.conditions.filter(function (c) { return c.type === "Ready"; })[0], ready = rc && rc.status === "True";
      var down = sim.down && sim.down[n], off = node.spec.unschedulable;
      var mine = pods.filter(function (p) { return p.spec.nodeName === n; }).length;
      var cpu = allPods.filter(function (p) { return p.spec.nodeName === n && !(p.status && /Succeeded|Failed/.test(p.status.phase)); }).reduce(function (a, p) { return a + KL.podCpu(p); }, 0);
      var alloc = KL.simutil.cpuMilli(node.status.allocatable && node.status.allocatable.cpu);
      var st = !ready ? (down ? "NotReady · stopped" : "NotReady") : off ? "Ready · cordoned" : "Ready";
      var x = nodeCardX(i), yy = BAND_Y + 26;
      self.box({ key: node.metadata.uid, layer: self.gBandBoxes, x: x, y: yy, w: 128, h: 92,
        tip: ["Node " + n, KIND_INFO.node + " Now: " + st + ", " + mine + " pod" + (mine === 1 ? "" : "s") + " from default."],
        cls: "ob obox k-node" + (!ready ? " down" : off ? " cordoned" : ""), pick: keyOf(node), seen: seen, anim: anim,
        sig: st + mine,
        lines: [{ t: "Node", c: "ok-kind", y: 15, fs: 10 }, { t: n, c: "ok-name", y: 31, fs: 12 },
          { t: st, c: "ok-det" + (!ready ? " bad" : off ? " warn" : ""), y: 47 },
          { t: mine + " pod" + (mine === 1 ? "" : "s") + " (default ns)", c: "ok-det2", y: 63, fs: 10 },
          { t: "cpu req " + cpu + "m/" + (alloc / 1000) + " CPU", c: "ok-det2", y: 78, fs: 10 }] });
    });

    // gone: fade out, then remove
    Object.keys(this.items).forEach(function (k) {
      if (seen[k]) return;
      var it = self.items[k];
      delete self.items[k];
      if (!anim) { it.g.remove(); return; }
      it.g.classList.add("leave");
      setTimeout(function () { it.g.remove(); }, 480);
    });
    // links: top-area links live in the scaled group, the rest at root
    Object.keys(this.links).forEach(function (k) {
      var p = self.links[k];
      if (!lseen[k]) { p.remove(); delete self.links[k]; return; }
      var want = /^(use|usepvc|pvc-pv|pin):/.test(k) ? self.gCross : self.gTopLinks;
      if (p.parentNode !== want) want.appendChild(p);
    });
  };

  ObjView.prototype.select = function (key) {
    this.selected = key;
    var self = this;
    Object.keys(this.items).forEach(function (k) { var it = self.items[k]; if (it.pick) it.g.classList.toggle("sel", it.pick === key); });
  };

  // A wave is on its way: say who is talking to whom (up to two lines).
  ObjView.prototype.wave = function (wave, sim) {
    if (!this.visible) return;
    var ms = wave.filter(function (m) { return !m.silent; });
    if (!ms.length) return;
    var lines = ms.slice(0, 2).map(function (m) {
      var sub = sim.sub(m);
      return compName(m.from) + " → " + compName(m.to) + ": " + sim.label(m) + (sub ? " · " + sub : "");
    });
    if (ms.length > 2) lines[1] = lines[1].slice(0, 70) + "  (+" + (ms.length - 2) + " more)";
    this.actLines.forEach(function (t, i) {
      t.textContent = lines[i] ? (lines[i].length > 100 ? lines[i].slice(0, 99) + "…" : lines[i]) : "";
      t.setAttribute("class", "act-line tone-" + ((ms[i] || {}).tone || "ink"));
    });
  };
  ObjView.prototype.reset = function () {
    this.actLines.forEach(function (t) { t.textContent = ""; });
  };

  KL.ObjView = ObjView;
})();
