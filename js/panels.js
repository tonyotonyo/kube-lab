/* Kube Lab · panels.js
 * Bottom panels: Events / API calls (tabs), the object tree, and the YAML view with field explanations.
 */
(function () {
  "use strict";
  function h(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function t2(t) { return "+" + t.toFixed(2) + "s"; }

  function Panels(opts) {
    this.el = opts;               // { evBody, apiBody, tabs, objList, yaml, yamlHead, hint, evWrap, apiWrap }
    this.tab = "events";
    this.selected = null;
    this.prevLines = {};
    this.onSelect = null;
    var self = this;
    opts.tabs.forEach(function (b) {
      b.addEventListener("click", function () { self.tab = b.getAttribute("data-tab"); self.syncTabs(); });
    });
    opts.yaml.addEventListener("mouseover", function (e) {
      var l = e.target.closest(".yl");
      if (l) self.hint(l._doc, l._path);
    });
    opts.yaml.addEventListener("mouseleave", function () { self.hint(null); });
    this.syncTabs();
  }

  Panels.prototype.syncTabs = function () {
    var self = this;
    this.el.tabs.forEach(function (b) { b.classList.toggle("on", b.getAttribute("data-tab") === self.tab); });
    this.el.evWrap.hidden = this.tab !== "events";
    this.el.apiWrap.hidden = this.tab !== "api";
  };

  Panels.prototype.refresh = function (sim) {
    this.renderEvents(sim);
    this.renderApi(sim);
    this.renderObjects(sim);
    this.renderYaml(sim);
  };

  function stick(wrap) { return wrap.scrollHeight - wrap.scrollTop - wrap.clientHeight < 30; }

  Panels.prototype.renderEvents = function (sim) {
    var body = this.el.evBody, wrap = this.el.evWrap, atBottom = stick(wrap);
    if (body.childElementCount === sim.events.length && this._evSim === sim) return;
    this._evSim = sim;
    body.innerHTML = "";
    sim.events.forEach(function (e) {
      var tr = h("tr", e.type === "Warning" ? "warn" : "");
      tr.appendChild(h("td", "num", t2(e.t)));
      var rc = h("td", "reason", (e.type === "Warning" ? "⚠ " : "") + e.reason);
      rc.appendChild(h("small", null, e.source));
      tr.appendChild(rc);
      var oc = h("td", "evobj", e.object); oc.title = e.object;
      tr.appendChild(oc);
      tr.appendChild(h("td", "msg", e.message));
      body.appendChild(tr);
    });
    this.el.evCount.textContent = sim.events.length ? "(" + sim.events.length + ")" : "";
    if (atBottom || true) wrap.scrollTop = wrap.scrollHeight;
  };

  Panels.prototype.renderApi = function (sim) {
    var body = this.el.apiBody, wrap = this.el.apiWrap;
    if (body.childElementCount === sim.apilog.length && this._apiSim === sim) return;
    this._apiSim = sim;
    body.innerHTML = "";
    sim.apilog.forEach(function (l) {
      var tr = h("tr", l.verb === "WATCH" ? "watch" : "");
      tr.appendChild(h("td", "num", t2(l.t)));
      tr.appendChild(h("td", null, l.who));
      tr.appendChild(h("td", "verb v-" + l.verb.toLowerCase(), l.verb === "WATCH" ? "← WATCH" : l.verb));
      tr.appendChild(h("td", "msg", l.path));
      tr.appendChild(h("td", "num", String(l.code)));
      body.appendChild(tr);
    });
    this.el.apiCount.textContent = sim.apilog.length ? "(" + sim.apilog.length + ")" : "";
    wrap.scrollTop = wrap.scrollHeight;
  };

  // Tree: Deployments → ReplicaSets → Pods, then Nodes.
  Panels.prototype.renderObjects = function (sim) {
    var self = this, box = this.el.objList, owner = KL.simutil.owner;
    box.innerHTML = "";
    function row(obj, depth, label, status) {
      var key = obj.kind + "/" + (obj.metadata.namespace || "") + "/" + obj.metadata.name;
      var r = h("div", "obj d" + depth + (self.selected === key ? " sel" : ""));
      r.appendChild(h("span", "obj-kind", label));
      r.appendChild(h("span", "obj-name", obj.metadata.name));
      if (status) r.appendChild(h("span", "obj-st " + (/^Running|^Ready|^Bound|^(\d+)\/\1\b/.test(status) ? "ok" : /BackOff|Err|Error|Pending|Terminating/.test(status) ? "bad" : ""), status));
      r.addEventListener("click", function () { self.select(key); });
      box.appendChild(r);
    }
    var pods = sim.list("Pod", "default"), rss = sim.list("ReplicaSet", "default"), shown = {};
    sim.list("Deployment", "default").forEach(function (d) {
      row(d, 0, "deploy", ((d.status && d.status.readyReplicas) || 0) + "/" + d.spec.replicas);
      rss.filter(function (r) { var o = owner(r); return o && o.uid === d.metadata.uid; }).forEach(function (r) {
        shown[r.metadata.uid] = 1;
        row(r, 1, "rs", (r.status.readyReplicas || 0) + "/" + r.spec.replicas);
        pods.filter(function (p) { var o = owner(p); return o && o.uid === r.metadata.uid; }).forEach(function (p) {
          shown[p.metadata.uid] = 1;
          row(p, 2, "pod", KL.podStatus(p));
        });
      });
    });
    rss.forEach(function (r) { if (!shown[r.metadata.uid]) row(r, 0, "rs", (r.status.readyReplicas || 0) + "/" + r.spec.replicas); });
    pods.forEach(function (p) { if (!shown[p.metadata.uid]) row(p, 0, "pod", KL.podStatus(p)); });
    var svcs = sim.list("Service", "default");
    if (svcs.length) box.appendChild(h("div", "obj-sep", "Services"));
    svcs.forEach(function (s) {
      row(s, 0, "svc", s.spec.clusterIP);
      sim.list("EndpointSlice", "default").filter(function (e) { var o = owner(e); return o && o.uid === s.metadata.uid; }).forEach(function (e) {
        var ready = e.endpoints.filter(function (x) { return x.conditions.ready; }).length;
        row(e, 1, "eps", ready + "/" + e.endpoints.length + " ready");
      });
    });
    sim.list("Ingress", "default").forEach(function (i, ix) {
      if (!ix && !svcs.length) box.appendChild(h("div", "obj-sep", "Services"));
      var lb = ((i.status.loadBalancer || {}).ingress || [])[0];
      row(i, 0, "ing", lb ? lb.hostname || lb.ip : "no address");
    });
    var cms = sim.list("ConfigMap", "default").filter(function (c) { return c.metadata.name !== "kube-root-ca.crt"; }), secs = sim.list("Secret", "default");
    if (cms.length || secs.length) box.appendChild(h("div", "obj-sep", "Config"));
    cms.forEach(function (c) { row(c, 0, "cm", Object.keys(c.data || {}).length + " keys"); });
    secs.forEach(function (c) { row(c, 0, "secret", Object.keys(c.data || {}).length + " keys"); });
    var hpas = sim.list("HorizontalPodAutoscaler", "default");
    if (hpas.length) box.appendChild(h("div", "obj-sep", "Autoscalers"));
    hpas.forEach(function (x) {
      var cur = ((x.status.currentMetrics || [])[0] || {}).resource, u = cur ? cur.current.averageUtilization + "%" : "?";
      row(x, 0, "hpa", "cpu " + u + "/" + KL.hpaUtil.cpuTarget(x) + "% · " + (x.status.currentReplicas || 0) + " pods");
    });
    var pvcs = sim.list("PersistentVolumeClaim", "default"), pvs = sim.list("PersistentVolume");
    if (pvcs.length || pvs.length) {
      box.appendChild(h("div", "obj-sep", "Storage"));
      pvcs.forEach(function (c) { row(c, 0, "pvc", c.metadata.deletionTimestamp ? "Terminating" : c.status.phase); });
      pvs.forEach(function (v) { row(v, 1, "pv", v.status.phase + (v.spec.claimRef ? " · " + v.spec.claimRef.name : "")); });
      sim.list("StorageClass").forEach(function (c) { row(c, 0, "sc", c.volumeBindingMode); });
    }
    var nps = sim.list("NetworkPolicy", "default");
    if (nps.length) {
      box.appendChild(h("div", "obj-sep", "Network policies"));
      nps.forEach(function (n) { var m = (n.spec.podSelector || {}).matchLabels || {}, k = Object.keys(m); row(n, 0, "netpol", k.length ? k.map(function (x) { return x + "=" + m[x]; }).join(",") : "all pods"); });
    }
    box.appendChild(h("div", "obj-sep", "Nodes"));
    sim.list("Node").forEach(function (n) {
      var ready = n.status.conditions.filter(function (c) { return c.type === "Ready"; })[0];
      row(n, 0, "node", ready && ready.status === "True" ? (n.spec.unschedulable ? "Ready, cordoned" : "Ready") : "NotReady");
    });
  };

  Panels.prototype.select = function (key) {
    this.selected = key;
    if (this.onSelect) this.onSelect(key);
  };

  Panels.prototype.renderYaml = function (sim) {
    var box = this.el.yaml, head = this.el.yamlHead, key = this.selected;
    var parts = key ? key.split("/") : [], obj = key ? sim.get(parts[0], parts[1], parts[2]) : null;
    box.innerHTML = "";
    if (!obj) {
      head.textContent = "";
      box.appendChild(h("div", "empty", "Click an object in the list (or a pod in the picture) to see its YAML."));
      this.hint(null);
      return;
    }
    head.textContent = "kubectl get " + obj.kind.toLowerCase() + " " + obj.metadata.name + (obj.metadata.namespace && obj.metadata.namespace !== "default" ? " -n " + obj.metadata.namespace : "") + " -o yaml";
    var lines = KL.yaml.lines(obj), uid = obj.metadata.uid, rv = obj.metadata.resourceVersion;
    var st = this.prevLines[uid], now = {}, chg = {};
    var fresh = !st || st.rv !== rv;
    var frag = document.createDocumentFragment();
    var section = null;
    lines.forEach(function (l) {
      var top = l.path.split(".")[0];
      if (l.ind === 0) section = top;
      var d = h("div", "yl" + (section === "status" ? " ys" : section === "spec" ? " yp" : ""));
      var m = /^(\s*(?:- )?)([^:]+:)?(.*)$/.exec(l.str);
      d.appendChild(document.createTextNode(m[1]));
      if (m[2]) d.appendChild(h("span", "yk", m[2]));
      if (m[3]) d.appendChild(h("span", "yv", m[3]));
      var sig = l.path + "=" + l.str;
      now[sig] = 1;
      // Yellow = changed by the most recent write to this object (kept until the next write).
      var changed = fresh ? (st && !st.sigs[sig] && l.path !== "metadata.resourceVersion") : st.chg[sig];
      if (changed) { d.classList.add("chg"); chg[sig] = 1; }
      d._doc = KL.yaml.doc(obj.kind, l.path);
      d._path = l.path;
      if (d._doc) d.classList.add("has-doc");
      frag.appendChild(d);
    });
    box.appendChild(frag);
    if (fresh) this.prevLines[uid] = { rv: rv, sigs: now, chg: chg };
  };

  Panels.prototype.hint = function (doc, path) {
    var el = this.el.hint;
    el.innerHTML = "";
    if (!path) { el.appendChild(h("span", "muted", "Hover a line to see what the field means. Blue = spec (what you want), green = status (what is happening). Yellow = just changed.")); return; }
    el.appendChild(h("b", null, path));
    el.appendChild(document.createTextNode(doc ? "  " + doc : ""));
    if (!doc) el.appendChild(h("span", "muted", "  (no note for this field)"));
  };

  KL.Panels = Panels;
})();
