/* Lesson 5 · Rolling update + rollback.
 * Based on kubernetes.io "Deployments" (Updating a Deployment, maxSurge/maxUnavailable defaults of 25%,
 * revisionHistoryLimit, Rolling Back a Deployment, failed rollouts / progressDeadlineSeconds).
 */
(function () {
  "use strict";

  KL.lesson({
    id: "rolling-update", group: "Basics", name: "Rolling update + rollback", tag: "New version, zero downtime, undo",
    prelude: [{ kubectl: "apply -f web.yaml", objects: [KL.WEB] }],
    overview: {
      text: [
        "web runs nginx:1.27 with 3 replicas. You’ll release nginx:1.28, then release a broken version, then roll back.",
        "The Deployment never edits running pods. It creates a new ReplicaSet for the new pod template and moves replicas from the old one to the new one a few at a time."
      ],
      facts: [["Starting point", "web: nginx:1.27 × 3"], ["Strategy", "RollingUpdate"], ["Defaults", "maxSurge 25%, maxUnavailable 25%"]]
    },
    steps: [
      {
        title: "Change the image: nginx:1.27 → 1.28",
        highlight: ["cm"],
        text: [
          "`kubectl set image` edits the pod template. New template, new hash, so the Deployment controller creates a new ReplicaSet (revision 2).",
          "With 3 replicas, maxSurge 25% rounds up to 1 extra pod and maxUnavailable 25% rounds down to 0. So the controller adds 1 new pod, waits until it’s Ready, removes 1 old pod, and repeats. There are never fewer than 3 ready pods, so users never see downtime."
        ],
        facts: [["New ReplicaSet", "revision 2"], ["maxSurge", "1 extra pod at a time"], ["maxUnavailable", "0 → always 3 ready"]],
        actions: [{ kubectl: "set image deployment/web nginx=nginx:1.28", until: 60 }, { kubectl: "rollout status deployment/web" }, { select: "Deployment/default/web" }]
      },
      {
        title: "Two ReplicaSets now",
        highlight: [],
        text: [
          "The old ReplicaSet is still there, scaled to 0. The Deployment keeps up to 10 of them (revisionHistoryLimit), each one a full copy of an older pod template.",
          "That’s why rolling back is cheap: it just scales an old ReplicaSet up again."
        ],
        facts: [["Old ReplicaSet", "0 replicas, kept"], ["Kept", "up to 10 (revisionHistoryLimit)"], ["Revision", "annotation deployment.kubernetes.io/revision"]],
        actions: [{ kubectl: "get rs -o wide" }, { kubectl: "rollout history deployment/web" }, { select: "first:ReplicaSet" }]
      },
      {
        title: "A bad release: nginx:1.99",
        highlight: ["kubelet"],
        text: [
          "That tag doesn’t exist. The new ReplicaSet (revision 3) gets 1 pod, and its kubelet can’t pull the image: ErrImagePull, then ImagePullBackOff, retrying with growing waits.",
          "Because the new pod never becomes Ready and maxUnavailable is 0, the controller never removes an old pod. Users are still served by the 3 nginx:1.28 pods. The rollout is simply stuck. (After progressDeadlineSeconds, 10 minutes, the Deployment would get Progressing=False with reason ProgressDeadlineExceeded.)"
        ],
        facts: [["New pod", "ImagePullBackOff"], ["Old pods", "still 3 ready"], ["rollout status", "waits forever"]],
        actions: [{ kubectl: "set image deployment/web nginx=nginx:1.99", until: 40 }, { kubectl: "get pods" }, { kubectl: "rollout status deployment/web" }, { select: "{pod:web:3}" }]
      },
      {
        title: "Roll back",
        highlight: ["kubectl", "cm"],
        text: [
          "`kubectl rollout undo` reads the ReplicaSets, takes the pod template of the previous revision (nginx:1.28) and writes it back into the Deployment.",
          "The controller sees that template already has a ReplicaSet, so it reuses it: that ReplicaSet becomes revision 4 and the broken one is scaled to 0, which deletes its pod. History now reads 1, 3, 4: revision 2 lives on as 4."
        ],
        facts: [["Undo", "template ← previous revision"], ["Reused", "the nginx:1.28 ReplicaSet (now rev 4)"], ["Broken pod", "deleted"]],
        actions: [{ kubectl: "rollout undo deployment/web", until: 30 }, { kubectl: "rollout history deployment/web" }, { kubectl: "get rs -o wide" }, { select: "Deployment/default/web" }]
      }
    ],
    outro: {
      title: "Safe releases",
      text: [
        "A rollout is the Deployment controller shifting replicas between ReplicaSets, a few at a time, gated by readiness. A bad version stalls instead of taking everything down, and undo is just scaling an old ReplicaSet back up.",
        "Readiness is what makes this safe. Lesson 8 adds readiness probes, so “Ready” means “actually serving”, not just “process started”."
      ],
      facts: [["Next", "Lesson 6: Services + DNS"]],
      tryit: {
        intro: "On kind, with web from lesson 2. Watch the ReplicaSets change in a second terminal.",
        cmds: [
          "kubectl get rs -w                                   # terminal 2",
          "",
          "kubectl set image deployment/web nginx=nginx:1.28",
          "kubectl rollout status deployment/web",
          "kubectl rollout history deployment/web",
          "",
          "kubectl set image deployment/web nginx=nginx:1.99",
          "kubectl get pods                                    # one ImagePullBackOff, 3 still Running",
          "kubectl rollout status deployment/web --timeout=20s",
          "kubectl rollout undo deployment/web",
          "kubectl rollout history deployment/web"
        ],
        notice: [
          "During the update: DESIRED moves 1 at a time from the old ReplicaSet to the new one.",
          "The bad release never touches the 3 working pods.",
          "After undo, history shows 1, 3, 4. The old revision number is reused as the newest."
        ]
      }
    }
  });
})();
