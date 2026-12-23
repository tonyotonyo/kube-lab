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

  // ---- layout (viewBox 0 0 1000 640)
  var COMP = {
    kubectl: { x: 80, y: 150, w: 124, h: 58, title: "You", sub: "kubectl" },
    api: { x: 470, y: 72, w: 176, h: 56, title: "API server", sub: "kube-apiserver" },
    etcd: { x: 700, y: 72, w: 160, h: 56, title: "etcd", sub: "the cluster's memory" },
    sched: { x: 330, y: 165, w: 176, h: 56, title: "Scheduler", sub: "kube-scheduler" },
    cm: { x: 640, y: 165, w: 230, h: 56, title: "Controller manager", sub: "kube-controller-manager" },
    dns: { x: 885, y: 165, w: 160, h: 56, title: "CoreDNS", sub: "pods in kube-system" },
    // add-ons: drawn only once installed (lessons 10 and 11, or the playground)
    ingress: { x: 272, y: 72, w: 168, h: 56, title: "Ingress controller", sub: "ingress-nginx pod", addon: "ingress" },
    ms: { x: 885, y: 72, w: 160, h: 56, title: "metrics-server", sub: "pod in kube-system", addon: "metrics" }
  };
  var CP = { x: 165, y: 12, w: 825, h: 292 };
  var TRAY = { x: 240, y: 214, w: 735, h: 76 };
  var BUS_Y = 322, NODE_Y = 340, NODE_H = 290, NODE_W = 265, NODE_X = [165, 445, 725];
  var CHIP_W = 78, CHIP_H = 46, GAP_X = 5.5;

  function nodeX(i) { return NODE_X[i]; }
  function kubeletPos(i) { return [nodeX(i) + 54, NODE_Y + 47]; }
  function proxyPos(i) { return [nodeX(i) + 158, NODE_Y + 47]; }

  function View(svg, onPick) {
    this.svg = svg; this.onPick = onPick; this.speed = 1; this.token = {};
    this.chips = {}; this.notesAt = {}; this.selected = null;
    this.build();
  }

  View.prototype.build = function () {
    var svg = this.svg, self = this;
    svg.setAttribute("viewBox", "0 0 1000 640");
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    this.gBack = el("g", {}, svg);
    this.gLinks = el("g", { class: "links" }, svg);
    this.gComps = el("g", { class: "comps" }, svg);
    this.gPods = el("g", { class: "pods" }, svg);
    this.gNotes = el("g", { class: "notes" }, svg);
    this.gMsgs = el("g", { class: "msgs" }, svg);
    this.compEl = {};

    // control plane frame
    var cp = el("g", { class: "frame cp-frame" }, this.gBack);
    el("rect", { x: CP.x, y: CP.y, width: CP.w, height: CP.h, rx: 16 }, cp);
    el("text", { x: CP.x + 16, y: CP.y + 24, class: "frame-label" }, cp, "Control plane · kind-control-plane");
    var tray = el("g", { class: "tray" }, this.gBack);
    el("rect", { x: TRAY.x, y: TRAY.y, width: TRAY.w, height: TRAY.h, rx: 10 }, tray);
    el("text", { x: TRAY.x + TRAY.w - 12, y: TRAY.y + 18, class: "tray-label" }, tray, "Unscheduled pods: no spec.nodeName yet");
    this.compEl.tray = tray;

    // worker frames
    this.nodeEl = {};
    KL.WORKERS.forEach(function (n, i) {
      var x = nodeX(i), g = el("g", { class: "frame node-frame" }, self.gBack);
      el("rect", { x: x, y: NODE_Y, width: NODE_W, height: NODE_H, rx: 14 }, g);
      el("text", { x: x + 12, y: NODE_Y + 22, class: "node-name" }, g, n);
      var ip = el("text", { x: x + NODE_W - 12, y: NODE_Y + 22, class: "node-ip" }, g, "172.18.0." + (i + 3));
      var kb = el("g", { class: "comp badge" }, self.gComps);
      el("rect", { x: x + 10, y: NODE_Y + 34, width: 88, height: 26, rx: 7 }, kb);
      el("text", { x: x + 54, y: NODE_Y + 51.5, class: "badge-text" }, kb, "kubelet");
      var kp = el("g", { class: "comp badge proxy" }, self.gComps);
      el("rect", { x: x + 106, y: NODE_Y + 34, width: 104, height: 26, rx: 7 }, kp);
      el("text", { x: x + 158, y: NODE_Y + 51.5, class: "badge-text" }, kp, "kube-proxy");
      self.compEl["kubelet:" + n] = kb;
      self.compEl["proxy:" + n] = kp;
      var st = el("text", { x: x + NODE_W - 12, y: NODE_Y + NODE_H - 10, class: "node-state" }, g, "");
      self.nodeEl[n] = { g: g, ip: ip, st: st };
    });

    // links (drawn under components)
    var api = COMP.api;
    this.addonEl = {};
    [["kubectl", "api"], ["api", "etcd"], ["api", "sched"], ["api", "cm"], ["api", "dns"], ["kubectl", "ingress"]].forEach(function (l) {
      var a = COMP[l[0]], b = COMP[l[1]];
      var ln = el("line", { x1: a.x, y1: a.y, x2: b.x, y2: b.y, class: "link" + (b.addon ? " addon-link" : "") }, self.gLinks);
      if (b.addon) (self.addonEl[b.addon] = self.addonEl[b.addon] || []).push(ln);
    });
    var k0 = kubeletPos(0), p2 = proxyPos(2);
    el("path", { d: "M" + api.x + " " + (api.y + api.h / 2) + " V" + BUS_Y + " M" + k0[0] + " " + BUS_Y + " H" + p2[0], class: "link bus" }, this.gLinks);
    KL.WORKERS.forEach(function (n, i) {
      var k = kubeletPos(i), pp = proxyPos(i);
      el("path", { d: "M" + k[0] + " " + BUS_Y + " V" + (NODE_Y + 34) + " M" + pp[0] + " " + BUS_Y + " V" + (NODE_Y + 34), class: "link bus" }, self.gLinks);
    });

    // control-plane components
    Object.keys(COMP).forEach(function (id) {
      var c = COMP[id], g = el("g", { class: "comp comp-" + id + (c.addon ? " addon absent" : "") }, self.gComps);
      el("rect", { x: c.x - c.w / 2, y: c.y - c.h / 2, width: c.w, height: c.h, rx: 12 }, g);
      el("text", { x: c.x, y: c.y - 3, class: "comp-title" }, g, c.title);
      el("text", { x: c.x, y: c.y + 16, class: "comp-sub" }, g, c.sub);
      self.compEl[id] = g;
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
    var onNode = function (id) { return id.indexOf("kubelet:") === 0 || id.indexOf("proxy:") === 0; };
    if ((from === "api" && onNode(to)) || (onNode(from) && to === "api")) {
      var k = this.center(onNode(to) ? to : from), a = COMP.api;
      var pts = [[a.x, a.y + a.h / 2], [a.x, BUS_Y], [k[0], BUS_Y], [k[0], NODE_Y + 34]];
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
    this.byName = {};
    // add-on components appear once installed (dimmed while their pod starts)
    Object.keys(this.addonEl).forEach(function (a) {
      var st = (sim.addons || {})[a];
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
        var r = el("rect", { x: 0, y: 0, width: CHIP_W, height: CHIP_H, rx: 8 }, g);
        var label = shortName(p);
        var t1 = el("text", { x: CHIP_W / 2, y: 19, class: "pod-name" }, g, label);
        if (label.length > 9) t1.style.fontSize = (13 * 9.4 / label.length).toFixed(1) + "px";   // long names shrink to fit the chip
        var t2 = el("text", { x: CHIP_W / 2, y: 36, class: "pod-st" }, g, "");
        g.addEventListener("click", function () { self.onPick && self.onPick("Pod/default/" + p.metadata.name); });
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
    tray.forEach(function (p, i) { if (i < 8) place(p, TRAY.x + 12 + i * (CHIP_W + 8), TRAY.y + 24); });
    KL.WORKERS.forEach(function (n, ni) {
      (perNode[n] || []).forEach(function (p, i) {
        place(p, nodeX(ni) + 10 + (i % 3) * (CHIP_W + GAP_X), NODE_Y + 74 + Math.floor(i / 3) * (CHIP_H + 8));
      });
    });
    Object.keys(this.chips).forEach(function (uid) { if (!seen[uid]) { self.chips[uid].g.remove(); delete self.chips[uid]; } });
  };

  View.prototype.select = function (key) {
    this.selected = key;
    var self = this;
    Object.keys(this.chips).forEach(function (u) { var c = self.chips[u]; c.g.classList.toggle("sel", c.key === key); });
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
  };

  View.prototype.animateWave = function (wave, sim) {
    var self = this;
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
