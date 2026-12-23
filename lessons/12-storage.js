/* Lesson 12 · Storage: PersistentVolumeClaims, PersistentVolumes and StorageClasses, the kind way.
 * Based on kubernetes.io "Persistent Volumes" (binding, pvc-protection, reclaim policy), "Storage Classes"
 * (volumeBindingMode: WaitForFirstConsumer) and kind's default StorageClass (rancher.io/local-path).
 */
(function () {
  "use strict";

  var PVC = {
    apiVersion: "v1", kind: "PersistentVolumeClaim",
    metadata: { name: "data" },
    spec: { accessModes: ["ReadWriteOnce"], resources: { requests: { storage: "1Gi" } } }
  };
  var PVC_YAML = [
    "apiVersion: v1", "kind: PersistentVolumeClaim", "metadata:", "  name: data", "spec:",
    "  accessModes: [\"ReadWriteOnce\"]     # one node at a time", "  resources:", "    requests:", "      storage: 1Gi",
    "  # no storageClassName: the default class (standard) is used"].join("\n");

  var NOTES = {
    apiVersion: "apps/v1", kind: "Deployment",
    metadata: { name: "notes", labels: { app: "notes" } },
    spec: {
      replicas: 1, selector: { matchLabels: { app: "notes" } },
      template: {
        metadata: { labels: { app: "notes" } },
        spec: {
          containers: [{ name: "notes", image: "busybox:1.36", command: ["sh", "-c", "sleep 3600"], volumeMounts: [{ name: "data", mountPath: "/data" }] }],
          volumes: [{ name: "data", persistentVolumeClaim: { claimName: "data" } }]
        }
      }
    }
  };
  var NOTES_YAML = [
    "apiVersion: apps/v1", "kind: Deployment", "metadata:", "  name: notes", "spec:", "  replicas: 1", "  selector:", "    matchLabels:", "      app: notes",
    "  template:", "    metadata:", "      labels:", "        app: notes", "    spec:", "      containers:", "      - name: notes", "        image: busybox:1.36",
    "        command: [\"sh\", \"-c\", \"sleep 3600\"]", "        volumeMounts:", "        - name: data", "          mountPath: /data       # the claim shows up here",
    "      volumes:", "      - name: data", "        persistentVolumeClaim:", "          claimName: data"].join("\n");
  KL.PVC = PVC; KL.PVC_YAML = PVC_YAML; KL.NOTES = NOTES; KL.NOTES_YAML = NOTES_YAML;

  KL.lesson({
    id: "storage", group: "Next steps", name: "Storage (PVC + PV)", tag: "Data that outlives the pod",
    overview: {
      text: [
        "Everything a container writes goes into the container’s own layer, and that’s thrown away with the pod. Delete the pod (or let a node die) and the data is gone. Databases and uploads need storage that lives longer than any one pod.",
        "You ask for it with a PersistentVolumeClaim (PVC): “1Gi I can write to”. A PersistentVolume (PV) is the real storage behind it. A StorageClass says who makes PVs and how. In kind, a small provisioner pod makes each PV as a directory on one node’s disk."
      ],
      facts: [["PVC", "your request: size + access mode"], ["PV", "the real storage, bound to one PVC"], ["StorageClass", "who makes PVs (kind: local-path)"]]
    },
    steps: [
      {
        title: "The default StorageClass",
        highlight: ["kubectl", "api"],
        text: [
          "kind ships one StorageClass, standard, marked (default). Its provisioner is rancher.io/local-path: the local-path-provisioner pod running on kind-control-plane. It makes each volume as a directory under /var/local-path-provisioner on a node.",
          "volumeBindingMode: WaitForFirstConsumer means: don’t make the volume when the claim is created, wait until a pod needs it, so the directory lands on the node where that pod runs."
        ],
        facts: [["Provisioner", "rancher.io/local-path"], ["Binding", "WaitForFirstConsumer"], ["Reclaim policy", "Delete"]],
        actions: [
          { kubectl: "get storageclass" },
          { kubectl: "get pods -n local-path-storage" },
          { select: "StorageClass//standard", until: 0 }
        ]
      },
      {
        title: "Ask for storage: a PVC",
        highlight: ["kubectl", "api", "cm"],
        text: [
          "Create the claim. The API server fills in storageClassName: standard (it’s the default) and adds the kubernetes.io/pvc-protection finalizer. The PV controller in the controller manager looks at it and does nothing yet: “waiting for first consumer to be created before binding”.",
          "So the PVC stays Pending, with no volume. That’s normal with WaitForFirstConsumer, not an error."
        ],
        code: ["pvc.yaml", PVC_YAML],
        facts: [["STATUS", "Pending"], ["Why", "WaitForFirstConsumer: no pod uses it yet"], ["Finalizer", "kubernetes.io/pvc-protection"]],
        actions: [
          { kubectl: "apply -f pvc.yaml", objects: [PVC] },
          { kubectl: "get pvc" },
          { kubectl: "describe pvc data" },
          { select: "PersistentVolumeClaim/default/data", until: 0 }
        ]
      },
      {
        title: "A pod uses the claim",
        highlight: ["sched", "cm", "lpp"],
        text: [
          "notes mounts the claim at /data. Watch the hand-offs: the scheduler picks a node for the pod but doesn’t bind it yet; it writes that node on the PVC (volume.kubernetes.io/selected-node). The local-path-provisioner sees it, runs a helper pod on that node to create the directory, and creates a PV pinned to that node.",
          "The PV controller binds PV ↔ PVC (both Bound). Now the scheduler binds the pod to the same node, and the kubelet mounts the directory into the container."
        ],
        code: ["notes.yaml", NOTES_YAML],
        facts: [["1. scheduler", "picks a node, writes it on the PVC"], ["2. provisioner", "directory + PV on that node"], ["3. PV controller", "binds PV ↔ PVC, then the pod is bound"]],
        actions: [
          { kubectl: "apply -f notes.yaml", objects: [NOTES] },
          { kubectl: "get pvc,pv" },
          { kubectl: "get pods -o wide" },
          { select: "first:PersistentVolume", until: 0 }
        ]
      },
      {
        title: "Write something, delete the pod",
        highlight: ["kubelet"],
        text: [
          "Write one file to /data (the volume) and one to /tmp (the container’s own layer). Then delete the pod. The ReplicaSet makes a new one, and it lands on the same node: the PV’s nodeAffinity says the data is only there.",
          "The new pod still has /data/msg.txt, written by the old pod. /tmp/scratch.txt is gone, along with the old container."
        ],
        facts: [["/data", "on the PV: survives the pod"], ["/tmp", "in the container: gone with the pod"], ["New pod", "same node (PV nodeAffinity)"]],
        actions: [
          { kubectl: "exec {pod:notes:0} -- sh -c 'echo hello from $(hostname) > /data/msg.txt; echo temp > /tmp/scratch.txt'", until: 0 },
          { kubectl: "delete pod {pod:notes:0}" },
          { kubectl: "get pods -o wide" },
          { kubectl: "exec {pod:notes:0} -- cat /data/msg.txt", until: 0 },
          { kubectl: "exec {pod:notes:0} -- cat /tmp/scratch.txt", until: 0 }
        ]
      },
      {
        title: "The catch: the data is on one node",
        highlight: ["sched", "nodes"],
        text: [
          "Cordon kind-worker (where the data is) and delete the pod. The replacement stays Pending: “volume node affinity conflict”. The scheduler can’t move it, because a local directory can’t move. Uncordon, and it starts there again.",
          "Real clusters usually use network disks instead (AWS EBS, GCP Persistent Disk, via a CSI driver). Those can be detached and attached to another node in the same zone, so the pod can move. Local disks are faster, but the pod is stuck to the node."
        ],
        facts: [["Pinned by", "PV spec.nodeAffinity"], ["Node unavailable", "pod Pending"], ["Cloud disks", "re-attach to another node in the zone"]],
        actions: [
          { kubectl: "cordon kind-worker" },
          { kubectl: "delete pod {pod:notes:0}" },
          { kubectl: "get pods" },
          { kubectl: "describe pod {pod:notes:0}" },
          { select: "{pod:notes:0}", until: 0 },
          { kubectl: "uncordon kind-worker", until: 20 },
          { kubectl: "get pods -o wide" }
        ]
      },
      {
        title: "Delete the claim",
        highlight: ["cm", "lpp"],
        text: [
          "Delete the PVC while notes still uses it: kubectl says deleted, but the PVC only turns Terminating. The pvc-protection finalizer holds it so a running pod never loses its disk. Delete the Deployment and, once its pod is gone, the finalizer is removed and the PVC disappears.",
          "The PV is now Released. Its reclaimPolicy is Delete, so the provisioner removes the directory and the PV. The data is gone for good. With reclaimPolicy: Retain the PV and the data would stay until an admin cleans up."
        ],
        facts: [["In use", "PVC stays Terminating"], ["Pod gone", "finalizer removed → PVC deleted"], ["Reclaim: Delete", "PV + data deleted"]],
        actions: [
          { kubectl: "delete pvc data", until: 5 },
          { kubectl: "get pvc" },
          { kubectl: "delete deployment notes", until: 60 },
          { kubectl: "get pvc,pv" }
        ]
      }
    ],
    outro: {
      title: "Storage that outlives pods",
      text: [
        "A PVC asks, a StorageClass decides who makes the PV, the PV controller binds them, and the kubelet mounts the volume. With WaitForFirstConsumer the volume is made where the first pod runs. Local volumes keep later pods on that node.",
        "For databases, use a StatefulSet: its volumeClaimTemplates give every replica its own PVC (data-db-0, data-db-1 …) that follows the pod’s name. And keep backups: a PV is not a backup."
      ],
      facts: [["Next", "Lesson 13: NetworkPolicy"]],
      tryit: {
        intro: "Save pvc.yaml (step 2) and notes.yaml (step 3) first.",
        cmds: [
          "kubectl get storageclass",
          "kubectl apply -f pvc.yaml && kubectl get pvc          # Pending: WaitForFirstConsumer",
          "kubectl apply -f notes.yaml",
          "kubectl get pvc,pv && kubectl get pods -o wide",
          "",
          "kubectl exec deploy/notes -- sh -c 'echo hello from $(hostname) > /data/msg.txt'",
          "kubectl delete pod -l app=notes",
          "kubectl exec deploy/notes -- cat /data/msg.txt        # still there",
          "",
          "# where the data really is (the PV's hostPath, inside the node's container):",
          "docker exec kind-worker ls /var/local-path-provisioner",
          "",
          "kubectl delete pvc data --wait=false; kubectl get pvc   # Terminating while in use",
          "kubectl delete deployment notes; kubectl get pvc,pv"
        ],
        notice: [
          "Your PV lands on whichever worker the scheduler picks; use that node name with docker exec.",
          "kubectl describe pvc data: the WaitForFirstConsumer, ExternalProvisioning, Provisioning and ProvisioningSucceeded events."
        ]
      }
    }
  });
})();
