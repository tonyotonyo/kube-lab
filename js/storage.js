/* Kube Lab · storage.js
 * Storage the way a kind cluster does it:
 *   - StorageClass "standard" (default): provisioner rancher.io/local-path, volumeBindingMode WaitForFirstConsumer, reclaimPolicy Delete.
 *   - A PVC stays Pending until a pod uses it. The scheduler picks a node and writes it on the PVC
 *     (volume.kubernetes.io/selected-node); local-path-provisioner creates a directory on that node (helper pod) and a PV
 *     pinned to the node (nodeAffinity); the PV controller binds PV ↔ PVC; then the scheduler binds the pod.
 *   - Data lives in the PV's directory, so it survives the pod. New pods for that claim must run on the same node.
 *   - pvc-protection: a PVC in use can't disappear (kubernetes.io/pvc-protection finalizer) until no pod uses it.
 *   - Delete the PVC → PV Released → reclaimPolicy Delete → the provisioner removes the directory and the PV.
 * Based on kubernetes.io "Persistent Volumes", "Storage Classes" (volumeBindingMode) and kind's local-path-provisioner.
 */
(function () {
  "use strict";
  var U = KL.simutil, PROV = "rancher.io/local-path", ROOT = "/var/local-path-provisioner";
  var LPP_POD = "local-path-provisioner-7577fdbbfb-k9xvz";
  var LPP_ID = PROV + "_" + LPP_POD + "_3c1e0b6a-8d52-4f7e-9a41-6b2d0e5f7c18";

  // ---------------- what every kind cluster already has (fixed uids: no random draws, so lesson names don't shift)
  KL.seedExtras = function (sim) {
    var rv = sim.rv;
    var sc = sim.seed({
      apiVersion: "storage.k8s.io/v1", kind: "StorageClass",
      metadata: { name: "standard", uid: "9f3a2c71-5d0e-4b8a-b6c2-1e7d4a90f356", annotations: { "storageclass.kubernetes.io/is-default-class": "true" } },
      provisioner: PROV, reclaimPolicy: "Delete", volumeBindingMode: "WaitForFirstConsumer"
    }, 900);
    var p = {
      apiVersion: "v1", kind: "Pod",
      metadata: { name: LPP_POD, namespace: "local-path-storage", uid: "0b7d4e2a-6c19-4f53-8e0d-a2f5c3b1d947", labels: { app: "local-path-provisioner", "pod-template-hash": "7577fdbbfb" } },
      spec: { nodeName: "kind-control-plane", containers: [{ name: "local-path-provisioner", image: "docker.io/kindest/local-path-provisioner:v20250214-acbabc1a", resources: {} }] },
      status: { phase: "Running", podIP: "10.244.0.4", hostIP: "172.18.0.2", containerStatuses: [{ name: "local-path-provisioner", ready: true, restartCount: 0, state: { running: {} } }] }
    };
    p._stage = "running";
    sim.seed(p, 890);
    // keep every later resourceVersion exactly as before; these two are simply "older" objects
    sc.metadata.resourceVersion = "287"; p.metadata.resourceVersion = "305";
    sim.rv = rv;
  };

  function scOf(sim, pvc) { return pvc.spec.storageClassName ? sim.get("StorageClass", "", pvc.spec.storageClassName) : null; }
  function ann(o, k) { return (o.metadata.annotations || {})[k]; }
  function claimNames(pod) { return (pod.spec.volumes || []).filter(function (v) { return v.persistentVolumeClaim; }).map(function (v) { return { vol: v.name, claim: v.persistentVolumeClaim.claimName }; }); }
  function pvFor(sim, pvc) { return sim.list("PersistentVolume").filter(function (v) { return v.spec.claimRef && v.spec.claimRef.uid === pvc.metadata.uid; })[0]; }
  function pinOf(pv) {
    var t = (((pv.spec.nodeAffinity || {}).required || {}).nodeSelectorTerms || [])[0];
    var e = t && (t.matchExpressions || []).filter(function (x) { return x.key === "kubernetes.io/hostname"; })[0];
    return e ? e.values[0] : null;
  }
  KL.pvcClaims = claimNames;
  KL.pvPin = pinOf;

  // ---------------- for the scheduler: what the pod's claims allow
  // → null (no claims) | { error } | { waiting } | { pin, unbound: [pvc…] }
  KL.podVolumes = function (sim, pod) {
    var cl = claimNames(pod);
    if (!cl.length) return null;
    var out = { pin: null, unbound: [], waiting: false };
    for (var i = 0; i < cl.length; i++) {
      var pvc = sim.get("PersistentVolumeClaim", pod.metadata.namespace, cl[i].claim);
      if (!pvc) return { error: 'persistentvolumeclaim "' + cl[i].claim + '" not found' };
      if (pvc.metadata.deletionTimestamp) return { error: 'persistentvolumeclaim "' + cl[i].claim + '" is being deleted' };
      if (pvc.status.phase === "Bound") {
        var pv = sim.get("PersistentVolume", "", pvc.spec.volumeName);
        if (pv && pinOf(pv)) out.pin = pinOf(pv);
        continue;
      }
      var sc = scOf(sim, pvc);
      if (!sc) return { error: "pod has unbound immediate PersistentVolumeClaims" };
      if (sc.volumeBindingMode !== "WaitForFirstConsumer") return { error: "pod has unbound immediate PersistentVolumeClaims" };
      if (ann(pvc, "volume.kubernetes.io/selected-node")) out.waiting = true;
      else out.unbound.push(pvc);
    }
    return out;
  };

  // ---------------- for the kubelet: mount the PV's directory (the "disk") into the pod
  KL.attachDisks = function (sim, pod) {
    sim.disks = sim.disks || {};
    claimNames(pod).forEach(function (c) {
      var pvc = sim.get("PersistentVolumeClaim", pod.metadata.namespace, c.claim), pv = pvc && pvc.spec.volumeName && sim.get("PersistentVolume", "", pvc.spec.volumeName);
      if (!pv) return;
      pod._files = pod._files || {};
      pod._disks = pod._disks || {};
      pod._files[c.vol] = sim.disks[pv.metadata.name] = sim.disks[pv.metadata.name] || {};
      pod._disks[c.vol] = pv.metadata.name;
    });
  };
  // pods (not finished) that use a claim
  function usersOf(sim, pvc) {
    return sim.list("Pod", pvc.metadata.namespace).filter(function (p) {
      return !/Succeeded|Failed/.test(p.status.phase || "") && claimNames(p).some(function (c) { return c.claim === pvc.metadata.name; });
    });
  }
  KL.pvcUsers = usersOf;

  // ---------------- PV controller (part of kube-controller-manager): binds PVs and PVCs, marks PVs Released
  var pvCtl = {
    name: "persistentvolume-binder-controller", comp: "cm", label: "persistentvolume controller",
    interest: function (w) { return w.obj.kind === "PersistentVolumeClaim" || w.obj.kind === "PersistentVolume"; },
    reconcile: function (sim) {
      var ctl = this;
      sim.list("PersistentVolumeClaim").forEach(function (pvc) {
        if (pvc.metadata.deletionTimestamp || pvc.status.phase === "Bound") return;
        var sc = scOf(sim, pvc), node = ann(pvc, "volume.kubernetes.io/selected-node"), pv = pvFor(sim, pvc);
        if (sc && sc.volumeBindingMode === "WaitForFirstConsumer" && !node && !pvc._wffc) {
          pvc._wffc = 1;
          sim.event("Normal", "WaitForFirstConsumer", pvc, "persistentvolume-controller", "waiting for first consumer to be created before binding");
        }
        var ek = "pv:" + pvc.metadata.uid;
        if (sim.expect[ek]) return;
        // a node was picked: hand the claim to the external provisioner named in the StorageClass
        if (sc && node && !pv && !ann(pvc, "volume.kubernetes.io/storage-provisioner")) {
          sim.expect[ek] = 1;
          sim.send({
            from: "cm", to: "api", tone: "ctrl", label: "update PVC", sub: pvc.metadata.name + ": provisioner " + sc.provisioner,
            apply: function () {
              delete sim.expect[ek];
              if (sim.get("PersistentVolumeClaim", pvc.metadata.namespace, pvc.metadata.name) !== pvc) return;
              sim.update(pvc, ctl.name, function (o) {
                o.metadata.annotations = Object.assign({}, o.metadata.annotations, { "volume.beta.kubernetes.io/storage-provisioner": sc.provisioner, "volume.kubernetes.io/storage-provisioner": sc.provisioner });
              });
              sim.event("Normal", "ExternalProvisioning", pvc, "persistentvolume-controller", 'Waiting for a volume to be created either by the external provisioner "' + sc.provisioner + '" or manually by the system administrator. If volume creation is delayed, please verify that the provisioner is running and correctly registered.');
            },
            log: { who: ctl.label, verb: "PUT", path: KL.apiPath("PersistentVolumeClaim", pvc.metadata.namespace, pvc.metadata.name), code: 200 }
          });
          return;
        }
        // a PV was made for this claim: bind both sides
        if (pv && pv.status.phase !== "Bound") {
          sim.expect[ek] = 1;
          sim.send({
            from: "cm", to: "api", tone: "ctrl", label: "bind PV ↔ PVC", sub: pv.metadata.name.slice(0, 12) + "… ↔ " + pvc.metadata.name,
            apply: function () {
              delete sim.expect[ek];
              if (sim.get("PersistentVolumeClaim", pvc.metadata.namespace, pvc.metadata.name) !== pvc || sim.get("PersistentVolume", "", pv.metadata.name) !== pv) return;
              sim.update(pv, ctl.name, function (o) { o.status = { phase: "Bound", lastPhaseTransitionTime: U.iso(sim.t) }; });
              sim.update(pvc, ctl.name, function (o) {
                o.spec.volumeName = pv.metadata.name;
                o.metadata.annotations = Object.assign({}, o.metadata.annotations, { "pv.kubernetes.io/bind-completed": "yes", "pv.kubernetes.io/bound-by-controller": "yes" });
                o.status = { phase: "Bound", accessModes: pv.spec.accessModes.slice(), capacity: Object.assign({}, pv.spec.capacity) };
              });
            },
            log: { who: ctl.label, verb: "PUT", path: KL.apiPath("PersistentVolumeClaim", pvc.metadata.namespace, pvc.metadata.name) + " + PV", code: 200 }
          });
        }
      });
      // a bound PV whose claim is gone → Released (the reclaim policy decides what happens next)
      sim.list("PersistentVolume").forEach(function (pv) {
        var ref = pv.spec.claimRef, ek = "pvrel:" + pv.metadata.uid;
        if (!ref || pv.status.phase !== "Bound" || sim.expect[ek]) return;
        var c = sim.get("PersistentVolumeClaim", ref.namespace, ref.name);
        if (c && c.metadata.uid === ref.uid) return;
        sim.expect[ek] = 1;
        sim.send({
          from: "cm", to: "api", tone: "ctrl", label: "update PV status", sub: pv.metadata.name.slice(0, 12) + "…: Released (claim deleted)",
          apply: function () {
            delete sim.expect[ek];
            if (sim.get("PersistentVolume", "", pv.metadata.name) !== pv) return;
            sim.update(pv, ctl.name, function (o) { o.status = { phase: "Released", lastPhaseTransitionTime: U.iso(sim.t) }; });
          },
          log: { who: ctl.label, verb: "PUT", path: KL.apiPath("PersistentVolume", "", pv.metadata.name) + "/status", code: 200 }
        });
      });
    }
  };

  // ---------------- pvc-protection controller: removes the finalizer once no pod uses the claim
  var protCtl = {
    name: "pvc-protection-controller", comp: "cm", label: "pvc-protection controller",
    interest: function (w, sim) {
      if (w.obj.kind === "PersistentVolumeClaim") return !!w.obj.metadata.deletionTimestamp && w.type !== "DELETED";
      return w.obj.kind === "Pod" && (w.type === "DELETED" || w.prev !== w.now) && sim.list("PersistentVolumeClaim").some(function (c) { return c.metadata.deletionTimestamp; });
    },
    reconcile: function (sim) {
      var ctl = this;
      sim.list("PersistentVolumeClaim").forEach(function (pvc) {
        var ek = "prot:" + pvc.metadata.uid;
        if (!pvc.metadata.deletionTimestamp || sim.expect[ek]) return;
        var users = usersOf(sim, pvc);
        if (users.length) {
          if (pvc._protMsg !== users.length) { pvc._protMsg = users.length; }
          return;
        }
        sim.expect[ek] = 1;
        sim.send({
          from: "cm", to: "api", tone: "ctrl", label: "remove finalizer", sub: "pvc " + pvc.metadata.name + ": no pod uses it → deleted",
          apply: function () {
            delete sim.expect[ek];
            if (sim.get("PersistentVolumeClaim", pvc.metadata.namespace, pvc.metadata.name) !== pvc) return;
            sim.remove(pvc, ctl.name);
          },
          log: { who: ctl.label, verb: "PATCH", path: KL.apiPath("PersistentVolumeClaim", pvc.metadata.namespace, pvc.metadata.name), code: 200 }
        });
      });
    }
  };

  // ---------------- local-path-provisioner (a pod on kind-control-plane): makes and removes the node directories + PVs
  var lppCtl = {
    name: "local-path-provisioner", comp: "lpp", label: "local-path-provisioner",
    interest: function (w, sim) {
      var o = w.obj;
      if (o.kind === "PersistentVolumeClaim") { var sc = scOf(sim, o); return !!sc && sc.provisioner === PROV && w.type !== "DELETED"; }
      return o.kind === "PersistentVolume" && ann(o, "pv.kubernetes.io/provisioned-by") === PROV && o.status.phase === "Released";
    },
    reconcile: function (sim) {
      var ctl = this;
      sim.addons.storage = "ready";
      sim.list("PersistentVolumeClaim").forEach(function (pvc) {
        var node = ann(pvc, "volume.kubernetes.io/selected-node"), ek = "lpp:" + pvc.metadata.uid;
        if (pvc.metadata.deletionTimestamp || pvc.spec.volumeName || !node || ann(pvc, "volume.kubernetes.io/storage-provisioner") !== PROV) return;
        if (sim.expect[ek] || pvFor(sim, pvc)) return;
        sim.expect[ek] = 1;
        var ns = pvc.metadata.namespace, name = "pvc-" + pvc.metadata.uid, dir = ROOT + "/" + name + "_" + ns + "_" + pvc.metadata.name;
        var short = node.replace("kind-", "");
        sim.event("Normal", "Provisioning", pvc, LPP_ID, 'External provisioner is provisioning volume for claim "' + ns + "/" + pvc.metadata.name + '"');
        // 1) a short-lived helper pod on the chosen node creates the directory (not drawn as a pod here)
        sim.send({
          from: "lpp", to: "api", tone: "ctrl", label: "create helper pod", sub: "on " + short + ": mkdir " + ROOT + "/pvc-…",
          apply: function () {
            sim.send({
              from: "lpp", to: "api", tone: "ctrl", delay: 2.5, label: "helper pod done → delete it", sub: "directory ready on " + short,
              apply: function () {
                // 2) the PV: that directory, only reachable from that node
                sim.send({
                  from: "lpp", to: "api", tone: "ctrl", label: "POST PersistentVolume", sub: name.slice(0, 12) + "… on " + short,
                  apply: function () {
                    delete sim.expect[ek];
                    if (sim.get("PersistentVolumeClaim", ns, pvc.metadata.name) !== pvc || pvc.metadata.deletionTimestamp) return;
                    sim.create({
                      apiVersion: "v1", kind: "PersistentVolume",
                      metadata: { name: name, annotations: { "local.path.provisioner/selected-node": node, "pv.kubernetes.io/provisioned-by": PROV } },
                      spec: {
                        accessModes: pvc.spec.accessModes.slice(), capacity: { storage: (((pvc.spec.resources || {}).requests) || {}).storage || "1Gi" },
                        claimRef: { apiVersion: "v1", kind: "PersistentVolumeClaim", name: pvc.metadata.name, namespace: ns, resourceVersion: pvc.metadata.resourceVersion, uid: pvc.metadata.uid },
                        hostPath: { path: dir, type: "DirectoryOrCreate" },
                        nodeAffinity: { required: { nodeSelectorTerms: [{ matchExpressions: [{ key: "kubernetes.io/hostname", operator: "In", values: [node] }] }] } },
                        persistentVolumeReclaimPolicy: (scOf(sim, pvc) || {}).reclaimPolicy || "Delete", storageClassName: pvc.spec.storageClassName
                      }
                    }, ctl.name);
                    sim.event("Normal", "ProvisioningSucceeded", pvc, LPP_ID, "Successfully provisioned volume " + name);
                  },
                  log: { who: ctl.label, verb: "POST", path: KL.apiPath("PersistentVolume", ""), code: 201 }
                });
              },
              log: { who: ctl.label, verb: "DELETE", path: "/api/v1/namespaces/local-path-storage/pods/helper-pod-create-" + name, code: 200 }
            });
          },
          log: { who: ctl.label, verb: "POST", path: "/api/v1/namespaces/local-path-storage/pods", code: 201 }
        });
      });
      // reclaimPolicy Delete: wipe the directory (helper pod again), then delete the PV
      sim.list("PersistentVolume").forEach(function (pv) {
        var ek = "lppdel:" + pv.metadata.uid;
        if (pv.status.phase !== "Released" || pv.spec.persistentVolumeReclaimPolicy !== "Delete" || ann(pv, "pv.kubernetes.io/provisioned-by") !== PROV || sim.expect[ek]) return;
        sim.expect[ek] = 1;
        var node = ann(pv, "local.path.provisioner/selected-node") || "?";
        sim.send({
          from: "lpp", to: "api", tone: "ctrl", label: "create helper pod", sub: "on " + node.replace("kind-", "") + ": rm -rf " + ROOT + "/pvc-…",
          apply: function () {
            sim.send({
              from: "lpp", to: "api", tone: "ctrl", delay: 2.5, label: "DELETE PersistentVolume", sub: pv.metadata.name.slice(0, 12) + "… (data deleted)",
              apply: function () {
                delete sim.expect[ek];
                if (sim.get("PersistentVolume", "", pv.metadata.name) !== pv) return;
                if (sim.disks) delete sim.disks[pv.metadata.name];
                sim.remove(pv, ctl.name);    // not bound any more, so the pv-protection finalizer lets it go at once
              },
              log: { who: ctl.label, verb: "DELETE", path: KL.apiPath("PersistentVolume", "", pv.metadata.name), code: 200 }
            });
          },
          log: { who: ctl.label, verb: "POST", path: "/api/v1/namespaces/local-path-storage/pods", code: 201 }
        });
      });
    }
  };

  var prev = KL.extraControllers;
  KL.extraControllers = function () { return (prev ? prev() : []).concat([pvCtl, protCtl, lppCtl]); };
})();
