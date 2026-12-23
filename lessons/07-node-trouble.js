/* Lesson 7 · Node trouble: cordon, drain, uncordon, and a node that dies.
 * Based on kubernetes.io "Safely Drain a Node", "Nodes" (node status, node controller, heartbeats/Leases),
 * "Taints and Tolerations" (node.kubernetes.io/unreachable, taint-based evictions, default tolerationSeconds 300).
 */
(function () {
  "use strict";

  var WEB6 = KL.simutil.clone(KL.WEB);
  WEB6.spec.replicas = 6;

  KL.lesson({
    id: "node-trouble", group: "Basics", name: "Node trouble", tag: "Cordon, drain, and a node that dies",
    prelude: [{ kubectl: "apply -f web.yaml", objects: [WEB6] }],
    overview: {
      text: [
        "web runs 6 pods, 2 on each worker. First you take a node out of service the polite way (cordon, drain) like before maintenance. Then a node dies without warning, and you watch how Kubernetes notices and recovers.",
        "Watch the node boxes: dashed orange = cordoned, grey with red = NotReady."
      ],
      facts: [["Starting point", "web × 6 (2 per worker)"], ["Polite", "cordon → drain → uncordon"], ["Rude", "the machine stops (docker stop)"]]
    },
    steps: [
      {
        title: "Cordon a node",
        highlight: ["kubectl", "api"],
        text: [
          "`kubectl cordon` sets one field on the Node: spec.unschedulable = true. The scheduler will skip it from now on.",
          "Nothing else happens: the 2 pods already on kind-worker keep running. Cordon means “no new pods”, not “empty it”."
        ],
        facts: [["Changes", "spec.unschedulable: true"], ["kubectl shows", "Ready,SchedulingDisabled"], ["Existing pods", "keep running"]],
        actions: [{ kubectl: "cordon kind-worker" }, { kubectl: "get nodes" }, { select: "Node//kind-worker" }]
      },
      {
        title: "New pods avoid it",
        highlight: ["sched"],
        text: "Scale web from 6 to 8. The scheduler filters out the cordoned node, so both new pods go to kind-worker2 and kind-worker3.",
        facts: [["Scale", "6 → 8"], ["New pods", "only on worker2 / worker3"], ["Filter", "unschedulable nodes are skipped"]],
        actions: [{ kubectl: "scale deployment web --replicas=8" }, { kubectl: "get pods -o wide" }]
      },
      {
        title: "Drain it",
        highlight: ["kubectl", "cm", "sched"],
        text: [
          "`kubectl drain` cordons the node (already done) and then evicts every pod on it. Each eviction is a graceful delete, so the ReplicaSet controller immediately creates replacements, which land on the other nodes.",
          "DaemonSet pods (kube-proxy, kindnet) are skipped with --ignore-daemonsets: they belong to the node. A PodDisruptionBudget can make drain wait so an app never drops below a minimum."
        ],
        facts: [["Evicted", "the 2 web pods on kind-worker"], ["Replaced", "on worker2 / worker3"], ["Skipped", "DaemonSet pods"]],
        actions: [{ kubectl: "drain kind-worker --ignore-daemonsets" }, { kubectl: "get pods -o wide" }]
      },
      {
        title: "Uncordon: nothing moves back",
        highlight: ["nodes"],
        text: [
          "Maintenance done. `kubectl uncordon` clears spec.unschedulable, so the node can take pods again.",
          "But Kubernetes does not rebalance: running pods stay where they are. kind-worker stays empty until new pods are created (a scale-up, a rollout, a replacement)."
        ],
        facts: [["Changes", "spec.unschedulable removed"], ["Moves pods back?", "No"], ["Fills up when", "new pods are scheduled"]],
        actions: [{ kubectl: "uncordon kind-worker" }, { kubectl: "get pods -o wide" }]
      },
      {
        title: "A node dies",
        highlight: ["cm", "nodes"],
        text: [
          "Now kind-worker2’s machine stops (in kind: its Docker container). Its kubelet can no longer send heartbeats (a Lease it renews every 10 s) or status.",
          "The node lifecycle controller notices after about 40 s (node-monitor-grace-period). It sets the node’s Ready condition to Unknown, adds the node.kubernetes.io/unreachable taints, and marks the pods on it not Ready, so Services stop sending them traffic. The pods are not replaced yet."
        ],
        facts: [["After ~40 s", "Node Ready = Unknown"], ["Taints", "unreachable:NoSchedule + NoExecute"], ["Its pods", "not Ready, not replaced yet"]],
        actions: [{ docker: "stop kind-worker2", until: 60 }, { kubectl: "get nodes" }, { kubectl: "get pods -o wide" }, { select: "Node//kind-worker2" }]
      },
      {
        title: "Five minutes later: eviction",
        highlight: ["cm", "sched"],
        text: [
          "Every pod gets a default toleration: stay on an unreachable node for 300 s, in case it’s a short blip. When that runs out, the taint eviction controller deletes them.",
          "They show Terminating and stay that way: nobody can confirm they stopped, because their kubelet is gone. But the ReplicaSet already counts them as gone and creates replacements on the healthy nodes."
        ],
        facts: [["Toleration", "unreachable for 300 s"], ["Old pods", "Terminating (stuck)"], ["Replacements", "on worker / worker3"]],
        actions: [{ sleep: 310 }, { kubectl: "get pods -o wide" }]
      },
      {
        title: "The node comes back",
        highlight: ["kubelet", "cm"],
        text: [
          "The machine starts again. Its kubelet reports Ready, the node controller removes the unreachable taints, and the kubelet catches up on what it missed: those pods were deleted, so it cleans them up for good.",
          "The replacements stay where they are. kind-worker2 is empty but healthy, ready for new pods."
        ],
        facts: [["Kubelet", "reports Ready again"], ["Taints", "removed"], ["Stuck pods", "finally removed"]],
        actions: [{ docker: "start kind-worker2" }, { kubectl: "get nodes" }, { kubectl: "get pods -o wide" }]
      }
    ],
    outro: {
      title: "Nodes come and go",
      text: [
        "Planned work: cordon (no new pods), drain (move them), uncordon (open again). Kubernetes never moves running pods back on its own.",
        "Unplanned failure: heartbeats stop → after ~40 s NotReady + taints + pods not Ready (out of Services) → after 300 s eviction → replacements elsewhere. That 5-minute default is why apps that must fail over faster set their own tolerationSeconds."
      ],
      facts: [["Next", "Lesson 8: probes + limits"]],
      tryit: {
        intro: "On kind with web from lesson 2 (scale it to 6 first). Keep `kubectl get nodes,pods -o wide -w` running in another terminal.",
        cmds: [
          "kubectl scale deployment web --replicas=6",
          "kubectl cordon kind-worker",
          "kubectl drain kind-worker --ignore-daemonsets",
          "kubectl uncordon kind-worker",
          "",
          "docker stop kind-worker2           # the node 'dies'",
          "kubectl get nodes                  # ~40-50 s later: NotReady",
          "kubectl describe node kind-worker2 | grep -A3 Taints",
          "# wait 5 minutes: pods on it go Terminating, replacements start elsewhere",
          "docker start kind-worker2"
        ],
        notice: [
          "After cordon, the node shows Ready,SchedulingDisabled and its pods keep running.",
          "drain lists each eviction; replacements appear on other nodes.",
          "After docker stop: NotReady and unreachable taints, but pods are only replaced after ~5 minutes.",
          "After docker start, the stuck Terminating pods disappear."
        ]
      }
    }
  });
})();
