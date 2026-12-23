/* Kube Lab · yaml.js
 * Turns an object into kubectl-style YAML lines (each line knows its field path),
 * plus plain-English explanations for the fields a beginner should notice.
 */
(function () {
  "use strict";

  function isObj(v) { return v && typeof v === "object" && !Array.isArray(v); }
  // kubectl prints keys in alphabetical order.
  function keys(o) { return Object.keys(o).filter(function (k) { return k[0] !== "_" && o[k] !== undefined; }).sort(); }
  // Quote like kubectl/YAML: numbers, booleans, timestamps and strings that would be misread get quotes.
  function scalar(v) {
    if (v === null || v === undefined) return "null";
    if (typeof v !== "string") return String(v);
    if (v === "" || !isNaN(Number(v)) || /^(true|false|null|yes|no|on|off|~)$/i.test(v) ||
        /^\d{4}-\d\d-\d\dT/.test(v) || /^[-?:,\[\]{}#&*!|>'"%@`\s]/.test(v) || /: | #|\s$/.test(v)) return JSON.stringify(v);
    return v;
  }

  // Lines: { ind, dash, text, path }
  function objLines(o, ind, path, out) {
    keys(o).forEach(function (k) {
      var v = o[k], p = path ? path + "." + k : k;
      if (isObj(v)) {
        if (!keys(v).length) out.push({ ind: ind, text: k + ": {}", path: p });
        else { out.push({ ind: ind, text: k + ":", path: p }); objLines(v, ind + 1, p, out); }
      } else if (Array.isArray(v)) {
        if (!v.length) out.push({ ind: ind, text: k + ": []", path: p });
        else { out.push({ ind: ind, text: k + ":", path: p }); arrLines(v, ind, p, out); }
      } else out.push({ ind: ind, text: k + ": " + scalar(v), path: p });
    });
  }
  function arrLines(a, ind, path, out) {
    a.forEach(function (v) {
      if (isObj(v)) {
        var sub = [];
        objLines(v, ind + 1, path, sub);
        if (sub.length) sub[0].dash = true;
        out.push.apply(out, sub);
      } else out.push({ ind: ind + 1, dash: true, text: scalar(v), path: path });
    });
  }
  function lines(obj) {
    var out = [];
    objLines(obj, 0, "", out);
    out.forEach(function (l) { l.str = (l.dash ? "  ".repeat(l.ind - 1) + "- " : "  ".repeat(l.ind)) + l.text; });
    return out;
  }

  // Explanations. Keys: "Kind:path" (most specific) or "path".
  var DOC = {
    "apiVersion": "Which API group and version this object belongs to. apps/v1 for Deployments and ReplicaSets, v1 for core objects like Pods and Nodes.",
    "kind": "The type of object. The API server stores it under this type; controllers watch by type.",
    "metadata": "Identity of the object: name, namespace, labels, who owns it, and bookkeeping the API server adds.",
    "metadata.name": "Unique within its namespace (and kind). Pods made by a ReplicaSet get the ReplicaSet name + a random 5-character suffix.",
    "metadata.namespace": "A folder for objects. Everything in this lab lives in \"default\"; system parts live in \"kube-system\".",
    "metadata.uid": "A unique ID for this exact object. If you delete and recreate something with the same name, it gets a new uid.",
    "metadata.resourceVersion": "Changes on every write. Clients use it to detect conflicts and to resume watches. It is an etcd revision under the hood.",
    "metadata.generation": "Goes up only when the spec changes. Compare with status.observedGeneration to see if the controller has caught up.",
    "metadata.creationTimestamp": "When the API server created the object.",
    "metadata.labels": "Key/value tags. Selectors (in Deployments, ReplicaSets, Services) find objects by their labels.",
    "metadata.labels.pod-template-hash": "Added by the Deployment controller. A hash of the pod template, so each version of your pods gets its own ReplicaSet.",
    "metadata.annotations": "Extra notes for tools and controllers. Not used for selecting objects.",
    "metadata.ownerReferences": "Who owns this object. Pods are owned by a ReplicaSet, which is owned by a Deployment. Delete the owner and garbage collection deletes the children.",
    "metadata.ownerReferences.controller": "true means this owner is the controller that manages the object.",
    "spec": "What you want. You (or a controller) write the spec.",
    "status": "What is actually happening. Written by controllers and the kubelet, never by you.",
    "Deployment:spec.replicas": "How many copies of the pod you want running. The Deployment passes this to its ReplicaSet.",
    "ReplicaSet:spec.replicas": "Copied from the Deployment. The ReplicaSet controller creates or deletes pods until this many exist.",
    "spec.selector": "Which pods this object manages, by label. Must match the labels in the pod template.",
    "spec.template": "The pod template: the blueprint every pod copy is made from. Changing it starts a rolling update (lesson 5).",
    "spec.template.spec.containers.image": "The container image to run. Changing it changes the template hash, which creates a new ReplicaSet.",
    "spec.containers": "The containers in this pod. Usually one.",
    "spec.containers.image": "The image the kubelet asks the container runtime (containerd) to pull and run.",
    "spec.containers.resources": "requests: what the scheduler reserves on a node. limits: the most the container may use. Empty = no guarantees (BestEffort).",
    "spec.containers.resources.requests": "The scheduler only places the pod on a node with this much unreserved CPU / memory.",
    "spec.containers.resources.requests.cpu": "In millicores: 250m = a quarter of a CPU core.",
    "spec.nodeName": "Which node runs this pod. Empty until the scheduler binds the pod; the kubelet on that node then starts it.",
    "spec.schedulerName": "Which scheduler should place this pod. default-scheduler unless you run your own.",
    "spec.restartPolicy": "Always: the kubelet restarts containers that exit. Pods from Deployments always use Always.",
    "spec.tolerations": "Taints this pod accepts. These two defaults mean: if the node goes not-ready or unreachable, wait 300 s before evicting the pod (lesson 7).",
    "spec.strategy": "How to replace old pods with new ones. RollingUpdate swaps them gradually (lesson 5).",
    "spec.taints": "A taint repels pods that don't tolerate it. The control-plane node has NoSchedule, so your pods never land there.",
    "spec.podCIDR": "The IP range this node hands out to its pods.",
    "spec.unschedulable": "Set by kubectl cordon. The scheduler skips this node (lesson 7).",
    "status.phase": "Pod lifecycle: Pending (waiting for a node or still starting), Running, Succeeded, Failed.",
    "status.conditions": "Checklist of milestones, each True/False: PodScheduled, Initialized, ContainersReady, Ready.",
    "status.conditions.type": "Which milestone this is.",
    "status.conditions.status": "True or False (or Unknown).",
    "status.podIP": "The pod's own IP, from the node's podCIDR. Assigned when the pod sandbox starts.",
    "status.hostIP": "The IP of the node the pod runs on.",
    "status.containerStatuses": "Per-container state, written by the kubelet: waiting (with a reason), running, or terminated.",
    "status.containerStatuses.state": "waiting → running → (terminated). The waiting reason (ContainerCreating, CrashLoopBackOff …) is what kubectl shows as STATUS.",
    "status.containerStatuses.ready": "Whether the container passes its readiness check (no probe = ready once running).",
    "status.containerStatuses.restartCount": "How many times the kubelet restarted this container. Climbing = something keeps crashing (lesson 3).",
    "status.containerStatuses.imageID": "The exact image digest that was pulled.",
    "status.qosClass": "BestEffort (no requests/limits), Burstable, or Guaranteed. Decides who is evicted first when a node runs out of memory.",
    "status.replicas": "How many pods exist right now.",
    "status.readyReplicas": "How many of those pods are Ready.",
    "status.availableReplicas": "Ready for at least minReadySeconds (0 here, so same as ready).",
    "status.updatedReplicas": "Pods already on the newest template.",
    "status.unavailableReplicas": "Pods that exist but aren't available yet.",
    "status.observedGeneration": "The metadata.generation the controller last acted on. Equal = it has seen your latest spec.",
    "status.allocatable": "What the scheduler can hand out on this node (capacity minus system reservations).",
    "status.capacity": "The node's total resources.",
    "status.addresses": "Node IPs. In kind, each node is a Docker container on the kind network (172.18.0.0/16).",
    "status.nodeInfo": "Versions reported by the kubelet: Kubernetes, container runtime, OS.",
    "metadata.deletionTimestamp": "Set when someone deletes the pod. From now on it's Terminating: the kubelet stops the containers, then the pod is removed.",
    "metadata.deletionGracePeriodSeconds": "How long the containers get to shut down cleanly after SIGTERM before they're killed (default 30 s).",
    "metadata.annotations.deployment.kubernetes.io/revision": "Which rollout this is. Each new pod template gets the next number; a rollback re-uses an old ReplicaSet and gives it the newest number.",
    "status.containerStatuses.lastState": "How the previous run of this container ended: exit code, reason, timestamps. The first place to look for a crash loop.",
    "status.containerStatuses.state.waiting": "Not running yet. The reason says why: ContainerCreating, CrashLoopBackOff, ImagePullBackOff, ErrImagePull …",
    "status.containerStatuses.state.waiting.reason": "This is what kubectl shows in the STATUS column.",
    "status.containerStatuses.state.waiting.message": "Details. For CrashLoopBackOff it says how long the kubelet waits before the next restart.",
    "status.containerStatuses.state.terminated": "The container exited. exitCode 0 = success, 1 = app error, 137 = killed (SIGKILL, often out of memory).",
    "status.containerStatuses.lastState.terminated.exitCode": "Exit code of the previous run. 1 = the app failed; 137 = killed (often OOMKilled).",
    "spec.containers.command": "Overrides the image's entrypoint. Here it's what makes this container crash on purpose.",
    "Service:spec.selector": "Which pods are behind this Service: every pod with these labels (and an IP) becomes an endpoint.",
    "Service:spec.clusterIP": "The Service's virtual IP. No process listens on it; kube-proxy on every node turns it into rules that forward to a pod.",
    "Service:spec.type": "ClusterIP = reachable inside the cluster. NodePort and LoadBalancer add ways in from outside.",
    "Service:spec.ports": "port = what clients connect to on the ClusterIP; targetPort = the port on the pod.",
    "Service:spec.ports.targetPort": "The container port traffic is forwarded to.",
    "Service:spec.sessionAffinity": "None = every connection may go to a different pod.",
    "EndpointSlice:endpoints": "One entry per pod behind the Service, kept up to date by the EndpointSlice controller.",
    "EndpointSlice:endpoints.addresses": "The pod IP kube-proxy forwards to.",
    "EndpointSlice:endpoints.conditions": "ready: gets new traffic. serving: still able to answer. terminating: being shut down.",
    "EndpointSlice:endpoints.conditions.ready": "Only ready endpoints receive new connections.",
    "EndpointSlice:endpoints.targetRef": "Which pod this endpoint is.",
    "EndpointSlice:addressType": "IPv4 here; dual-stack clusters have a second slice for IPv6.",
    "EndpointSlice:metadata.labels.kubernetes.io/service-name": "Links the slice to its Service. kube-proxy and CoreDNS find slices by this label.",
    "spec.containers.readinessProbe": "A check the kubelet runs again and again. Until it passes, the pod is not Ready: Services don't send it traffic and rollouts don't count it.",
    "spec.containers.livenessProbe": "A check the kubelet runs again and again. If it fails failureThreshold times in a row, the kubelet kills the container and starts it again.",
    "spec.containers.readinessProbe.exec": "Run a command inside the container; exit code 0 = success. httpGet and tcpSocket probes work the same way.",
    "spec.containers.livenessProbe.exec": "Run a command inside the container; exit code 0 = success. Here: does /tmp/healthy exist?",
    "spec.containers.livenessProbe.initialDelaySeconds": "Wait this long after the container starts before the first check.",
    "spec.containers.readinessProbe.initialDelaySeconds": "Wait this long after the container starts before the first check.",
    "spec.containers.livenessProbe.periodSeconds": "How often to check.",
    "spec.containers.readinessProbe.periodSeconds": "How often to check.",
    "spec.containers.livenessProbe.failureThreshold": "How many failures in a row count as “down” (default 3).",
    "spec.containers.readinessProbe.failureThreshold": "How many failures in a row count as “not ready” (default 3).",
    "spec.containers.resources.limits": "The most the container may use. Going over the memory limit gets it killed (OOMKilled); going over the CPU limit only slows it down (throttling).",
    "spec.containers.resources.limits.memory": "Hard memory cap. Use more and the kernel kills the container: reason OOMKilled, exit code 137.",
    "spec.containers.resources.requests.memory": "What the scheduler reserves on a node for this container.",
    "spec.containers.args": "Arguments passed to the command (or to the image's entrypoint).",
    "status.containerStatuses.lastState.terminated.reason": "Why the previous run ended: Error (the app exited), OOMKilled (over its memory limit), Completed …",
    "spec.unschedulable": "Set by kubectl cordon. The scheduler skips this node; pods already on it keep running.",
    "Node:spec.taints": "A taint repels pods that don't tolerate it. node.kubernetes.io/unreachable is added by the node controller when a node stops reporting.",
    "Node:status.conditions": "Node health as reported by its kubelet. Ready=Unknown means the kubelet stopped reporting (the node lifecycle controller set it).",
    "ConfigMap:data": "Plain key/value settings. Stored in etcd as is. No controller acts on a ConfigMap: pods read it when they start (env) or get it as files (volume).",
    "ConfigMap:metadata.name": "Pods refer to the ConfigMap by this name (configMapKeyRef, configMapRef, or a configMap volume).",
    "Secret:data": "Values are base64-encoded. That's an encoding, not encryption: anyone who can read the Secret can decode it. Protect Secrets with RBAC and encryption at rest.",
    "Secret:type": "Opaque = arbitrary user data. Other types (kubernetes.io/tls, kubernetes.io/dockerconfigjson …) have required keys.",
    "spec.containers.env": "Environment variables for the container, set once when the container starts. A later change to the ConfigMap/Secret does NOT reach a running container's env.",
    "spec.containers.env.valueFrom": "Take the value from somewhere else: a key in a ConfigMap (configMapKeyRef) or Secret (secretKeyRef), or a pod field.",
    "spec.containers.env.valueFrom.configMapKeyRef": "One key of a ConfigMap. If the ConfigMap or key is missing, the container can't start: CreateContainerConfigError.",
    "spec.containers.env.valueFrom.secretKeyRef": "One key of a Secret. The container sees the decoded value, not base64.",
    "spec.containers.envFrom": "Every key of a ConfigMap/Secret becomes an env var.",
    "spec.containers.volumeMounts": "Where a volume appears inside the container. A ConfigMap volume shows each key as a file.",
    "spec.containers.volumeMounts.mountPath": "The directory inside the container.",
    "spec.volumes": "Volumes the pod's containers can mount. configMap / secret volumes are filled by the kubelet and refreshed on its periodic sync (not instantly).",
    "spec.volumes.configMap": "Fill this volume with the keys of a ConfigMap (one file per key). Updated in place when the ConfigMap changes, after a delay.",
    "spec.volumes.secret": "Fill this volume with the decoded keys of a Secret. Kept in memory (tmpfs) on the node, never written to its disk.",
    "spec.template.metadata.annotations": "Annotations on the pod template. Changing one (kubectl rollout restart sets restartedAt) changes the template hash, so the Deployment rolls out new pods.",
    "Ingress:spec.ingressClassName": "Which Ingress controller should handle this Ingress. nginx = the ingress-nginx controller. No controller for the class = nothing happens.",
    "Ingress:spec.rules": "HTTP routing rules: optional host, then paths. Each path sends matching requests to a Service.",
    "Ingress:spec.rules.host": "Match on the Host header. No host = every host (shown as * in kubectl get).",
    "Ingress:spec.rules.http.paths": "The longest matching path wins.",
    "Ingress:spec.rules.http.paths.path": "The URL path to match.",
    "Ingress:spec.rules.http.paths.pathType": "Prefix: /api matches /api and /api/x (whole path segments, not /apix). Exact: only that path.",
    "Ingress:spec.rules.http.paths.backend": "Where matching requests go: a Service and port. The controller sends traffic straight to that Service's ready pod IPs (from its EndpointSlices).",
    "Ingress:status.loadBalancer": "Written by the Ingress controller: the address clients use. Empty until a controller picks the Ingress up.",
    "IngressClass:spec.controller": "Which controller implements this class. Ingresses pick a class with spec.ingressClassName.",
    "HorizontalPodAutoscaler:spec.scaleTargetRef": "What to scale. The HPA only changes the target's replicas (through its /scale subresource).",
    "HorizontalPodAutoscaler:spec.minReplicas": "Never scale below this.",
    "HorizontalPodAutoscaler:spec.maxReplicas": "Never scale above this.",
    "HorizontalPodAutoscaler:spec.metrics": "What to look at. Here: average CPU use as a percentage of the pods' CPU requests.",
    "HorizontalPodAutoscaler:spec.metrics.resource.target.averageUtilization": "Target CPU use, as a % of requests. desiredReplicas = ceil(currentReplicas × current% / target%).",
    "HorizontalPodAutoscaler:status.currentMetrics": "The last value the HPA read from the Metrics API (metrics-server).",
    "HorizontalPodAutoscaler:status.currentReplicas": "Replicas when the HPA last looked.",
    "HorizontalPodAutoscaler:status.desiredReplicas": "What the HPA decided. It scales up right away; it scales down only to the highest recommendation of the last 5 minutes.",
    "HorizontalPodAutoscaler:status.conditions": "AbleToScale (can it change the scale, or is it holding?), ScalingActive (does it have metrics?), ScalingLimited (hit min/max?).",
    "HorizontalPodAutoscaler:status.lastScaleTime": "When the HPA last changed the replica count.",
    // storage
    "PersistentVolumeClaim:kind": "A request for storage: \"I need 1Gi I can write to\". Pods mount the claim by name; the cluster finds or makes a PersistentVolume for it.",
    "PersistentVolumeClaim:spec.accessModes": "ReadWriteOnce (RWO) = one node at a time may mount it read-write. ReadWriteMany needs storage that supports it (e.g. NFS); local-path does not.",
    "PersistentVolumeClaim:spec.resources.requests.storage": "How much space you ask for. The provisioner makes a volume at least this big. (local-path doesn't enforce the size: it's a plain directory.)",
    "PersistentVolumeClaim:spec.storageClassName": "Which StorageClass makes the volume. Left out → the default class fills it in (kind: \"standard\").",
    "PersistentVolumeClaim:spec.volumeName": "The PV this claim is bound to. Set by the PV controller when it binds them.",
    "PersistentVolumeClaim:spec.volumeMode": "Filesystem = mounted as a directory. Block = a raw device.",
    "PersistentVolumeClaim:status.phase": "Pending (no volume yet: with WaitForFirstConsumer it waits for a pod), Bound (has a PV), Lost (its PV disappeared).",
    "PersistentVolumeClaim:metadata.finalizers": "kubernetes.io/pvc-protection: while a pod uses the claim, deleting it only marks it Terminating. The pvc-protection controller lets it go when no pod uses it.",
    "PersistentVolumeClaim:metadata.annotations": "volume.kubernetes.io/selected-node = the node the scheduler picked for the first pod (WaitForFirstConsumer). storage-provisioner = who must make the volume.",
    "PersistentVolume:kind": "A piece of real storage (here: a directory on one node). Usually made on demand by a provisioner for one PVC, then bound to it.",
    "PersistentVolume:spec.claimRef": "The PVC this volume belongs to (name + uid). Set by the provisioner; the PV controller binds them.",
    "PersistentVolume:spec.hostPath": "Where the data really lives: a directory on the node's disk (/var/local-path-provisioner/...).",
    "PersistentVolume:spec.nodeAffinity": "Only pods on this node can use the volume, because the data is on that node's disk. The scheduler places pods of this claim there.",
    "PersistentVolume:spec.persistentVolumeReclaimPolicy": "What happens when the PVC is deleted. Delete = the volume and the data go too. Retain = the PV stays (Released) with the data, for an admin to clean up.",
    "PersistentVolume:status.phase": "Available (free), Bound (to a claim), Released (claim deleted, data maybe still there), Failed.",
    "PersistentVolume:metadata.finalizers": "kubernetes.io/pv-protection: a PV can't be removed while it's bound to a claim.",
    "StorageClass:kind": "A recipe for making volumes: which provisioner, its parameters, the reclaim policy and when to bind. PVCs pick a class by name.",
    "StorageClass:provisioner": "Who makes the volumes. rancher.io/local-path = kind's local-path-provisioner (a directory on a node). Clouds use CSI drivers like ebs.csi.aws.com.",
    "StorageClass:volumeBindingMode": "WaitForFirstConsumer = make the volume only when a pod needs it, on that pod's node. Immediate = make and bind it right away.",
    "StorageClass:reclaimPolicy": "Copied into each PV it makes. Delete (the default) removes the data with the claim.",
    "StorageClass:metadata.annotations": "storageclass.kubernetes.io/is-default-class: \"true\" = PVCs without a storageClassName get this class.",
    // network policy
    "NetworkPolicy:kind": "Firewall rules for pods, by label. Once a policy selects a pod for Ingress, only traffic its rules allow can reach that pod.",
    "NetworkPolicy:spec.podSelector": "Which pods this policy protects. {} = every pod in the namespace.",
    "NetworkPolicy:spec.policyTypes": "Ingress = rules for traffic coming in. Egress = rules for traffic going out. A selected pod with no matching allow rule gets nothing.",
    "NetworkPolicy:spec.ingress": "Allow rules (there are no deny rules). Each rule lists sources (from) and optionally ports. No rules at all = deny all incoming traffic.",
    "NetworkPolicy:spec.ingress.from": "Who may connect: podSelector (pods in this namespace with these labels), namespaceSelector, or ipBlock.",
    "NetworkPolicy:spec.ingress.ports": "Which ports the rule opens. Left out = all ports."
  };

  function doc(kind, path) {
    var p = path.replace(/\[\]/g, "");
    return DOC[kind + ":" + p] || DOC[p] || null;
  }

  KL.yaml = { lines: lines, doc: doc };
})();
