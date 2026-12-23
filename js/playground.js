/* Kube Lab · playground.js
 * Free play: a fresh cluster with every controller running and a terminal where you type kubectl.
 * Commands animate like in the lessons. Built-ins: help, clear, reset, ls, cat, sleep, history.
 * Challenges check the cluster state after every command.
 */
(function () {
  "use strict";

  function h(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  // ---------------- sample files (objects + the YAML text `cat` shows)
  var FILES = {}, TEXT = {};
  function file(name, objs, text) { FILES[name] = objs; TEXT[name] = text; }
  KL.pgFiles = function () {
    if (Object.keys(FILES).length) return;
    file("web.yaml", [KL.WEB], KL.WEB_YAML);
    var v2 = clone(KL.WEB); v2.spec.template.spec.containers[0].image = "nginx:1.28";
    file("web-v2.yaml", [v2], KL.WEB_YAML.replace("nginx:1.27", "nginx:1.28"));
    file("api.yaml", [KL.API], [
      "apiVersion: apps/v1", "kind: Deployment", "metadata:", "  name: api", "spec:", "  replicas: 2", "  selector:", "    matchLabels:", "      app: api",
      "  template:", "    metadata:", "      labels:", "        app: api", "    spec:", "      containers:", "      - name: nginx", "        image: nginx:1.27",
      "        resources:", "          requests:", "            cpu: 500m"].join("\n"));
    file("crashy.yaml", [KL.CRASHY], KL.CRASHY_YAML);
    file("client.yaml", [{ apiVersion: "v1", kind: "Pod", metadata: { name: "client", labels: { run: "client" } },
      spec: { containers: [{ name: "client", image: "busybox:1.36", command: ["sleep", "3600"] }] } }],
      ["apiVersion: v1", "kind: Pod", "metadata:", "  name: client", "  labels:", "    run: client", "spec:", "  containers:", "  - name: client",
        "    image: busybox:1.36", "    command: [\"sleep\", \"3600\"]"].join("\n"));
    file("liveness-exec.yaml", [KL.LIVE], KL.LIVE_YAML);
    file("memory-demo-2.yaml", [KL.MEM], KL.MEM_YAML);
    file("web-svc.yaml", [{ apiVersion: "v1", kind: "Service", metadata: { name: "web", labels: { app: "web" } },
      spec: { selector: { app: "web" }, ports: [{ port: 80, targetPort: 80 }] } }],
      ["apiVersion: v1", "kind: Service", "metadata:", "  name: web", "spec:", "  selector:", "    app: web", "  ports:", "  - port: 80", "    targetPort: 80"].join("\n"));
    file("app.yaml", [KL.APP], KL.APP_YAML);
    file("worker.yaml", [KL.WORKER], KL.WORKER_YAML);
    file("echo-api.yaml", KL.ECHO_API, KL.ECHO_YAML);
    file("ingress.yaml", [KL.ING], KL.ING_YAML);
    file("php-apache.yaml", KL.PHP, KL.PHP_YAML);
    file("pvc.yaml", [KL.PVC], KL.PVC_YAML);
    file("notes.yaml", [KL.NOTES], KL.NOTES_YAML);
    file("deny.yaml", [KL.NP.DENY[0]], KL.NP.DENY[1]);
    file("allow.yaml", [KL.NP.ALLOW[0]], KL.NP.ALLOW[1]);
    file("egress-deny.yaml", [KL.NP.EG_DENY[0]], KL.NP.EG_DENY[1]);
    file("egress.yaml", [KL.NP.EG_FIX[0]], KL.NP.EG_FIX[1]);
    // add-on manifests: `apply -f` installs them (kubectl matches the file name)
    TEXT["deploy-ingress-nginx.yaml"] = "# ingress-nginx for kind (https://kind.sigs.k8s.io/examples/ingress/deploy-ingress-nginx.yaml)\n# 15 objects: Namespace ingress-nginx, RBAC, Services, Deployment ingress-nginx-controller, IngressClass nginx …\n# apply -f deploy-ingress-nginx.yaml";
    TEXT["components.yaml"] = "# metrics-server (https://github.com/kubernetes-sigs/metrics-server/releases/latest/download/components.yaml)\n# 9 objects: RBAC, Service, Deployment metrics-server (kube-system, with --kubelet-insecure-tls for kind), APIService v1beta1.metrics.k8s.io\n# apply -f components.yaml";
  };

  // ---------------- challenges
  function img(d) { return d.spec.template.spec.containers[0].image; }
  function ran(S, re) { return (S.pgRan || []).some(function (c) { return re.test(c); }); }
  var CHALLENGES = [
    { title: "Run 4 copies of nginx:1.27 in a Deployment called hello",
      hint: ["create deployment hello --image=nginx:1.27 --replicas=4"],
      check: function (sim) { var d = sim.get("Deployment", "default", "hello"); return d && d.spec.replicas === 4 && (d.status.readyReplicas || 0) === 4 && img(d) === "nginx:1.27"; } },
    { title: "See which node each hello pod landed on",
      hint: ["get pods -o wide"],
      check: function (sim, S) { return sim.get("Deployment", "default", "hello") && ran(S, /^get (po|pod|pods)\b.*-o wide/); } },
    { title: "Put a Service in front of hello and call it from another pod",
      hint: ["expose deployment hello --port=80", "run client --image=busybox:1.36 --command -- sleep 3600", "exec client -- wget -qO- http://hello"],
      check: function (sim) { return sim.flags && sim.flags["http:hello"] > 0; } },
    { title: "Update hello to nginx:1.28 without downtime, then check the rollout",
      hint: ["set image deployment/hello nginx=nginx:1.28", "rollout status deployment/hello"],
      check: function (sim, S) { var d = sim.get("Deployment", "default", "hello"); var s = d && d.status;
        return d && img(d) === "nginx:1.28" && s.updatedReplicas === d.spec.replicas && s.readyReplicas === d.spec.replicas && s.replicas === d.spec.replicas && ran(S, /^rollout status/); } },
    { title: "Make a Deployment crash-loop and find its exit code with describe",
      hint: ["apply -f crashy.yaml", "sleep 30", "get pods", "describe pod <the crashy pod>   (look for Last State → Exit Code)"],
      check: function (sim, S) { return sim.list("Pod", "default").some(function (p) { var c = (p.status.containerStatuses || [])[0]; return c && c.lastState; }) && ran(S, /^describe (po|pod|pods)\b/); } },
    { title: "Drain kind-worker without hello going below its replica count",
      hint: ["drain kind-worker --ignore-daemonsets", "   (complains about a pod with no controller? that's client: add --force, or delete it)", "get pods -o wide", "uncordon kind-worker"],
      check: function (sim) { var n = sim.get("Node", "", "kind-worker"), d = sim.get("Deployment", "default", "hello");
        return n && n.spec.unschedulable && d && (d.status.readyReplicas || 0) >= d.spec.replicas &&
          !sim.list("Pod", "default").some(function (p) { return p.spec.nodeName === "kind-worker"; }); } },
    { title: "Give a pod a setting from a ConfigMap and a password from a Secret, and read them inside it",
      hint: ["create configmap app-config --from-literal=COLOR=blue --from-literal=MODE=production", "create secret generic db-pass --from-literal=password=s3cr3t",
        "apply -f app.yaml", "get pods", "exec <an app pod> -- printenv COLOR DB_PASSWORD"],
      check: function (sim, S) {
        return ran(S, /^exec .* -- (env|printenv)\b/) && sim.list("Pod", "default").some(function (p) {
          var r = KL.refsOf(p).env; return p._stage === "running" && p._env && r.some(function (e) { return e.kind === "ConfigMap"; }) && r.some(function (e) { return e.kind === "Secret"; });
        });
      } },
    { title: "Reach a Deployment from your Mac through an Ingress (curl localhost)",
      hint: ["apply -f deploy-ingress-nginx.yaml", "apply -f web.yaml", "expose deployment web --port=80", "apply -f echo-api.yaml", "apply -f ingress.yaml",
        "get ingress   (wait for ADDRESS localhost)", "curl localhost/", "curl localhost/api"],
      check: function (sim) { return sim.flags && sim.flags["curl:200"] > 0; } },
    { title: "Make an HPA scale php-apache up under load",
      hint: ["apply -f components.yaml", "apply -f php-apache.yaml", "autoscale deployment php-apache --cpu-percent=50 --min=1 --max=10", "sleep 30",
        "run load-generator --image=busybox:1.28 --restart=Never -- /bin/sh -c \"while sleep 0.01; do wget -q -O- http://php-apache; done\"",
        "sleep 60", "get hpa", "   (then: delete pod load-generator, sleep 330, get hpa)"],
      check: function (sim) { return sim.flags && sim.flags["hpa:up:php-apache"]; } },
    { title: "Keep a file through a pod restart: write it to a PVC, delete the pod, read it back",
      hint: ["apply -f pvc.yaml", "apply -f notes.yaml", "get pvc,pv   (Bound once the pod needs it)", "exec <the notes pod> -- sh -c 'echo hi > /data/msg.txt'",
        "delete pod <the notes pod>", "exec <the new notes pod> -- cat /data/msg.txt"],
      check: function (sim) { return sim.flags && sim.flags["pvc:survived"]; } },
    { title: "Lock web down so only pods labelled access=true can reach it, and prove both sides",
      hint: ["apply -f web.yaml", "expose deployment web --port=80", "run client --image=busybox:1.36 --command -- sleep 3600", "apply -f deny.yaml", "apply -f allow.yaml",
        "exec client -- wget -qO- --timeout=2 http://web   (times out)", "label pod client access=true", "exec client -- wget -qO- --timeout=2 http://web   (works)"],
      check: function (sim) { return sim.flags && sim.flags["blocked:web"] && sim.flags["http:web"] > 0 && sim.list("NetworkPolicy", "default").length > 0; } }
  ];

  // ---------------- terminal state
  var VERBS = ["get", "describe", "apply", "create", "delete", "scale", "set", "rollout", "expose", "run", "logs", "exec", "explain", "cordon", "uncordon", "drain", "patch", "top", "autoscale", "label"];
  var BUILTINS = ["help", "clear", "reset", "ls", "cat", "sleep", "history", "docker", "curl"];
  var RESOURCES = ["pods", "deployments", "replicasets", "services", "endpointslices", "nodes", "events", "configmaps", "secrets", "ingresses", "ingressclasses", "hpa", "all"];
  var HELP = [
    "Kube Lab playground. Type kubectl commands (the word kubectl is optional).",
    "",
    "  get <type> [name] [-o wide|yaml] [-l app=web]   types: pods deploy rs svc endpointslices nodes events cm secrets ingress hpa pvc pv sc netpol all",
    "  describe <type> <name>          create deployment NAME --image=IMG [--replicas=N] [-- CMD …]",
    "  apply -f <file>   delete -f <file>   delete <type> <name>   scale deployment NAME --replicas=N",
    "  set image deployment/NAME CONTAINER=IMG     set resources deployment NAME --requests=cpu=500m",
    "  rollout status|history|undo deployment/NAME   expose deployment NAME --port=80",
    "  run NAME --image=IMG --command -- CMD …    logs POD [--previous]    exec POD -- wget -qO- http://SVC",
    "  cordon|uncordon NODE    drain NODE --ignore-daemonsets [--force]    explain pod.spec.nodeName",
    "  create configmap NAME --from-literal=K=V …   create secret generic NAME --from-literal=K=V …",
    "  patch configmap NAME -p '{\"data\":{\"K\":\"V\"}}'   rollout restart deployment/NAME   exec POD -- env | printenv K | cat FILE | ls DIR",
    "  top pods|nodes (needs metrics-server: apply -f components.yaml)   autoscale deployment NAME --cpu-percent=50 --min=1 --max=10",
    "  Ingress: apply -f deploy-ingress-nginx.yaml, then curl localhost/PATH from your Mac (built-in curl)",
    "  Storage: apply -f pvc.yaml + notes.yaml, exec POD -- sh -c 'echo hi > /data/f', delete the pod, cat it from the new one",
    "  NetworkPolicy: apply -f deny.yaml / allow.yaml / egress-deny.yaml / egress.yaml   label pod NAME k=v [--overwrite]   get pods --show-labels",
    "",
    "  Built-ins: ls, cat <file>, sleep <seconds>, clear, reset, history.  ↑/↓ history, Tab completes.",
    "  Break a node: docker stop kind-worker2  (NotReady after ~40s, pods evicted after 300s: try sleep 300)  ·  docker start kind-worker2",
    "  Fun images: an image tag ending in :1.99 doesn't exist; a command with `exit 1` crashes.",
    "  Load: a pod whose command loops `wget http://SVC` adds CPU load to SVC's pods (see php-apache.yaml + the HPA challenge)."
  ];

  function untilFor(cmd) { return /^(get|describe|logs|explain|top|rollout (status|history))\b/.test(cmd) ? 0 : 30; }

  var app, S, histIx = -1, draft = "";

  function save(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  function load(k, d) { try { var v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } }

  function newSim() {
    var sim = KL.makeCluster(11);
    sim.flags = {};
    S.pgRan = []; S.pgDone = {};
    return sim;
  }

  function open() {
    app = KL.app; S = app.state;
    KL.pgFiles();
    if (!S.pgSim) S.pgSim = newSim();
    S.sim = S.pgSim;
    S.pgHist = S.pgHist || load("kl-pg-history", []);
    renderPanel();
    app.refresh();
    var i = document.getElementById("pgIn");
    if (i) i.focus();
  }

  function renderPanel() {
    var box = document.getElementById("story");
    box.innerHTML = "";
    box.classList.add("pg-mode");
    KL.storyHead("Playground", "type kubectl yourself", "");
    box.appendChild(h("h2", null, "Your cluster, your commands"));
    var intro = h("p", "pg-intro");
    intro.innerHTML = "A fresh kind cluster with every controller running. Type a command below (try <code>help</code>, or <code>ls</code> for sample files) and watch the cluster react.";
    box.appendChild(intro);
    var term = h("div", "term pg-term"); term.id = "term";
    box.appendChild(term);
    var form = h("form", "pg-input");
    form.appendChild(h("span", "pg-prompt", "$ kubectl"));
    var inp = h("input"); inp.id = "pgIn"; inp.autocomplete = "off"; inp.spellcheck = false; inp.setAttribute("autocapitalize", "off");
    inp.placeholder = "get pods -o wide";
    form.appendChild(inp);
    box.appendChild(form);
    var chips = h("div", "pg-chips");
    ["help", "ls", "get all", "get pods -o wide", "get events"].forEach(function (c) {
      var b = h("button", "chip", c); b.type = "button";
      b.addEventListener("click", function () { if (!S.pgBusy) { inp.value = c; inp.focus(); } });
      chips.appendChild(b);
    });
    box.appendChild(chips);
    var ch = h("div", "pg-ch"); ch.id = "pgCh";
    box.appendChild(ch);
    renderChallenges();

    form.addEventListener("submit", function (e) { e.preventDefault(); if (S.pgBusy) return; var v = inp.value; inp.value = ""; histIx = -1; run(v); });
    inp.addEventListener("keydown", function (e) {
      var hs = S.pgHist;
      if (e.key === "ArrowUp") { e.preventDefault(); if (!hs.length) return; if (histIx < 0) { draft = inp.value; histIx = hs.length; } histIx = Math.max(0, histIx - 1); inp.value = hs[histIx]; }
      else if (e.key === "ArrowDown") { e.preventDefault(); if (histIx < 0) return; histIx++; if (histIx >= hs.length) { histIx = -1; inp.value = draft; } else inp.value = hs[histIx]; }
      else if (e.key === "Tab") { e.preventDefault(); inp.value = complete(inp.value); }
      e.stopPropagation();
    });
  }

  function renderChallenges() {
    var box = document.getElementById("pgCh");
    if (!box) return;
    box.innerHTML = "";
    var n = CHALLENGES.filter(function (c, i) { return S.pgDone[i]; }).length;
    box.appendChild(h("div", "pg-ch-title", "Challenges · " + n + " of " + CHALLENGES.length + " done"));
    CHALLENGES.forEach(function (c, i) {
      var row = h("div", "pg-ch-row" + (S.pgDone[i] ? " done" : ""));
      row.appendChild(h("span", "pg-ch-mark", S.pgDone[i] ? "✓" : String(i + 1)));
      var body = h("div", "pg-ch-body");
      body.appendChild(h("div", null, c.title));
      var d = h("details", "pg-hint");
      d.appendChild(h("summary", null, "hint"));
      d.appendChild(h("pre", null, c.hint.join("\n")));
      body.appendChild(d);
      row.appendChild(body);
      box.appendChild(row);
    });
  }

  function checkChallenges() {
    CHALLENGES.forEach(function (c, i) { if (!S.pgDone[i] && c.check(S.pgSim, S)) S.pgDone[i] = true; });
    renderChallenges();
  }

  function busy(on) {
    S.pgBusy = on;
    var i = document.getElementById("pgIn");
    if (i) { i.disabled = on; if (!on) i.focus(); }
    document.getElementById("pgSkip").disabled = !on;
    document.getElementById("pgWait").disabled = on;
    document.getElementById("pgReset").disabled = on;
  }

  function run(line) {
    line = line.trim();
    if (!line) return;
    var sim = S.pgSim;
    if (S.pgHist[S.pgHist.length - 1] !== line) { S.pgHist.push(line); if (S.pgHist.length > 200) S.pgHist.shift(); save("kl-pg-history", S.pgHist); }
    var body = line.replace(/^(kubectl|k)\s+/, "").trim(), word = body.split(/\s+/)[0];
    S.pgRan.push(body);
    if (word === "help") { sim.print(["$ help"].concat(HELP)); return done(); }
    if (word === "clear") { sim.out = []; return done(); }
    if (word === "reset") { S.pgSim = S.sim = newSim(); app.view.reset(); renderChallenges(); app.refresh(); return; }
    if (word === "ls") { sim.print(["$ ls", Object.keys(TEXT).join("   ")]); return done(); }
    if (word === "history") { sim.print(["$ history"].concat(S.pgHist.slice(-20).map(function (c, i) { return "  " + (i + 1) + "  " + c; }))); return done(); }
    if (word === "cat") {
      var f = body.split(/\s+/)[1];
      sim.print(["$ " + body].concat(TEXT[f] ? TEXT[f].split("\n") : ["cat: " + (f || "") + ": No such file (try ls)"]));
      return done();
    }
    if (word === "curl") { KL.curl(sim, body.replace(/^curl\s*/, "")); return animate(sim, 0, false); }
    if (word === "docker") { KL.docker(sim, body.replace(/^docker\s+/, "")); return animate(sim, 30, false); }
    if (word === "sleep" || word === "wait") {
      var secs = Math.max(1, Math.min(600, parseInt(body.split(/\s+/)[1], 10) || 30));
      sim.print("$ sleep " + secs + "   (cluster time moves on " + secs + "s)");
      return animate(sim, secs, true);
    }
    KL.kubectl.exec(sim, body, { files: FILES });
    animate(sim, untilFor(body), false);
  }

  function animate(sim, until, isSleep) {
    var start = sim.t, run = ++S.run;
    busy(true);
    S.skip = false;
    app.refresh();
    app.runQueue(sim, true, run, start + until).then(function () {
      if (run !== S.run) return;
      if (isSleep && sim.t < start + until) sim.t = start + until;   // time passes even if nothing happens
      S.skip = false;
      busy(false);
      done();
    });
  }

  function done() { app.refresh(); checkChallenges(); }

  // ---------------- Tab completion
  function names(sim, kind) {
    return sim.list(kind, kind === "Node" ? null : "default").map(function (o) { return o.metadata.name; });
  }
  function complete(val) {
    var sim = S.pgSim, pre = (/^(kubectl|k)\s+/.exec(val) || [""])[0], body = val.slice(pre.length);
    var toks = body.split(/\s+/), last = toks[toks.length - 1], verb = toks[0], cands = [];
    if (toks.length === 1) cands = VERBS.concat(BUILTINS);
    else if (toks[toks.length - 2] === "-f" || verb === "cat") cands = Object.keys(TEXT);
    else if (verb === "curl") cands = ["localhost/", "localhost/api"];
    else if (verb === "top" && toks.length === 2) cands = ["pods", "nodes"];
    else if (verb === "patch" && toks.length === 2) cands = ["configmap", "secret", "deployment"];
    else if (verb === "patch" && toks.length === 3) { var pk = KL.kubectl.KINDS[toks[1]]; cands = pk ? names(sim, pk) : []; }
    else if (verb === "create" && toks.length === 2) cands = ["deployment", "configmap", "secret"];
    else if (verb === "create" && toks[1] === "secret" && toks.length === 3) cands = ["generic"];
    else if (verb === "autoscale") cands = names(sim, "Deployment").map(function (n) { return "deployment/" + n; }).concat(names(sim, "Deployment"));
    else if (["cordon", "uncordon", "drain"].indexOf(verb) >= 0) cands = names(sim, "Node");
    else if (verb === "docker") cands = toks.length === 2 ? ["stop", "start"] : KL.WORKERS;
    else if (verb === "logs" || verb === "exec") cands = names(sim, "Pod");
    else if (verb === "rollout" && toks.length === 2) cands = ["status", "history", "undo", "restart"];
    else if (verb === "rollout" || (verb === "set" && toks.length === 3) || verb === "expose" || verb === "scale") cands = names(sim, "Deployment").map(function (n) { return "deployment/" + n; }).concat(names(sim, "Deployment"));
    else if (verb === "set" && toks.length === 2) cands = ["image", "resources"];
    else if (["get", "describe", "delete", "explain"].indexOf(verb) >= 0 && toks.length === 2) cands = RESOURCES;
    else if (["get", "describe", "delete"].indexOf(verb) >= 0 && toks.length === 3) { var k = KL.kubectl.KINDS[toks[1]]; cands = k ? names(sim, k) : []; }
    var m = cands.filter(function (c) { return c.indexOf(last) === 0; });
    if (!m.length) return val;
    var common = m.reduce(function (a, b) { var i = 0; while (i < a.length && a[i] === b[i]) i++; return a.slice(0, i); });
    if (m.length > 1 && common === last) { sim.print(m.join("   ")); app.refresh(); return val; }
    toks[toks.length - 1] = common + (m.length === 1 ? " " : "");
    return pre + toks.join(" ");
  }

  KL.pg = {
    open: open,
    run: function (line) { if (!S.pgBusy) run(line); },
    skip: function () { if (S.pgBusy) { S.skip = true; app.view.reset(); } },
    wait: function () { if (!S.pgBusy) run("sleep 30"); },
    reset: function () { if (!S.pgBusy) run("reset"); },
    challenges: CHALLENGES,
    files: function () { KL.pgFiles(); return FILES; }
  };
})();
