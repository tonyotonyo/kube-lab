/* Lesson 4 · Scaling: more replicas, spreading across nodes, Pending when nothing fits, scaling down.
 * Based on kubernetes.io "Deployments → Scaling", "Resource Management for Pods and Containers"
 * (requests are what the scheduler reserves) and "ReplicaSet → scaling down" (which pods go first).
 */
(function () {
  "use strict";

  var API = {
    apiVersion: "apps/v1", kind: "Deployment",
    metadata: { name: "api", labels: { app: "api" } },
    spec: {
      replicas: 2,
      selector: { matchLabels: { app: "api" } },
      template: {
        metadata: { labels: { app: "api" } },
        spec: { containers: [{ name: "nginx", image: "nginx:1.27", resources: { requests: { cpu: "500m" } } }] }
      }
    }
  };
  KL.API = API;

  KL.lesson({
    id: "scaling", group: "Basics", name: "Scaling", tag: "More pods, and when they don’t fit",
    prelude: [{ kubectl: "apply -f api.yaml", objects: [API] }],
    overview: {
      text: [
        "A Deployment called api is running 2 pods. Each pod requests 500m CPU (half a core), and each worker can hand out 2 CPUs.",
        "Scale it up, see where the scheduler puts the new pods, ask for more than fits, then scale back down."
      ],
      facts: [["Starting point", "api: 2 pods"], ["Each pod requests", "cpu: 500m"], ["Each worker allocatable", "cpu: 2 → room for 4 pods"]]
    },
    steps: [
      {
        title: "Scale up: 2 → 6",
        highlight: ["cm", "sched"],
        text: [
          "`kubectl scale` only changes one number: spec.replicas on the Deployment. Everything else is the usual chain: the Deployment controller sets its ReplicaSet to 6, the ReplicaSet controller creates 4 pods, the scheduler places them.",
          "The scheduler prefers spreading pods of the same app across nodes, so you end up with 2 per worker. Nodes that already have nginx:1.27 start it from cache; the third node has to pull it first."
        ],
        facts: [["Request", "PATCH …/deployments/api/scale"], ["Event", "ScalingReplicaSet 2 → 6"], ["Placement", "2 pods per worker"]],
        actions: [{ kubectl: "scale deployment api --replicas=6" }, { kubectl: "get pods -o wide" }]
      },
      {
        title: "How full is a node?",
        highlight: ["nodes"],
        text: [
          "Requests are reservations. The scheduler adds up the CPU requested by every pod on a node and only places a new pod if it still fits under the node’s allocatable CPU. Actual usage doesn’t matter here.",
          "Each worker has 2 CPUs allocatable and each api pod asks for 0.5, so a worker holds 4. Three workers: 12 pods at most. (The control-plane node doesn’t count: its taint keeps your pods off it.)"
        ],
        facts: [["Per pod", "500m requested"], ["Per worker", "2000m allocatable → 4 pods"], ["Cluster max", "12 api pods"]],
        actions: [{ select: "Node//kind-worker" }]
      },
      {
        title: "Ask for more than fits: 6 → 14",
        highlight: ["sched", "tray"],
        text: [
          "12 pods get a node. The last 2 stay Pending in the unscheduled area: the scheduler tried every node and none had 500m CPU left. It records why as a FailedScheduling warning event: the control-plane node has a taint, and the 3 workers have insufficient CPU.",
          "Pending pods wait until something frees capacity (another pod goes away, or a node is added; in the cloud a cluster autoscaler would add one)."
        ],
        facts: [["Running", "12 (4 per worker)"], ["Pending", "2"], ["Event", "FailedScheduling: Insufficient cpu"]],
        actions: [{ kubectl: "scale deployment api --replicas=14" }, { kubectl: "get pods" }, { select: "pending:first" }]
      },
      {
        title: "Scale down: 14 → 4",
        highlight: ["cm"],
        text: [
          "Now the ReplicaSet has too many pods, so its controller picks which to delete: unscheduled pods first (they disappear immediately; no kubelet has to stop them), then pods that aren’t ready, then pods on the nodes with the most copies, newest first.",
          "Running pods go through the normal graceful shutdown: Terminating, the kubelet stops them, then they’re gone."
        ],
        facts: [["First to go", "Pending pods"], ["Then", "pods on crowded nodes, newest first"], ["Event", "SuccessfulDelete ×10"]],
        actions: [{ kubectl: "scale deployment api --replicas=4" }, { kubectl: "get pods -o wide" }, { select: "Deployment/default/api" }]
      }
    ],
    outro: {
      title: "Replicas are just a number",
      text: [
        "Scaling changes one field. The controllers create or delete pods to match, the scheduler places new ones using CPU requests, and anything that doesn’t fit waits as Pending with a FailedScheduling event that says why.",
        "Setting requests is what makes the scheduler’s decisions meaningful. Without them (BestEffort), it would happily pack everything onto one node."
      ],
      facts: [["Next", "Lesson 5: rolling update + rollback"]],
      tryit: {
        intro: "On kind every node reports all of Docker Desktop’s CPUs, so first check what a worker has and pick a request that fills it. Example below assumes 4 CPUs per node.",
        cmds: [
          "kubectl describe node kind-worker | grep -A6 Allocatable",
          "",
          "kubectl create deployment api --image=nginx:1.27 --replicas=2",
          "kubectl set resources deployment api --requests=cpu=1     # 4 CPUs per node → 4 pods per node",
          "kubectl scale deployment api --replicas=6",
          "kubectl get pods -o wide",
          "kubectl scale deployment api --replicas=14",
          "kubectl get pods | grep Pending",
          "kubectl describe pod <a-pending-pod>                       # Events: FailedScheduling",
          "kubectl scale deployment api --replicas=4",
          "kubectl delete deployment api"
        ],
        notice: [
          "New pods spread across the workers.",
          "Pending pods have no NODE; describe tells you exactly which check failed.",
          "When you scale down, the Pending pods vanish first."
        ]
      }
    }
  });
})();
