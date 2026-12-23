/* Kube Lab · view.js
 * The cluster picture (SVG): control-plane components, worker nodes with their pods, and the messages
 * that travel between them. Kept cheap: no filters, one rAF loop per moving message.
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

  // ---- layout (viewBox 0 0 1000 640). The API server is the hub; everything else is a spoke.
  // shape = how it's drawn, cc = the color it shares with its messages (see the legend), h = height (for notes)
  var COMP = {
    kubectl: { x: 85, y: 140, h: 92, shape: "laptop", title: "You", sub: "kubectl", cc: "kubectl" },
    api: { x: 575, y: 140, h: 112, shape: "hex", title: "API server", sub: "kube-apiserver", cc: "watch" },
    etcd: { x: 760, y: 75, h: 86, shape: "cylinder", title: "etcd", sub: "cluster database", cc: "etcd" },
    sched: { x: 405, y: 75, h: 88, shape: "radar", title: "Scheduler", sub: "kube-scheduler", cc: "sched" },
    cm: { x: 405, y: 205, h: 98, shape: "gear", title: "Controller manager", sub: "kube-controller-manager", cc: "ctrl" },
    dns: { x: 760, y: 205, h: 88, shape: "globe", title: "CoreDNS", sub: "cluster DNS", cc: "net" },
    // add-ons: drawn only once installed (lessons 10–12, or the playground)
    ingress: { x: 255, y: 75, h: 54, shape: "gate", title: "Ingress", sub: "ingress-nginx", addon: "ingress", cc: "net" },
    ms: { x: 905, y: 140, h: 78, shape: "dash", title: "metrics-server", sub: "resource metrics", addon: "metrics", cc: "kubelet" },
    lpp: { x: 255, y: 205, h: 66, shape: "disks", title: "Storage", sub: "local-path", addon: "storage", cc: "kubectl" }
  };
  var INFO = {
    kubectl: ["You · kubectl", "A command-line client. Every command is an HTTPS request to the API server; kubectl never talks to nodes directly."],
    api: ["API server · kube-apiserver", "The hub. It authenticates, authorizes and validates every request, stores objects in etcd, and pushes watch events to everyone interested."],
    etcd: ["etcd", "A consistent key-value store: the cluster’s source of truth. Only the API server reads and writes it."],
    sched: ["Scheduler · kube-scheduler", "Watches pods that have no node, filters and scores the nodes, and writes its choice (a binding). It never starts containers."],
    cm: ["Controller manager · kube-controller-manager", "Dozens of control loops (Deployment, ReplicaSet, EndpointSlice, Node, garbage collector …). Each compares the spec with reality and fixes the difference."],
    dns: ["CoreDNS", "Cluster DNS (pods in kube-system). Turns web.default.svc.cluster.local into the Service’s ClusterIP."],
    ingress: ["Ingress controller · ingress-nginx", "A pod that watches Ingresses, Services and EndpointSlices, and routes HTTP from outside straight to pod IPs."],
    ms: ["metrics-server", "Scrapes CPU and memory from every kubelet and serves the Metrics API (kubectl top, the HPA)."],
    lpp: ["Storage · local-path-provisioner", "kind’s provisioner: for each PVC it makes a directory on one node and creates a PV pinned to that node."],
    kubelet: ["kubelet", "The node agent. Watches the pods bound to its node, starts their containers, reports status and sends heartbeats."],
    proxy: ["kube-proxy", "Programs the node’s packet rules so that Service IPs reach ready pod IPs."],
    tray: ["Unscheduled pods", "Created, but not on a node yet (spec.nodeName is empty). The scheduler picks them up."]
  };
  var CP = { x: 165, y: 12, w: 825, h: 340 };
  var TRAY = { x: 180, y: 266, w: 795, h: 76 };
  var BUS_Y = 366, NODE_Y = 380, NODE_H = 250, NODE_W = 265, NODE_X = [165, 445, 725];
  var CHIP_W = 78, CHIP_H = 46, GAP_X = 5.5;
  var LPP_PATH = [[255, 238], [300, 259], [480, 259], [548, 190]];    // local-path-provisioner → API server, under the gear
  var BADGE_Y = 38;      // kubelet / kube-proxy pills, below the node's header bar
  var TONES = ["kubectl", "watch", "etcd", "sched", "ctrl", "net", "kubelet"];

  function nodeX(i) { return NODE_X[i]; }
  function kubeletPos(i) { return [nodeX(i) + 55, NODE_Y + BADGE_Y + 13]; }
  function proxyPos(i) { return [nodeX(i) + 160, NODE_Y + BADGE_Y + 13]; }
  // a card: soft offset "shadow" + the card itself (no filters: cheap to animate)
  function card(g, x, y, w, h, rx, cls) {
    el("rect", { x: x, y: y + 2.5, width: w, height: h, rx: rx, class: "shadow" }, g);
    return el("rect", { x: x, y: y, width: w, height: h, rx: rx, class: "card" + (cls ? " " + cls : "") }, g);
  }
  KL.svgCard = card;
  function dots(svg, id) {
    var defs = el("defs", {}, svg), pat = el("pattern", { id: id, width: 18, height: 18, patternUnits: "userSpaceOnUse" }, defs);
    el("circle", { cx: 1.5, cy: 1.5, r: 1, class: "grid-dot" }, pat);
    el("rect", { x: -20, y: -20, width: 1040, height: 700, fill: "url(#" + id + ")", class: "grid-bg" }, svg);
    return defs;
  }
  KL.svgDots = dots;
  // elongated hexagon: the pod chip shape (also used on page 2)
  function podPath(w, h) {
    var k = 11;
    return "M" + k + " 0H" + (w - k) + "L" + w + " " + h / 2 + "L" + (w - k) + " " + h + "H" + k + "L0 " + h / 2 + "Z";
  }
  KL.podPath = podPath;
  function hexPath(cx, cy, R) {
    var p = [];
    for (var i = 0; i < 6; i++) { var a = Math.PI / 3 * i; p.push((cx + R * Math.cos(a)).toFixed(1) + " " + (cy + R * Math.sin(a)).toFixed(1)); }
    return "M" + p.join("L") + "Z";
  }
  function gearPath(cx, cy, r1, r2, n) {
    var p = [], step = Math.PI * 2 / n;
    for (var i = 0; i < n; i++) {
      var a = i * step;
      [[a - step * 0.30, r1], [a - step * 0.18, r2], [a + step * 0.18, r2], [a + step * 0.30, r1]].forEach(function (q) {
        p.push((cx + q[1] * Math.cos(q[0])).toFixed(1) + " " + (cy + q[1] * Math.sin(q[0])).toFixed(1));
      });
    }
    return "M" + p.join("L") + "Z";
  }
  function T(g, x, y, cls, text) { return el("text", { x: x, y: y, class: cls }, g, text); }
  // a label plate that keeps text readable on top of a busy shape
  function plate(g, x, y, text, w) {
    el("rect", { x: x - w / 2, y: y - 12, width: w, height: 19, rx: 9.5, class: "s-plate" }, g);
    T(g, x, y + 2, "s-title s-small", text);
  }

  // ---- one drawing per component kind. The group's --cc sets its color.
  var SHAPES = {
    laptop: function (g, c) {
      var x = c.x, y = c.y;
      el("rect", { x: x - 47, y: y - 35, width: 94, height: 62, rx: 7, class: "base" }, g);
      el("rect", { x: x - 47, y: y - 35, width: 94, height: 62, rx: 7, class: "shape" }, g);
      el("rect", { x: x - 40, y: y - 28, width: 80, height: 48, rx: 4, class: "screen" }, g);
      T(g, x - 33, y - 10, "scr-txt", "$ kubectl");
      T(g, x - 33, y + 4, "scr-txt dim", "get pods");
      el("rect", { x: x - 33, y: y + 9, width: 7, height: 2.5, class: "scr-cursor" }, g);
      el("path", { d: "M" + (x - 56) + " " + (y + 30) + "H" + (x + 56) + "L" + (x + 64) + " " + (y + 40) + "Q" + (x + 64) + " " + (y + 43) + " " + (x + 60) + " " + (y + 43) + "H" + (x - 60) + "Q" + (x - 64) + " " + (y + 43) + " " + (x - 64) + " " + (y + 40) + "Z", class: "shape solid" }, g);
      T(g, x, y + 62, "s-title", c.title);
      T(g, x, y + 76, "s-sub", c.sub);
    },
    hex: function (g, c) {
      el("path", { d: hexPath(c.x, c.y, 74), class: "hub-glow" }, g);
      el("path", { d: hexPath(c.x, c.y, 64), class: "base" }, g);
      el("path", { d: hexPath(c.x, c.y, 64), class: "shape" }, g);
      el("path", { d: hexPath(c.x, c.y, 52), class: "detail" }, g);
      KL.icon(g, "api", c.x - 13, c.y - 42, 26, "cico");
      T(g, c.x, c.y + 6, "s-title s-big", c.title);
      T(g, c.x, c.y + 23, "s-sub", c.sub);
    },
    cylinder: function (g, c) {
      var l = c.x - 58, r = c.x + 58, t = c.y - 30, b = c.y + 30, ry = 12;
      var body = "M" + l + " " + t + "V" + b + "A58 " + ry + " 0 0 0 " + r + " " + b + "V" + t + "Z";
      el("path", { d: body, class: "base" }, g);
      el("ellipse", { cx: c.x, cy: t, rx: 58, ry: ry, class: "base" }, g);
      el("path", { d: body, class: "shape" }, g);
      el("path", { d: "M" + l + " " + (c.y - 6) + "A58 " + ry + " 0 0 0 " + r + " " + (c.y - 6), class: "detail" }, g);
      el("ellipse", { cx: c.x, cy: t, rx: 58, ry: ry, class: "shape top" }, g);
      T(g, c.x, c.y + 12, "s-title", c.title);
      T(g, c.x, c.y + 27, "s-sub", c.sub);
    },
    radar: function (g, c) {
      el("circle", { cx: c.x, cy: c.y, r: 44, class: "base" }, g);
      el("circle", { cx: c.x, cy: c.y, r: 44, class: "shape" }, g);
      el("circle", { cx: c.x, cy: c.y, r: 30, class: "detail" }, g);
      el("circle", { cx: c.x, cy: c.y, r: 15, class: "detail" }, g);
      el("path", { d: "M" + c.x + " " + (c.y - 44) + "V" + (c.y + 44) + "M" + (c.x - 44) + " " + c.y + "H" + (c.x + 44), class: "detail faint" }, g);
      var sw = el("path", { d: "M" + c.x + " " + c.y + "L" + c.x + " " + (c.y - 42) + "A42 42 0 0 1 " + (c.x + 29.7) + " " + (c.y - 29.7) + "Z", class: "sweep spin" }, g);
      sw.style.transformOrigin = c.x + "px " + c.y + "px";
      el("circle", { cx: c.x + 17, cy: c.y - 21, r: 3.2, class: "blip" }, g);
      plate(g, c.x, c.y + 3, c.title, 82);
    },
    gear: function (g, c) {
      var teeth = el("g", { class: "gear spin-slow" }, g);
      teeth.style.transformOrigin = c.x + "px " + c.y + "px";
      el("path", { d: gearPath(c.x, c.y, 40, 49, 12), class: "base" }, teeth);
      el("path", { d: gearPath(c.x, c.y, 40, 49, 12), class: "shape" }, teeth);
      el("circle", { cx: c.x, cy: c.y, r: 29, class: "detail" }, teeth);
      T(g, c.x, c.y - 2, "s-title s-small", "Controller");
      T(g, c.x, c.y + 13, "s-title s-small", "manager");
    },
    globe: function (g, c) {
      el("circle", { cx: c.x, cy: c.y, r: 44, class: "base" }, g);
      el("circle", { cx: c.x, cy: c.y, r: 44, class: "shape" }, g);
      el("path", { d: "M" + (c.x - 40) + " " + (c.y - 18) + "H" + (c.x + 40) + "M" + (c.x - 40) + " " + (c.y + 18) + "H" + (c.x + 40) + "M" + (c.x - 44) + " " + c.y + "H" + (c.x + 44), class: "detail faint" }, g);
      el("ellipse", { cx: c.x, cy: c.y, rx: 18, ry: 44, class: "detail meridian" }, g);
      el("ellipse", { cx: c.x, cy: c.y, rx: 36, ry: 44, class: "detail faint" }, g);
      plate(g, c.x, c.y + 3, c.title, 78);
    },
    gate: function (g, c) {
      var l = c.x - 74, t = c.y - 27, r = c.x + 74, b = c.y + 27;
      var d = "M" + (l + 10) + " " + t + "H" + (r - 20) + "L" + r + " " + c.y + "L" + (r - 20) + " " + b + "H" + (l + 10) + "Q" + l + " " + b + " " + l + " " + (b - 10) + "V" + (t + 10) + "Q" + l + " " + t + " " + (l + 10) + " " + t + "Z";
      el("path", { d: d, class: "base" }, g);
      el("path", { d: d, class: "shape" }, g);
      KL.icon(g, "ingress", l + 10, c.y - 12, 24, "cico");
      T(g, l + 42, c.y - 1, "s-title s-left", c.title);
      T(g, l + 42, c.y + 14, "s-sub s-left", c.sub);
    },
    dash: function (g, c) {
      var l = c.x - 58, t = c.y - 38;
      el("rect", { x: l, y: t, width: 116, height: 76, rx: 10, class: "base" }, g);
      el("rect", { x: l, y: t, width: 116, height: 76, rx: 10, class: "shape" }, g);
      [18, 30, 22, 38, 27].forEach(function (hh, i) { el("rect", { x: l + 18 + i * 17, y: t + 46 - hh, width: 10, height: hh, rx: 2.5, class: "bar bar" + i }, g); });
      T(g, c.x, t + 64, "s-title s-small", c.title);
    },
    disks: function (g, c) {
      [22, 6, -10].forEach(function (dy, i) {
        var y = c.y + dy, d = "M" + (c.x - 52) + " " + (y - 7) + "V" + (y + 5) + "A52 9 0 0 0 " + (c.x + 52) + " " + (y + 5) + "V" + (y - 7) + "Z";
        el("path", { d: d, class: "base" }, g);
        el("path", { d: d, class: "shape" }, g);
        el("ellipse", { cx: c.x, cy: y - 7, rx: 52, ry: 9, class: "base" }, g);
        el("ellipse", { cx: c.x, cy: y - 7, rx: 52, ry: 9, class: "shape top" }, g);
        el("circle", { cx: c.x + 38, cy: y + 4, r: 1.8, class: "led-dot" }, g);
      });
      plate(g, c.x, c.y + 40, c.title, 70);
    }
  };

  function View(svg, onPick) {
    this.svg = svg; this.onPick = onPick; this.speed = 1; this.token = {};
    this.chips = {}; this.notesAt = {}; this.selected = null;
    this.build();
  }

  // ---- tooltips: what each part is (hover, or tap on touch screens)
  // shared by both diagram pages (they sit in the same .scene-body)
  KL.sceneTip = function (host, target, title, body) {
    var tip = host._tip;
    if (!tip) { tip = host._tip = document.createElement("div"); tip.className = "scene-tip"; host.appendChild(tip); }
    if (!target) { tip.classList.remove("on"); return; }
    tip.innerHTML = "";
    var b = document.createElement("b"); b.textContent = title; tip.appendChild(b);
    var p = document.createElement("div"); p.textContent = body; tip.appendChild(p);
    var hr = host.getBoundingClientRect(), r = target.getBoundingClientRect();
    tip.classList.add("on");
    var tw = tip.offsetWidth, th = tip.offsetHeight;
    var x = Math.max(8, Math.min(hr.width - tw - 8, r.left - hr.left + r.width / 2 - tw / 2));
    var y = r.top - hr.top - th - 10;
    if (y < 6) y = r.bottom - hr.top + 10;
    tip.style.left = x + "px"; tip.style.top = y + "px";
  };
  View.prototype.tip = function (target, title, body) { KL.sceneTip(this.svg.parentNode, target, title, body); };
  View.prototype.hover = function (elm, info) {
    var self = this;
    elm.addEventListener("mouseenter", function () { var i = typeof info === "function" ? info() : info; self.tip(elm, i[0], i[1]); });
    elm.addEventListener("mouseleave", function () { self.tip(null); });
  };

  View.prototype.build = function () {
    var svg = this.svg, self = this;
    svg.setAttribute("viewBox", "0 0 1000 640");
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    var defs = dots(svg, "kl-dots-1");
    TONES.forEach(function (t) {
      var lg = el("linearGradient", { id: "kl-gr-" + t, x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
      el("stop", { offset: 0, style: "stop-color: var(--" + t + "); stop-opacity: .30" }, lg);
      el("stop", { offset: 1, style: "stop-color: var(--" + t + "); stop-opacity: .07" }, lg);
    });
    this.gBack = el("g", {}, svg);
    this.gLinks = el("g", { class: "links" }, svg);
    this.gComps = el("g", { class: "comps" }, svg);
    this.gPods = el("g", { class: "pods" }, svg);
    this.gNotes = el("g", { class: "notes" }, svg);
    this.gMsgs = el("g", { class: "msgs" }, svg);
    this.compEl = {};

    // control plane: a tinted area with a header
    var cp = el("g", { class: "frame cp-frame" }, this.gBack);
    el("rect", { x: CP.x, y: CP.y, width: CP.w, height: CP.h, rx: 18, class: "cp-body" }, cp);
    KL.icon(cp, "server", CP.x + 14, CP.y + 9, 17, "frame-ico");
    el("text", { x: CP.x + 37, y: CP.y + 23, class: "frame-label" }, cp, "kind-control-plane");
    var tag = el("g", { class: "frame-tag" }, cp);
    el("rect", { x: CP.x + CP.w - 106, y: CP.y + 10, width: 92, height: 18, rx: 9 }, tag);
    el("text", { x: CP.x + CP.w - 60, y: CP.y + 23 }, tag, "control plane");
    var tray = el("g", { class: "tray" }, this.gBack);
    el("rect", { x: TRAY.x, y: TRAY.y, width: TRAY.w, height: TRAY.h, rx: 12 }, tray);
    el("text", { x: TRAY.x + TRAY.w - 12, y: TRAY.y + 17, class: "tray-label" }, tray, "Unscheduled pods · waiting for the scheduler");
    this.compEl.tray = tray;
    this.hover(tray.firstChild, INFO.tray);

    // worker nodes: server racks with status lights
    this.nodeEl = {};
    KL.WORKERS.forEach(function (n, i) {
      var x = nodeX(i), g = el("g", { class: "frame node-frame" }, self.gBack);
      el("rect", { x: x, y: NODE_Y + 2.5, width: NODE_W, height: NODE_H, rx: 14, class: "shadow" }, g);
      el("rect", { x: x, y: NODE_Y, width: NODE_W, height: NODE_H, rx: 14, class: "nbody" }, g);
      var head = el("path", { d: "M" + (x + 14) + " " + NODE_Y + "H" + (x + NODE_W - 14) + "Q" + (x + NODE_W) + " " + NODE_Y + " " + (x + NODE_W) + " " + (NODE_Y + 14) + "V" + (NODE_Y + 30) + "H" + x + "V" + (NODE_Y + 14) + "Q" + x + " " + NODE_Y + " " + (x + 14) + " " + NODE_Y + "Z", class: "nhead" }, g);
      KL.icon(g, "server", x + 9, NODE_Y + 6, 18, "node-ico");
      el("text", { x: x + 33, y: NODE_Y + 20.5, class: "node-name" }, g, n);
      var ip = el("text", { x: x + NODE_W - 38, y: NODE_Y + 20, class: "node-ip" }, g, "172.18.0." + (i + 3));
      el("circle", { cx: x + NODE_W - 26, cy: NODE_Y + 15, r: 3.6, class: "led led-pwr" }, g);
      el("circle", { cx: x + NODE_W - 14, cy: NODE_Y + 15, r: 3.6, class: "led led-act" }, g);
      // rack vents (decoration)
      for (var v = 0; v < 4; v++) el("rect", { x: x + 12 + v * 9, y: NODE_Y + NODE_H - 16, width: 5, height: 8, rx: 1.5, class: "vent" }, g);
      self.hover(head, function () { return [n + " · worker node", "A machine that runs pods (in kind: a Docker container on your Mac). IP 172.18.0." + (i + 3) + ". Its kubelet reports a heartbeat; no heartbeat for 40 s → NotReady."]; });
      var kb = el("g", { class: "comp badge" }, self.gComps);
      kb.style.setProperty("--cc", "var(--kubelet)");
      card(kb, x + 10, NODE_Y + BADGE_Y, 90, 26, 13);
      KL.icon(kb, "kubelet", x + 17, NODE_Y + BADGE_Y + 5, 16, "cico beat");
      el("text", { x: x + 63, y: NODE_Y + BADGE_Y + 17.5, class: "badge-text" }, kb, "kubelet");
      var kp = el("g", { class: "comp badge proxy" }, self.gComps);
      kp.style.setProperty("--cc", "var(--net)");
      card(kp, x + 106, NODE_Y + BADGE_Y, 108, 26, 13);
      KL.icon(kp, "proxy", x + 113, NODE_Y + BADGE_Y + 5, 16, "cico");
      el("text", { x: x + 169, y: NODE_Y + BADGE_Y + 17.5, class: "badge-text" }, kp, "kube-proxy");
      self.hover(kb, INFO.kubelet); self.hover(kp, INFO.proxy);
      self.compEl["kubelet:" + n] = kb;
      self.compEl["proxy:" + n] = kp;
      var st = el("text", { x: x + NODE_W - 12, y: NODE_Y + NODE_H - 10, class: "node-state" }, g, "");
      self.nodeEl[n] = { g: g, ip: ip, st: st };
    });

    // links (drawn under components)
    var api = COMP.api;
    this.addonEl = {};
    [["kubectl", "api"], ["api", "etcd"], ["api", "sched"], ["api", "cm"], ["api", "dns"], ["kubectl", "ingress"], ["api", "ms"]].forEach(function (l) {
      var a = COMP[l[0]], b = COMP[l[1]], ad = b.addon || a.addon;
      var ln = el("line", { x1: a.x, y1: a.y, x2: b.x, y2: b.y, class: "link" + (ad ? " addon-link" : "") }, self.gLinks);
      if (ad) (self.addonEl[ad] = self.addonEl[ad] || []).push(ln);
    });
    // the storage provisioner's line goes under the gear, not through it
    var lppLine = el("polyline", { points: LPP_PATH.map(function (p) { return p.join(","); }).join(" "), class: "link addon-link" }, this.gLinks);
    (this.addonEl.storage = this.addonEl.storage || []).push(lppLine);
    var k0 = kubeletPos(0), p2 = proxyPos(2);
    el("path", { d: "M" + api.x + " " + (api.y + 56) + " V" + BUS_Y + " M" + k0[0] + " " + BUS_Y + " H" + p2[0], class: "link bus" }, this.gLinks);
    KL.WORKERS.forEach(function (n, i) {
      var k = kubeletPos(i), pp = proxyPos(i);
      el("path", { d: "M" + k[0] + " " + BUS_Y + " V" + NODE_Y + " M" + pp[0] + " " + BUS_Y + " V" + NODE_Y, class: "link bus" }, self.gLinks);
    });

    // control-plane components, each its own shape
    Object.keys(COMP).forEach(function (id) {
      var c = COMP[id], g = el("g", { class: "comp comp-" + id + " sh-" + c.shape + (c.addon ? " addon absent" : "") }, self.gComps);
      g.style.setProperty("--cc", "var(--" + c.cc + ")");
      g.style.setProperty("--gr", "url(#kl-gr-" + c.cc + ")");
      var inner = el("g", { class: "c-in" }, g);
      inner.style.transformOrigin = c.x + "px " + c.y + "px";
      SHAPES[c.shape](inner, c);
      self.compEl[id] = g;
      self.hover(g, INFO[id]);
      if (c.addon) (self.addonEl[c.addon] = self.addonEl[c.addon] || []).push(g);
    });
  };

  // ---- geometry helpers
  View.prototype.center = function (id) {
    if (COMP[id]) return [COMP[id].x, COMP[id].y];
    if (id.indexOf("kubelet:") === 0) return kubeletPos(KL.WORKERS.indexOf(id.slice(8)));
    if (id.indexOf("proxy:") === 0) return proxyPos(KL.WORKERS.indexOf(id.slice(6)));
    if (id.indexOf("pod:") === 0) {
      var c = this.byName[id.slice(4)];
      if (c) return [c.x + CHIP_W / 2, c.y + CHIP_H / 2];
    }
    return [500, 320];
  };
  // Watches and status updates between the API server and a node ride the dotted "bus".
  View.prototype.route = function (m) {
    var self = this, from = m.from, to = m.to;
    if ((from === "lpp" && to === "api") || (from === "api" && to === "lpp")) {
      var pts0 = LPP_PATH.slice(0, 3).concat([this.center("api")]);
      return from === "lpp" ? pts0 : pts0.reverse();
    }
    var onNode = function (id) { return id.indexOf("kubelet:") === 0 || id.indexOf("proxy:") === 0; };
    if ((from === "api" && onNode(to)) || (onNode(from) && to === "api")) {
      var k = this.center(onNode(to) ? to : from), a = COMP.api;
      var pts = [[a.x, a.y + 56], [a.x, BUS_Y], [k[0], BUS_Y], [k[0], NODE_Y + BADGE_Y]];
      return from === "api" ? pts : pts.reverse();
    }
    return [this.center(from)].concat((m.via || []).map(function (v) { return self.center(v); })).concat([this.center(to)]);
  };

  // ---- pods
  function shortName(p) {
    var parts = p.metadata.name.split("-");
    return parts.length >= 3 ? parts.slice(0, -2).join("-") + "-" + parts[parts.length - 1] : p.metadata.name;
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

  View.prototype.render = function (sim) {
    var self = this, pods = sim.list("Pod", "default"), seen = {};
    this.byName = {}; this.podObj = {};
    pods.forEach(function (p) { self.podObj[p.metadata.name] = p; });
    // add-on components appear once installed (dimmed while their pod starts)
    Object.keys(this.addonEl).forEach(function (a) {
      var st = (sim.addons || {})[a] || (a === "storage" && (sim.list("PersistentVolumeClaim").length || sim.list("PersistentVolume").length) ? "ready" : null);
      self.addonEl[a].forEach(function (e) { e.classList.toggle("absent", !st); e.classList.toggle("starting", st === "starting"); });
    });
    KL.WORKERS.forEach(function (n) {
      var node = sim.get("Node", "", n), off = node && node.spec.unschedulable, down = sim.down && sim.down[n];
      var rc = node && node.status.conditions.filter(function (c) { return c.type === "Ready"; })[0], nr = !rc || rc.status !== "True";
      self.nodeEl[n].g.classList.toggle("cordoned", !!off && !down && !nr);
      self.nodeEl[n].g.classList.toggle("down", !!down || nr);
      var t = [];
      if (down) t.push(nr ? "NotReady · machine stopped" : "machine stopped · no heartbeat");
      else if (nr) t.push("NotReady");
      if (off) t.push("cordoned");
      self.nodeEl[n].st.textContent = t.join(" · ") + (off && !down && !nr ? " · SchedulingDisabled" : "");
    });
    var perNode = {}, tray = [];
    pods.forEach(function (p) {
      if (p.spec.nodeName && KL.WORKERS.indexOf(p.spec.nodeName) >= 0) (perNode[p.spec.nodeName] = perNode[p.spec.nodeName] || []).push(p);
      else if (!p.spec.nodeName) tray.push(p);
    });
    function place(p, x, y) {
      var uid = p.metadata.uid, c = self.chips[uid], status = KL.podStatus(p);
      seen[uid] = 1;
      if (!c) {
        var g = el("g", { class: "pod" }, self.gPods);
        var pin = el("g", { class: "p-in" }, g);
        el("path", { d: podPath(CHIP_W, CHIP_H), transform: "translate(0,2)", class: "pshadow" }, pin);
        el("path", { d: podPath(CHIP_W, CHIP_H), class: "pb" }, pin);
        var label = shortName(p);
        var t1 = el("text", { x: CHIP_W / 2, y: 19, class: "pod-name" }, pin, label);
        if (label.length > 8) t1.style.fontSize = (13 * 8.2 / label.length).toFixed(1) + "px";   // long names shrink to fit the chip
        var t2 = el("text", { x: CHIP_W / 2, y: 36, class: "pod-st" }, pin, "");
        g.addEventListener("click", function () { self.onPick && self.onPick("Pod/default/" + p.metadata.name); });
        var pname = p.metadata.name;
        self.hover(g, function () {
          var cur = self.podObj[pname] || p, st = KL.podStatus(cur);
          return [pname, st + (cur.spec.nodeName ? " on " + cur.spec.nodeName : " · not scheduled yet") + (cur.status.podIP ? " · IP " + cur.status.podIP : "") + ". Click to see its YAML in the Inspector."];
        });
        c = self.chips[uid] = { g: g, t2: t2, key: "Pod/default/" + p.metadata.name };
        c.x = x; c.y = y;
        g.style.transform = "translate(" + x + "px," + y + "px)";
        g.getBoundingClientRect && g.getBoundingClientRect();
      }
      c.g.style.transform = "translate(" + x + "px," + y + "px)";
      c.x = x; c.y = y;
      self.byName[p.metadata.name] = c;
      var notReady = status === "Running" && !KL.podReady(p);   // running, but failing readiness or on a NotReady node
      c.g.setAttribute("class", "pod " + (notReady ? "st-creating" : stClass(status)) + (self.selected === c.key ? " sel" : ""));
      c.t2.textContent = notReady ? "Not ready" : stText(status, p);
    }
    tray.forEach(function (p, i) { if (i < 9) place(p, TRAY.x + 12 + i * (CHIP_W + 8), TRAY.y + 24); });
    KL.WORKERS.forEach(function (n, ni) {
      (perNode[n] || []).forEach(function (p, i) {
        place(p, nodeX(ni) + 10 + (i % 3) * (CHIP_W + GAP_X), NODE_Y + 76 + Math.floor(i / 3) * (CHIP_H + 8));
      });
    });
    Object.keys(this.chips).forEach(function (uid) { if (!seen[uid]) { self.chips[uid].g.remove(); delete self.chips[uid]; } });
    if (this.page2) this.page2.render(sim);
  };
  // Page 2 (objects) follows along: same renders, selections and waves.
  View.prototype.attach = function (p2) { this.page2 = p2; };

  View.prototype.select = function (key) {
    this.selected = key;
    var self = this;
    Object.keys(this.chips).forEach(function (u) { var c = self.chips[u]; c.g.classList.toggle("sel", c.key === key); });
    if (this.page2) this.page2.select(key);
  };

  // ---- highlights + notes
  View.prototype.highlight = function (ids) {
    var self = this, want = {};
    (ids || []).forEach(function (id) {
      if (id === "kubelet" || id === "proxy") KL.WORKERS.forEach(function (n) { want[id + ":" + n] = 1; });
      else want[id] = 1;
    });
    Object.keys(this.compEl).forEach(function (id) { self.compEl[id].classList.toggle("hl", !!want[id]); });
    KL.WORKERS.forEach(function (n) { self.nodeEl[n].g.classList.toggle("hl", !!want.nodes); });
  };
  View.prototype.clearNotes = function () {
    while (this.gNotes.firstChild) this.gNotes.removeChild(this.gNotes.firstChild);
    this.notesAt = {};
  };
  View.prototype.note = function (id, text, tone) {
    var c = this.center(id), h = COMP[id] ? COMP[id].h : 26;
    var k = this.notesAt[id] = (this.notesAt[id] || 0) + 1;
    var y = c[1] - h / 2 - 16 - (k - 1) * 26, w = text.length * 7.4 + 22;
    var g = el("g", { class: "note tone-" + (tone || "ink"), transform: "translate(" + c[0] + "," + y + ")" }, this.gNotes);
    el("rect", { x: -w / 2, y: -11, width: w, height: 22, rx: 11 }, g);
    el("text", { y: 4.5 }, g, text);
  };

  // ---- messages
  // Stop all moving messages now. Pending animations resolve immediately, even if the browser has paused
  // animation frames (background tab), so nothing waits forever.
  View.prototype.reset = function () {
    this.token = {};
    (this.pending || []).forEach(function (r) { r(); });
    this.pending = [];
    while (this.gMsgs.firstChild) this.gMsgs.removeChild(this.gMsgs.firstChild);
    if (this.page2) this.page2.reset();
  };

  View.prototype.animateWave = function (wave, sim) {
    var self = this;
    if (this.page2) this.page2.wave(wave, sim);
    return Promise.all(wave.map(function (m) { return self.animate(m, sim); }));
  };

  View.prototype.animate = function (m, sim) {
    var self = this, token = this.token;
    if (m.silent) return Promise.resolve();     // bookkeeping (a quiet watch, a timer) with nothing to draw
    var pts = this.route(m), segs = [], total = 0;
    for (var i = 1; i < pts.length; i++) { var d = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); segs.push(d); total += d; }
    var dur = Math.max(320, Math.min(1100, total / 0.55)) * (m.quick ? 0.75 : 1) / this.speed;
    var wait = 0;
    var label = sim.label(m), sub = sim.sub(m);
    var g = el("g", { class: "msg tone-" + (m.tone || "ink") + (wait ? " waiting" : ""), transform: "translate(" + pts[0][0] + "," + pts[0][1] + ")" }, this.gMsgs);
    el("circle", { r: 7, class: "msg-dot" }, g);
    var cw = Math.max(label.length * 7.6, sub.length * 6.4) + 20, ch = sub ? 36 : 22;
    var chip = el("g", { transform: "translate(0," + (-14 - ch) + ")" }, g);
    el("rect", { x: -cw / 2, y: 0, width: cw, height: ch, rx: 6 }, chip);
    el("text", { y: 15, class: "msg-label" }, chip, label);
    if (sub) el("text", { y: 30, class: "msg-sub" }, chip, sub);

    function at(t) {
      var dist = t * total;
      for (var i = 0; i < segs.length; i++) {
        if (dist <= segs[i] || i === segs.length - 1) {
          var f = segs[i] ? Math.min(1, dist / segs[i]) : 1;
          return [pts[i][0] + (pts[i + 1][0] - pts[i][0]) * f, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * f];
        }
        dist -= segs[i];
      }
      return pts[pts.length - 1];
    }
    function ease(t) { return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2; }

    return new Promise(function (resolve0) {
      var t0 = null, done = false;
      var resolve = function () { if (!done) { done = true; resolve0(); } };
      (self.pending = self.pending || []).push(function () { g.remove(); resolve(); });
      function frame(now) {
        if (token !== self.token) { g.remove(); resolve(); return; }
        if (t0 == null) t0 = now;
        var e = now - t0;
        if (e < wait) { requestAnimationFrame(frame); return; }
        if (wait) { g.classList.remove("waiting"); }
        var t = Math.min(1, (e - wait) / dur), p = at(ease(t));
        g.setAttribute("transform", "translate(" + p[0].toFixed(1) + "," + p[1].toFixed(1) + ")");
        if (t < 1) { requestAnimationFrame(frame); return; }
        var target = self.compEl[m.to];
        if (target) { target.classList.remove("pulse"); void target.getBBox; target.classList.add("pulse"); setTimeout(function () { target.classList.remove("pulse"); }, 420); }
        g.remove();
        resolve();
      }
      requestAnimationFrame(frame);
    });
  };

  KL.View = View;
})();
