/* Kube Lab · player.js
 * Lesson list, step player, story card + terminal, controls, URL (#lesson/step), theme and speed.
 * Every step starts from a fresh, seeded cluster with the earlier steps replayed instantly,
 * so Back / jumping around always shows the exact same state.
 */
(function () {
  "use strict";

  var LESSONS = KL.LESSONS = [];
  KL.lesson = function (l) { LESSONS.push(l); };

  var $ = function (id) { return document.getElementById(id); };
  var S = { lesson: null, step: 0, sim: null, run: 0, playing: false, selected: null, mode: "lesson", skip: false };
  var view, panels, autoView = function () {};

  function load(k, d) { try { var v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } }
  function save(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  var done = load("kl-done", {});
  var SPEEDS = [[1, "Normal"], [0.5, "Slow"], [2, "Fast"]];
  var speedIx = load("kl-speed", 0) || 0;

  function h(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  // a pause that ends early when Skip is pressed
  function waitOrSkip(ms) {
    var end = Date.now() + ms;
    return new Promise(function (r) { (function tick() { if (S.skip || Date.now() >= end) r(); else setTimeout(tick, 40); })(); });
  }

  // ---------------------------------------------------------------- running a step
  // Play waves until nothing moves. When only timers are left (image pulls, back-offs, shutdowns),
  // jump the clock to the next one, but never past `horizon` (sim seconds).
  function runQueue(sim, animate, run, horizon) {
    var guard = 0;
    function next() {
      if (run !== S.run || guard++ > 900) return Promise.resolve();
      if (!sim.queue.length) {
        var jump = sim.releaseTimers(horizon);
        if (jump < 0) return Promise.resolve();
        if (animate && !S.skip && jump > 0.05) {
          var ck = $("clock");
          ck.textContent = "⏩ +" + (jump < 10 ? jump.toFixed(1) : Math.round(jump)) + "s";
          ck.classList.add("jump");
          return waitOrSkip(Math.min(1500, 300 + jump * 45) / view.speed).then(function () { ck.classList.remove("jump"); return next(); });
        }
        return next();
      }
      var wave = sim.takeWave();
      var p = animate && !S.skip ? view.animateWave(wave, sim) : Promise.resolve();
      return p.then(function () {
        if (run !== S.run) return;
        sim.applyWave(wave);
        if (animate) refresh();
        return next();
      });
    }
    return next();
  }

  // "{pod:web:0}" → the first live pod of web (by creation time), etc.
  function resolve(sim, s) {
    return s.replace(/\{pod:([\w-]+):(\d+)\}/g, function (m, prefix, i) {
      var p = sim.list("Pod", "default").filter(function (x) { return x.metadata.name.indexOf(prefix + "-") === 0 && !x.metadata.deletionTimestamp; })[+i];
      return p ? p.metadata.name : prefix + "-?";
    });
  }
  // How far the clock may run after an action: reads don't advance time; changes get up to 30 s by default.
  function untilFor(a) {
    if (a.until != null) return a.until;
    if (a.sleep) return a.sleep;
    if (a.curl) return 0;
    if (a.kubectl && /^(get|logs|describe|top|explain|rollout (status|history))\b/.test(a.kubectl)) return 0;
    return 30;
  }

  function doActions(sim, actions, animate, run) {
    var i = 0;
    function next() {
      if (run !== S.run || i >= (actions || []).length) return Promise.resolve();
      var a = actions[i++];
      if (a.kubectl) KL.kubectl.exec(sim, resolve(sim, a.kubectl), { objects: a.objects });
      if (a.docker) KL.docker(sim, a.docker);
      if (a.curl) KL.curl(sim, a.curl);
      if (a.resume) sim.resume(a.resume);
      if (a.pause) sim.pause(a.pause);
      if (a.msg) sim.send(Object.assign({ apply: null }, a.msg));
      if (a.msgs) a.msgs.forEach(function (m) { sim.send(Object.assign({ apply: null }, m)); });
      if (a.select) {
        // "first:Pod" = the first object of that kind in the default namespace
        var sel = a.select;
        if (/^first:/.test(sel)) { var o = sim.list(sel.slice(6), "default")[0]; sel = o ? o.kind + "/default/" + o.metadata.name : null; }
        else if (/^\{pod:/.test(sel)) sel = "Pod/default/" + resolve(sim, sel);
        else if (sel === "pending:first") { var pp = sim.list("Pod", "default").filter(function (x) { return !x.spec.nodeName; })[0]; sel = pp ? "Pod/default/" + pp.metadata.name : null; }
        S.selected = sel;
      }
      if (animate) {
        if (a.note) view.note(a.note[0], a.note[1], a.note[2]);
        if (a.highlight) view.highlight(a.highlight);
        if (a.select) { panels.selected = S.selected; view.select(S.selected); }
        refresh();
      }
      var p = a.wait && animate ? sleep(a.wait / view.speed) : Promise.resolve();
      var horizon = sim.t + untilFor(a);
      return p.then(function () { return runQueue(sim, animate, run, horizon); }).then(function () {
        if (a.sleep && sim.t < horizon) sim.t = horizon;   // "N seconds later": time passes even if nothing happens
        if (animate) refresh();
      }).then(next);
    }
    return next();
  }

  // Fresh cluster + earlier steps replayed instantly.
  function buildTo(L, step, run) {
    var sim = KL.makeCluster(L.seed || 7);
    if (L.setup) L.setup(sim);
    var n = L.steps.length, i = 1;
    S.selected = L.select || null;
    // The prelude builds the starting point (e.g. "web is already running"), then history is cleared.
    var pre = doActions(sim, L.prelude || [], false, run).then(function () {
      sim.t += L.prelude ? 45 : 0;
      sim.events = []; sim.apilog = []; sim.out = [];
      (L.paused || []).forEach(function (p) { sim.pause(p); });
    });
    function next() {
      if (run !== S.run) return Promise.resolve(null);
      if (i >= Math.min(step, n + 1)) return Promise.resolve(sim);
      var st = L.steps[i - 1]; i++;
      return doActions(sim, st.actions, false, run).then(next);
    }
    return pre.then(next);
  }

  function go(id, step, animate) {
    if (id === "playground") return openPlayground();
    leavePlayground();
    var L = LESSONS.filter(function (l) { return l.id === id; })[0] || LESSONS[0];
    var n = L.steps.length;
    step = Math.max(0, Math.min(n + 1, step | 0));
    var run = ++S.run;
    S.lesson = L; S.step = step; S.playing = step >= 1 && step <= n;
    view.reset(); view.clearNotes(); view.highlight([]);
    var hash = "#" + L.id + (step ? "/" + step : "");
    if (location.hash !== hash) history.replaceState(null, "", hash);
    document.title = L.name + " · Kube Lab";
    if (S.viewLesson !== L.id) { S.viewLesson = L.id; S.viewAuto = true; }    // a new lesson starts in auto
    renderNav(); renderStory(); renderControls();
    autoView();

    return buildTo(L, step, run).then(function (sim) {
      if (!sim || run !== S.run) return;
      S.sim = sim;
      sim.out = [];
      if (step > n) { done[L.id] = 1; save("kl-done", done); renderNav(); }
      var st = step >= 1 && step <= n ? L.steps[step - 1] : step === 0 ? L.overview : L.outro;
      view.highlight(st.highlight || []);
      (st.notes || []).forEach(function (x) { view.note(x[0], x[1], x[2]); });
      if (st.select) S.selected = st.select;
      syncSelection();
      refresh();
      if (step === 0 || step > n) return doActions(sim, st.actions, true, run).then(function () { renderTerm(); });
      return doActions(sim, st.actions, animate !== false, run).then(function () {
        if (run !== S.run) return;
        S.playing = false;
        syncSelection();
        renderControls(); refresh();
      });
    });
  }

  function syncSelection() {
    if (S.selected) {
      var p = S.selected.split("/");
      if (!S.sim.get(p[0], p[1], p[2])) S.selected = null;
    }
    panels.selected = S.selected;
    view.select(S.selected);
  }

  function refresh() {
    if (!S.sim) return;
    view.render(S.sim);
    view.select(S.selected);
    panels.selected = S.selected;    // one source of truth for the selection
    panels.refresh(S.sim);
    renderTerm();
    $("clock").textContent = "cluster time +" + S.sim.t.toFixed(2) + "s";
  }

  // ---------------------------------------------------------------- sidebar + story
  // ---------------------------------------------------------------- playground mode
  function openPlayground() {
    S.run++; S.mode = "pg"; S.lesson = null; S.skip = false;
    view.reset(); view.clearNotes(); view.highlight([]);
    if (location.hash !== "#playground") history.replaceState(null, "", "#playground");
    document.title = "Playground · Kube Lab";
    document.body.classList.add("pg");
    renderNav(); renderControls();
    autoView();          // the playground uses the page you picked last
    KL.pg.open();
  }
  function leavePlayground() {
    if (S.mode !== "pg") return;
    S.mode = "lesson";
    document.body.classList.remove("pg");
    $("story").classList.remove("pg-mode");
  }

  function renderNav() {
    var nav = $("nav");
    nav.innerHTML = "";
    var groups = [];
    LESSONS.forEach(function (l) { if (groups.indexOf(l.group) < 0) groups.push(l.group); });
    groups.forEach(function (g) {
      nav.appendChild(h("div", "nav-group", g));
      LESSONS.filter(function (l) { return l.group === g; }).forEach(function (l) {
        var a = h("a", "nav-item" + (S.lesson === l ? " active" : ""));
        a.href = "#" + l.id;
        a.appendChild(h("span", "nav-name", l.num + ". " + l.name));
        a.appendChild(h("span", "nav-tag", l.tag));
        if (done[l.id]) a.appendChild(h("span", "nav-done", "✓"));
        a.addEventListener("click", function (e) { e.preventDefault(); go(l.id, 0, true); });
        nav.appendChild(a);
      });
    });
    nav.appendChild(h("div", "nav-group", "Practice"));
    var pg = h("a", "nav-item" + (S.mode === "pg" ? " active" : ""));
    pg.href = "#playground";
    pg.appendChild(h("span", "nav-name", "Playground"));
    pg.appendChild(h("span", "nav-tag", "Type kubectl yourself · challenges"));
    pg.addEventListener("click", function (e) { e.preventDefault(); go("playground"); });
    nav.appendChild(pg);
    nav.appendChild(h("div", "nav-group", "Reference"));
    var gl = h("a", "nav-item");
    gl.href = "#";
    gl.appendChild(h("span", "nav-name", "Glossary"));
    gl.appendChild(h("span", "nav-tag", "Key terms in plain words · G"));
    gl.addEventListener("click", function (e) { e.preventDefault(); if (KL.glossary) KL.glossary.open(); });
    nav.appendChild(gl);
    (KL.SOON || []).forEach(function (s) {
      var a = h("div", "nav-item soon");
      a.appendChild(h("span", "nav-name", s[0]));
      a.appendChild(h("span", "nav-tag", s[1]));
      nav.appendChild(a);
    });
    var c = Object.keys(done).filter(function (k) { return LESSONS.some(function (l) { return l.id === k; }); }).length;
    $("progress").textContent = c + " of " + LESSONS.length + " lessons done";
  }

  function para(box, text) {
    [].concat(text || []).forEach(function (p) {
      var el = h("p");
      // `code` spans
      p.split(/(`[^`]+`)/).forEach(function (part) {
        if (/^`[^`]+`$/.test(part)) el.appendChild(h("code", null, part.slice(1, -1)));
        else el.appendChild(document.createTextNode(part));
      });
      box.appendChild(el);
    });
  }
  function codeBlock(box, title, body) {
    var wrap = h("div", "codeblock");
    if (title) wrap.appendChild(h("div", "code-title", title));
    wrap.appendChild(h("pre", null, body));
    box.appendChild(wrap);
  }

  function renderStory() {
    var L = S.lesson, n = L.steps.length, box = $("story");
    box.innerHTML = "";
    var st, meta, title;
    if (S.step === 0) { st = L.overview; meta = "Overview · " + n + " steps"; title = L.name; }
    else if (S.step > n) { st = L.outro; meta = "Summary ✓"; title = st.title; }
    else { st = L.steps[S.step - 1]; meta = "Step " + S.step + " of " + n; title = st.title; }
    storyHead("Lesson " + L.num, L.name, meta);
    box.appendChild(h("h2", null, title));
    para(box, st.text);
    if (st.code) codeBlock(box, st.code[0], st.code[1]);
    if (st.facts && st.facts.length) {
      var dl = h("dl", "facts");
      st.facts.forEach(function (f) { dl.appendChild(h("dt", null, f[0])); dl.appendChild(h("dd", null, f[1])); });
      box.appendChild(dl);
    }
    box.appendChild(h("div", "term", "")).id = "term";
    if (st.tryit) {
      var t = h("div", "tryit");
      t.appendChild(h("div", "tryit-title", "Try it for real (kind on your Mac)"));
      para(t, st.tryit.intro);
      codeBlock(t, null, st.tryit.cmds.join("\n"));
      if (st.tryit.notice) {
        t.appendChild(h("div", "tryit-sub", "What to notice"));
        var ul = h("ul");
        st.tryit.notice.forEach(function (x) { ul.appendChild(h("li", null, x)); });
        t.appendChild(ul);
      }
      box.appendChild(t);
    }
    if (KL.glossary) KL.glossary.link(box);     // dotted terms: hover = definition, click = Glossary
  }

  function renderTerm() {
    var t = $("term");
    if (!t || !S.sim) return;
    var lines = S.sim.out;
    t.hidden = !lines.length && S.mode !== "pg";
    if (t._n === lines.length && t._sim === S.sim) return;
    t._n = lines.length; t._sim = S.sim;
    t.innerHTML = "";
    lines.forEach(function (l) { t.appendChild(h("div", /^\$ /.test(l) ? "cmd" : "", l || " ")); });
    t.scrollTop = t.scrollHeight;
  }

  function renderControls() {
    $("bSpeed").textContent = "Speed: " + SPEEDS[speedIx][1];
    if (S.mode === "pg") return;
    var L = S.lesson, n = L.steps.length;
    $("bPrev").disabled = S.step === 0;
    var next = $("bNext"), ix = LESSONS.indexOf(L);
    next.textContent = S.step === 0 ? "Start ▶" : S.step > n ? (ix < LESSONS.length - 1 ? "Next lesson ▶" : "Back to start") : S.step === n ? "Finish ▶" : "Next ▶";
    next.classList.toggle("ready", !S.playing);
    $("bReplay").disabled = S.step === 0 || S.step > n;
    $("bSpeed").textContent = "Speed: " + SPEEDS[speedIx][1];
    var dots = $("dots");
    dots.innerHTML = "";
    for (var i = 0; i <= n + 1; i++) {
      var d = h("button", "dot" + (i === S.step ? " on" : "") + (i < S.step ? " past" : ""), i === 0 ? "i" : i > n ? "✓" : String(i));
      d.title = i === 0 ? "Overview" : i > n ? "Summary" : L.steps[i - 1].title;
      (function (k) { d.addEventListener("click", function () { go(L.id, k, true); }); })(i);
      dots.appendChild(d);
    }
  }

  function next() {
    var L = S.lesson, n = L.steps.length;
    if (S.step <= n) return go(L.id, S.step + 1, true);
    var ix = LESSONS.indexOf(L);
    go(LESSONS[(ix + 1) % LESSONS.length].id, 0, true);
  }
  function prev() { if (S.step > 0) go(S.lesson.id, S.step - 1, false); }
  function replay() { go(S.lesson.id, S.step, true); }

  function setTheme(t) {
    document.documentElement.dataset.theme = t;
    save("kl-theme", t);
    $("bTheme").textContent = t === "dark" ? "☀︎" : "☾";
    $("bTheme").title = t === "dark" ? "Light mode" : "Dark mode";
  }

  // Bottom panels: drag the grip to resize (saved), double-click to reset, or hide them completely (saved).
  function storyHead(title, hint, meta) { $("storyTitle").textContent = title; $("storyHint").textContent = hint || ""; $("storyMeta").textContent = meta || ""; }
  KL.storyHead = storyHead;

  function initPanels() {
    var main = document.querySelector("main"), grip = $("grip"), btn = $("bPanels"), DEF = 300;
    function apply() {
      var hidden = load("kl-panels-hidden", true), bh = load("kl-bottom-h", DEF) || DEF;
      main.classList.toggle("panels-hidden", hidden);
      main.style.setProperty("--bh", bh + "px");
      btn.textContent = hidden ? "▴ Show details" : "▾ Hide details";
    }
    btn.addEventListener("click", function () { save("kl-panels-hidden", !load("kl-panels-hidden", true)); apply(); });
    grip.addEventListener("dblclick", function () { if (load("kl-panels-hidden", true)) return; save("kl-bottom-h", DEF); apply(); });
    grip.addEventListener("pointerdown", function (e) {
      if (load("kl-panels-hidden", true)) return;
      e.preventDefault();
      try { grip.setPointerCapture(e.pointerId); } catch (x) {}
      grip.classList.add("dragging"); document.body.classList.add("resizing");
      var bottom = main.getBoundingClientRect().bottom - 16;
      function move(ev) {
        var h = Math.round(bottom - ev.clientY - 6);
        h = Math.max(140, Math.min(h, window.innerHeight - 420));
        main.style.setProperty("--bh", h + "px");
        grip._h = h;
      }
      function up() {
        grip.removeEventListener("pointermove", move); grip.removeEventListener("pointerup", up); grip.removeEventListener("pointercancel", up);
        grip.classList.remove("dragging"); document.body.classList.remove("resizing");
        if (grip._h) save("kl-bottom-h", grip._h);
      }
      grip.addEventListener("pointermove", move); grip.addEventListener("pointerup", up); grip.addEventListener("pointercancel", up);
    });
    apply();
  }

  // Drag handles between panels. Each size is saved; double-click a handle (or "Reset layout") restores the default.
  var SPLITS = [
    { id: "splitSide", v: "--side-w", key: "kl-w-side", min: 170, max: function () { return 460; },
      size: function (e) { return e.clientX - document.querySelector(".app").getBoundingClientRect().left; } },
    { id: "splitStory", v: "--story-w", key: "kl-w-story", min: 260, max: function () { return document.querySelector(".stage").getBoundingClientRect().width - 360; },
      size: function (e) { return document.querySelector(".stage").getBoundingClientRect().right - e.clientX - 5; } },
    { id: "splitObj", v: "--obj-w", key: "kl-w-obj", min: 300, max: function () { return document.querySelector(".bottom").getBoundingClientRect().width - 260; },
      size: function (e) { return document.querySelector(".bottom").getBoundingClientRect().right - e.clientX - 5; } },
    { id: "splitList", v: "--list-w", key: "kl-w-list", min: 120, max: function () { return document.querySelector(".obj-grid").getBoundingClientRect().width - 200; },
      size: function (e) { return e.clientX - document.querySelector(".obj-grid").getBoundingClientRect().left - 3; } }
  ];
  function initSplits() {
    var root = document.documentElement.style;
    SPLITS.forEach(function (sp) {
      var el = $(sp.id), saved = load(sp.key, null);
      if (saved) root.setProperty(sp.v, saved + "px");
      el.addEventListener("dblclick", function () { root.removeProperty(sp.v); save(sp.key, null); });
      el.addEventListener("pointerdown", function (e) {
        e.preventDefault();
        try { el.setPointerCapture(e.pointerId); } catch (x) {}
        el.classList.add("dragging"); document.body.classList.add("resizing-x");
        var last = null;
        function move(ev) {
          last = Math.round(Math.max(sp.min, Math.min(sp.size(ev), sp.max())));
          root.setProperty(sp.v, last + "px");
        }
        function up() {
          el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", up); el.removeEventListener("pointercancel", up);
          el.classList.remove("dragging"); document.body.classList.remove("resizing-x");
          if (last) save(sp.key, last);
        }
        el.addEventListener("pointermove", move); el.addEventListener("pointerup", up); el.addEventListener("pointercancel", up);
      });
    });
    $("bLayout").addEventListener("click", function () {
      SPLITS.forEach(function (sp) { root.removeProperty(sp.v); save(sp.key, null); });
      save("kl-bottom-h", null); save("kl-panels-hidden", false);
      document.querySelector("main").style.setProperty("--bh", "300px");
      document.querySelector("main").classList.remove("panels-hidden");
      $("bPanels").textContent = "▾ Hide details";
    });
  }

  function parseHash() {
    var m = /^#([a-z0-9-]+)(?:\/(\d+))?/.exec(location.hash);
    return m ? { id: m[1], step: +(m[2] || 0) } : null;
  }

  KL.init = function () {
    // Lesson 0 (the intro) keeps every other lesson's number the same
    var base = LESSONS[0] && LESSONS[0].id === "intro" ? 0 : 1;
    LESSONS.forEach(function (l, i) { l.num = i + base; });
    view = new KL.View($("scene"), function (key) { pick(key); });
    view.speed = SPEEDS[speedIx][0];
    var page2 = new KL.ObjView($("scene2"), function (key) { pick(key); });
    view.attach(page2);
    // opts.auto = picked by the lesson (not saved as your choice); opts.manual = you clicked a tab
    function setPage(n, opts) {
      opts = opts || {};
      n = n === 2 ? 2 : 1;
      if (opts.manual) { save("kl-page", n); if (S.mode !== "pg") S.viewAuto = false; }
      var hint = $("sceneHint");
      hint.textContent = opts.auto && opts.why ? "Auto · " + opts.why : n === 2 ? "what exists and how it links" : "who talks to whom: requests, etcd writes, watch events";
      hint.classList.toggle("auto", !!(opts.auto && opts.why));
      [].forEach.call(document.querySelectorAll(".pager-b"), function (b) { b.classList.toggle("has-more", !!opts.also && +b.dataset.page !== n); });
      $("bAuto").hidden = S.mode === "pg" || S.viewAuto !== false;
      document.querySelector(".scene-wrap").classList.toggle("page2", n === 2);
      [].forEach.call(document.querySelectorAll(".pager-b"), function (b) { var on = +b.dataset.page === n; b.classList.toggle("on", on); b.setAttribute("aria-selected", on); });
      page2.show(n === 2);
      if (S.sim) refresh();
    }
    [].forEach.call(document.querySelectorAll(".pager-b"), function (b) { b.addEventListener("click", function () { setPage(+b.dataset.page, { manual: true }); }); });
    document.addEventListener("keydown", function (e) {
      if (e.metaKey || e.ctrlKey || e.altKey || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
      if (e.key === "1" || e.key === "2") setPage(+e.key, { manual: true });
    });
    // each lesson screen picks its best page, unless you chose one yourself in this lesson
    autoView = function () {
      if (S.mode === "pg" || !S.lesson) { setPage(load("kl-page", 1)); return; }
      var v = KL.viewFor && KL.viewFor(S.lesson.id, S.step);
      if (S.viewAuto !== false && v) setPage(v.page, { auto: true, why: v.why, also: v.also });
      else setPage(document.querySelector(".scene-wrap").classList.contains("page2") ? 2 : 1, { also: v && v.also });
    };
    $("bAuto").addEventListener("click", function () { S.viewAuto = true; autoView(); });
    setPage(load("kl-page", 1));
    function setLegend(on) {
      save("kl-legend", !!on);
      document.querySelector(".scene-wrap").classList.toggle("show-legend", !!on);
      $("bLegend").textContent = on ? "Legend ▴" : "Legend ▾";
    }
    $("bLegend").addEventListener("click", function () { setLegend(!load("kl-legend", false)); });
    setLegend(load("kl-legend", false));
    panels = new KL.Panels({
      tabs: [].slice.call(document.querySelectorAll(".tab")),
      evBody: $("evBody"), evWrap: $("evWrap"), evCount: $("evCount"),
      apiBody: $("apiBody"), apiWrap: $("apiWrap"), apiCount: $("apiCount"),
      objList: $("objList"), yaml: $("yaml"), yamlHead: $("yamlHead"), hint: $("yhint")
    });
    panels.onSelect = pick;
    function pick(key) { S.selected = key; panels.selected = key; view.select(key); if (S.sim) { panels.renderObjects(S.sim); panels.renderYaml(S.sim); } }
    KL.app = { go: go, state: S, view: view, page2: page2, panels: panels, runQueue: runQueue, refresh: refresh };
    $("pgReset").addEventListener("click", function () { KL.pg.reset(); });
    $("pgWait").addEventListener("click", function () { KL.pg.wait(); });
    $("pgSkip").addEventListener("click", function () { KL.pg.skip(); });

    $("bNext").addEventListener("click", next);
    initPanels();
    initSplits();
    // Restart all lessons: every check mark cleared, back to lesson 1's overview with a fresh cluster.
    $("bRestartAll").addEventListener("click", function () {
      if (!confirm("Restart all lessons? This clears every check mark and goes back to lesson 1.")) return;
      done = {}; save("kl-done", done);
      go(LESSONS[0].id, 0, true);
    });
    $("bPrev").addEventListener("click", prev);
    $("bReplay").addEventListener("click", replay);
    $("bSpeed").addEventListener("click", function () {
      speedIx = (speedIx + 1) % SPEEDS.length; save("kl-speed", speedIx);
      view.speed = SPEEDS[speedIx][0]; renderControls();
    });
    $("bTheme").addEventListener("click", function () { setTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark"); });
    setTheme(document.documentElement.dataset.theme);
    document.addEventListener("keydown", function (e) {
      if (e.metaKey || e.ctrlKey || e.altKey || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName) || S.mode === "pg") return;
      if (e.key === "ArrowRight") { e.preventDefault(); next(); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); prev(); }
      else if (e.key === "r" || e.key === "R") replay();
    });
    window.addEventListener("hashchange", function () {
      var p = parseHash();
      if (p && (!S.lesson || p.id !== S.lesson.id || p.step !== S.step)) go(p.id, p.step, true);
    });
    var p = parseHash();
    go(p ? p.id : LESSONS[0].id, p ? p.step : 0, false);
  };
})();
