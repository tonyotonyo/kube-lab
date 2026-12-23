/* Kube Lab · icons.js
 * Small line icons drawn for Kube Lab (24×24 grid, stroked, no fills), used by both diagram pages.
 * Original drawings, not the Kubernetes icon set or logo.
 */
(function () {
  "use strict";
  var NS = "http://www.w3.org/2000/svg";
  // each icon: list of [tag, attrs]
  var P = function (d) { return ["path", { d: d }]; };
  var C = function (cx, cy, r) { return ["circle", { cx: cx, cy: cy, r: r }]; };
  var R = function (x, y, w, h, rx) { return ["rect", { x: x, y: y, width: w, height: h, rx: rx || 0 }]; };
  var E = function (cx, cy, rx, ry) { return ["ellipse", { cx: cx, cy: cy, rx: rx, ry: ry }]; };
  var ICONS = {
    // control plane + nodes
    api: [P("M9 4C6.5 4 7.2 9.5 4.5 12C7.2 14.5 6.5 20 9 20"), P("M15 4C17.5 4 16.8 9.5 19.5 12C16.8 14.5 17.5 20 15 20"), C(12, 12, 1.2)],
    etcd: [E(12, 6, 7, 2.6), P("M5 6V18A7 2.6 0 0 0 19 18V6"), P("M5 12A7 2.6 0 0 0 19 12")],
    sched: [C(12, 12, 8), C(12, 12, 3.2), P("M12 1.8V6M12 18V22.2M1.8 12H6M18 12H22.2")],
    cm: [P("M19.4 10A7.6 7.6 0 0 0 5.3 7.6"), P("M4.6 14A7.6 7.6 0 0 0 18.7 16.4"), P("M5 3.6V7.8H9.2"), P("M19 20.4V16.2H14.8")],
    dns: [C(12, 12, 8.5), E(12, 12, 3.6, 8.5), P("M3.5 12H20.5M5 7.5H19M5 16.5H19")],
    kubectl: [R(2.5, 4.5, 19, 15, 2.5), P("M6.5 10L9.5 12.5L6.5 15"), P("M12 15.5H17")],
    ingress: [R(12.5, 3.5, 8, 17, 1.5), P("M2.5 12H13.5"), P("M10 8.5L13.5 12L10 15.5"), C(17.5, 12.5, .8)],
    ms: [P("M3 20.5H21"), P("M6 18V13M10.5 18V8M15 18V11M19.5 18V5")],
    disk: [R(2.5, 6.5, 19, 11, 2.5), C(17, 12, 1.3), P("M6 12H12.5")],
    kubelet: [P("M2.5 12.5H7.5L9.8 6.5L14.2 18.5L16.5 12.5H21.5")],
    proxy: [P("M2.5 12H9.5"), P("M9.5 12L15.5 5.5M9.5 12L15.5 18.5"), P("M12.8 5.3H15.7V8.2M12.8 18.7H15.7V15.8")],
    server: [R(3.5, 3.5, 17, 7, 1.8), R(3.5, 13.5, 17, 7, 1.8), C(7.2, 7, .9), C(7.2, 17, .9), P("M11 7H17M11 17H17")],
    // objects
    pod: [P("M12 2.8L20.2 7.4V16.6L12 21.2L3.8 16.6V7.4Z"), P("M3.8 7.4L12 12L20.2 7.4M12 12V21.2")],
    deploy: [P("M12 3L21 7.8L12 12.6L3 7.8Z"), P("M3 12.2L12 17L21 12.2"), P("M3 16.4L12 21.2L21 16.4")],
    rs: [R(8.5, 8.5, 12, 12, 2), P("M4.5 15.5V6A2 2 0 0 1 6.5 4H16")],
    svc: [C(12, 5, 2.4), C(5, 19, 2.4), C(19, 19, 2.4), P("M12 7.4V12M12 12L6.6 17.2M12 12L17.4 17.2")],
    eps: [C(5, 6, 1.5), C(5, 12, 1.5), C(5, 18, 1.5), P("M9.5 6H20M9.5 12H20M9.5 18H20")],
    hpa: [P("M8 20.5V3.5M4.2 7.3L8 3.5L11.8 7.3"), P("M16 3.5V20.5M12.2 16.7L16 20.5L19.8 16.7")],
    cm2: [P("M6 2.8H14.2L19 7.6V21.2H6Z"), P("M14 2.8V7.8H19"), P("M9 12.5H16M9 16.5H16")],
    secret: [R(4.8, 10.8, 14.4, 10.4, 2.2), P("M8 10.8V7.6A4 4 0 0 1 16 7.6V10.8"), C(12, 16, 1.2)],
    pvc: [P("M3.5 12.2L12.2 3.5H20.5V11.8L11.8 20.5Z"), C(16.2, 7.8, 1.5)],
    netpol: [P("M12 2.8L19.8 5.8V11.6C19.8 16.4 16.4 19.7 12 21.2C7.6 19.7 4.2 16.4 4.2 11.6V5.8Z"), P("M8.6 12L11 14.4L15.6 9.6")]
  };
  KL.ICONS = ICONS;
  // draw icon `name` with its top-left at (x, y), `size` px wide
  KL.icon = function (parent, name, x, y, size, cls) {
    var g = document.createElementNS(NS, "g");
    g.setAttribute("class", "ico" + (cls ? " " + cls : ""));
    g.setAttribute("transform", "translate(" + x + "," + y + ") scale(" + (size / 24) + ")");
    (ICONS[name] || []).forEach(function (s) {
      var e = document.createElementNS(NS, s[0]);
      for (var k in s[1]) e.setAttribute(k, s[1][k]);
      g.appendChild(e);
    });
    parent.appendChild(g);
    return g;
  };
})();
