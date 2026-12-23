/* Kube Lab · netpol.js
 * NetworkPolicy, enforced the way kind's CNI (kindnet, with kube-network-policies) does it:
 *   - A pod selected by a policy with policyTypes Ingress only accepts traffic some ingress rule allows (same for Egress).
 *   - Pods no policy selects accept everything. Rules only allow; there are no deny rules. Several policies add up.
 *   - Blocked packets are dropped (no reply), so clients time out.
 * Checked when a connection is made (wget from a pod, curl through the Ingress controller).
 * Based on kubernetes.io "Network Policies" and the "Declare Network Policy" task.
 */
(function () {
  "use strict";
  var match = function (sel, labels) {
    if (!sel) return true;
    var m = sel.matchLabels || {};
    return Object.keys(m).every(function (k) { return labels && labels[k] === m[k]; });
  };
  function nsLabels(ns) { return { "kubernetes.io/metadata.name": ns }; }
  function ipToInt(ip) { return ip.split(".").reduce(function (a, b) { return (a << 8) + (+b); }, 0) >>> 0; }
  function inCidr(ip, cidr) {
    if (!ip) return false;
    var p = cidr.split("/"), bits = +(p[1] || 32), mask = bits ? (~0 << (32 - bits)) >>> 0 : 0;
    return (ipToInt(ip) & mask) === (ipToInt(p[0]) & mask);
  }
  // does `peer` (one entry of from/to) match pod `other`, for a policy in namespace `ns`?
  function peerMatches(peer, other, ns) {
    if (peer.ipBlock) {
      var ip = other.status && other.status.podIP;
      return inCidr(ip, peer.ipBlock.cidr) && !(peer.ipBlock.except || []).some(function (c) { return inCidr(ip, c); });
    }
    var nsOk = peer.namespaceSelector ? match(peer.namespaceSelector, nsLabels(other.metadata.namespace)) : other.metadata.namespace === ns;
    var podOk = peer.podSelector ? match(peer.podSelector, other.metadata.labels) : true;
    return nsOk && podOk;
  }
  function portMatches(ports, port, proto) {
    if (!ports || !ports.length) return true;
    return ports.some(function (p) { return (p.protocol || "TCP") === proto && (p.port == null || +p.port === +port); });
  }
  function policiesFor(sim, pod, type) {
    return sim.list("NetworkPolicy", pod.metadata.namespace).filter(function (np) {
      return (np.spec.policyTypes || ["Ingress"]).indexOf(type) >= 0 && match(np.spec.podSelector, pod.metadata.labels);
    });
  }
  // one direction: does pod `me` (selected side) allow traffic with `other`?
  function side(sim, me, other, port, proto, type) {
    var pols = policiesFor(sim, me, type);
    if (!pols.length) return { ok: true };
    var key = type === "Ingress" ? "ingress" : "egress", peerKey = type === "Ingress" ? "from" : "to";
    var ok = pols.some(function (np) {
      return (np.spec[key] || []).some(function (rule) {
        var peers = rule[peerKey];
        var who = !peers || !peers.length || peers.some(function (pe) { return peerMatches(pe, other, np.metadata.namespace); });
        return who && portMatches(rule.ports, port, proto);
      });
    });
    return ok ? { ok: true } : { ok: false, dir: type, pod: me, policies: pols.map(function (np) { return np.metadata.name; }) };
  }
  // src → dst on port/proto: egress of the source, then ingress of the destination
  KL.netAllowed = function (sim, src, dst, port, proto) {
    proto = proto || "TCP";
    var e = side(sim, src, dst, port, proto, "Egress");
    if (!e.ok) return e;
    return side(sim, dst, src, port, proto, "Ingress");
  };
  KL.netWhy = function (r) {
    return (r.dir === "Egress" ? "egress from " : "ingress to ") + r.pod.metadata.name.split("-").slice(-1)[0] + " not allowed (" + r.policies.join(", ") + ")";
  };
  KL.netpolSelects = function (sim, pod) {
    return sim.list("NetworkPolicy", pod.metadata.namespace).filter(function (np) { return match(np.spec.podSelector, pod.metadata.labels); });
  };
  KL.selText = function (sel) {
    var m = (sel || {}).matchLabels || {}, k = Object.keys(m);
    return k.length ? k.map(function (x) { return x + "=" + m[x]; }).join(",") : "";
  };

  // ---------------- kubectl describe networkpolicy (real layout)
  KL.describeNetpol = function (sim, np) {
    var sel = KL.selText(np.spec.podSelector), types = np.spec.policyTypes || ["Ingress"];
    var d = new Date(np.metadata.creationTimestamp).toISOString().replace("T", " ").replace(/\.\d+Z$/, " +0000 UTC");
    var out = ["Name:         " + np.metadata.name, "Namespace:    " + np.metadata.namespace, "Created on:   " + d, "Labels:       <none>", "Annotations:  <none>", "Spec:",
      "  PodSelector:     " + (sel || "<none> (Allowing the specific traffic to all pods in this namespace)")];
    function peers(list, word) {
      var o = [];
      (list || []).forEach(function (pe) {
        if (pe.ipBlock) o.push("      IPBlock:", "        CIDR: " + pe.ipBlock.cidr, "        Except: " + (pe.ipBlock.except || []).join(", "));
        else {
          if (pe.namespaceSelector) o.push("      NamespaceSelector: " + (KL.selText(pe.namespaceSelector) || "<none>"));
          if (pe.podSelector) o.push("      PodSelector: " + (KL.selText(pe.podSelector) || "<none>"));
        }
      });
      return o.length ? ["    " + word + ":"].concat(o) : ["    " + word + ": <any> (traffic not restricted by source)".replace("source", word === "To" ? "destination" : "source")];
    }
    function rules(key, word, label) {
      if (types.indexOf(label) < 0) return ["  Not affecting " + label.toLowerCase() + " traffic"];
      var rs = np.spec[key] || [];
      if (!rs.length) return ["  Allowing " + label.toLowerCase() + " traffic:", "    <none> (Selected pods are isolated for " + label.toLowerCase() + " connectivity)"];
      var o = ["  Allowing " + label.toLowerCase() + " traffic:"];
      rs.forEach(function (r, i) {
        if (i) o.push("    ----------");
        if (r.ports && r.ports.length) r.ports.forEach(function (p) { o.push("    To Port: " + (p.port != null ? p.port : "<any>") + "/" + (p.protocol || "TCP")); });
        else o.push("    To Port: <any> (traffic allowed to all ports)");
        o = o.concat(peers(r[key === "ingress" ? "from" : "to"], key === "ingress" ? "From" : "To"));
      });
      return o;
    }
    return out.concat(rules("ingress", "From", "Ingress")).concat(rules("egress", "To", "Egress")).concat(["  Policy Types: " + types.join(", ")]);
  };
})();
