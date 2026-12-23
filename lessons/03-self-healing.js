/* Lesson 3 · Self-healing: a deleted pod comes back; a crashing container gets restarted with back-off.
 * Based on kubernetes.io "Pod Lifecycle" (restartPolicy, CrashLoopBackOff back-off 10s → 5 min),
 * "Termination of Pods" (grace period, deletionTimestamp) and "Garbage Collection" (ownerReferences).
 */
(function () {
  "use strict";

  var CRASHY = {
    apiVersion: "apps/v1", kind: "Deployment",
    metadata: { name: "crashy", labels: { app: "crashy" } },
    spec: {
      replicas: 1,
      selector: { matchLabels: { app: "crashy" } },
      template: {
        metadata: { labels: { app: "crashy" } },
        spec: { containers: [{ name: "app", image: "busybox:1.36", command: ["sh", "-c", "echo booting...; sleep 3; exit 1"] }] }
      }
    }
  };
  var CRASHY_YAML = [
    "apiVersion: apps/v1",
    "kind: Deployment",
    "metadata:",
    "  name: crashy",
    "spec:",
    "  replicas: 1",
    "  selector:",
    "    matchLabels:",
    "      app: crashy",
    "  template:",
    "    metadata:",
    "      labels:",
    "        app: crashy",
    "    spec:",
    "      containers:",
    "      - name: app",
    "        image: busybox:1.36",
    "        command: [\"sh\", \"-c\", \"echo booting...; sleep 3; exit 1\"]"
  ].join("\n");
  KL.CRASHY = CRASHY; KL.CRASHY_YAML = CRASHY_YAML;

  KL.lesson({
    id: "self-healing", group: "Basics", name: "Self-healing", tag: "Delete a pod, crash a container",
    prelude: [{ kubectl: "apply -f web.yaml", objects: [KL.WEB] }],
    overview: {
      text: [
        "The web Deployment from lesson 2 is running (3 pods). Now break things on purpose.",
        "First you delete a pod by hand and watch the ReplicaSet controller replace it. Then you deploy an app that crashes on start and watch the kubelet restart it, waiting a little longer each time."
      ],
      facts: [["Starting point", "web: 3/3 running"], ["Heals", "missing pods (ReplicaSet), crashed containers (kubelet)"], ["Doesn't heal", "your bug"]]
    },
    steps: [
      {
        title: "Delete a pod by hand",
        highlight: ["kubectl", "api", "cm"],
        text: [
          "The API server doesn’t remove a running pod right away. It sets metadata.deletionTimestamp (30 s grace period by default) and the pod shows as Terminating.",
          "Two components react to that one change, in parallel: the kubelet on that node stops the container (SIGTERM, then it confirms the pod is gone), and the ReplicaSet controller sees only 2 live pods out of 3 and creates a replacement. The image is already on that node’s disk, so the new pod starts in a moment."
        ],
        facts: [["Request", "DELETE /api/v1/namespaces/default/pods/…"], ["Kubelet", "Killing → confirms deletion"], ["ReplicaSet", "SuccessfulCreate (replacement)"]],
        actions: [{ select: "{pod:web:0}" }, { kubectl: "delete pod {pod:web:0}" }, { select: "{pod:web:2}" }]
      },
      {
        title: "Count again",
        highlight: [],
        text: [
          "Still 3 pods. One is seconds old and has a new name and IP. You can’t delete a Deployment’s pods for good: the ReplicaSet controller keeps counting and fixing.",
          "To really remove pods, change what you asked for (scale the Deployment down) or delete the Deployment."
        ],
        facts: [["Pods", "3 (one brand new)"], ["New pod", "new name, new IP"], ["To stop it", "scale down or delete the Deployment"]],
        actions: [{ kubectl: "get pods -o wide" }, { select: "first:ReplicaSet" }]
      },
      {
        title: "Deploy an app that crashes",
        highlight: ["kubelet"],
        text: [
          "This container prints “booting...”, waits 3 seconds and exits with code 1. Pods from a Deployment use restartPolicy: Always, so the kubelet restarts the container every time it dies, but it waits longer each time: 10 s, 20 s, 40 s … up to 5 minutes. That waiting is what STATUS CrashLoopBackOff means.",
          "Watch the pod chip flip between Running, Error and CrashLoop, and the restart counter (↻) go up. The clock skips ahead while the kubelet waits."
        ],
        code: ["crashy.yaml", CRASHY_YAML],
        facts: [["Exit code", "1 (the app failed)"], ["Back-off", "10 s → 20 s → 40 s … max 5 min"], ["Events", "BackOff (Warning)"]],
        actions: [{ kubectl: "apply -f crashy.yaml", objects: [CRASHY], until: 75 }, { select: "{pod:crashy:0}" }]
      },
      {
        title: "Read the clues",
        highlight: [],
        text: [
          "RESTARTS shows how many times it died. `kubectl logs --previous` shows the output of the last run that crashed (the current one may not have printed anything yet). In the pod’s YAML, lastState.terminated has the exit code, and state.waiting has the back-off message.",
          "Kubernetes heals the process, not the bug: it will keep restarting this container forever. The fix is a new image or command (lesson 5) or deleting it."
        ],
        facts: [["Look at", "RESTARTS, logs --previous, lastState"], ["Exit code 1", "the app itself failed"], ["Exit code 137", "killed, often OOM (lesson 8)"]],
        actions: [{ kubectl: "get pods" }, { kubectl: "logs {pod:crashy:0} --previous" }]
      },
      {
        title: "Clean up: delete the Deployment",
        highlight: ["cm"],
        text: [
          "Deleting the Deployment removes only the Deployment object. The garbage collector (also in the controller manager) then finds the ReplicaSet whose owner is gone and deletes it, and then the pod whose owner is gone. That’s ownerReferences at work."
        ],
        facts: [["You delete", "Deployment crashy"], ["Garbage collector", "ReplicaSet, then Pod"], ["Follows", "metadata.ownerReferences"]],
        actions: [{ kubectl: "delete deployment crashy" }, { kubectl: "get pods" }]
      }
    ],
    outro: {
      title: "Two healers",
      text: [
        "The ReplicaSet controller keeps the number of pods right; the kubelet keeps containers running inside them. Both just compare what should be with what is, over and over.",
        "Neither can fix a broken app. When you see CrashLoopBackOff, read the logs of the previous run and the exit code."
      ],
      facts: [["Next", "Lesson 4: scaling"]],
      tryit: {
        intro: "On your kind cluster (web from lesson 2 still running). Keep `kubectl get pods -w` open in a second terminal.",
        cmds: [
          "kubectl get pods -w                     # terminal 2",
          "",
          "kubectl delete pod <one-of-the-web-pods>",
          "kubectl get pods -o wide",
          "",
          "kubectl create deployment crashy --image=busybox:1.36 -- sh -c \"echo booting...; sleep 3; exit 1\"",
          "kubectl get pods                        # wait a minute, run it again",
          "kubectl logs deploy/crashy --previous",
          "kubectl describe pod -l app=crashy      # see Last State, Exit Code, Events",
          "kubectl delete deployment crashy"
        ],
        notice: [
          "The deleted pod shows Terminating while a new one is already starting.",
          "RESTARTS climbs, and the time between restarts grows (10s, 20s, 40s …).",
          "describe shows Last State: Terminated, Reason: Error, Exit Code: 1, and a BackOff warning event.",
          "After deleting the Deployment, its ReplicaSet and pod disappear too."
        ]
      }
    }
  });
})();
