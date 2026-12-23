/* Lesson 0 · Containers & Kubernetes: what a container is, and why Kubernetes exists.
 * For complete beginners. Based on kubernetes.io "Overview" (what Kubernetes is and what it does)
 * and "Pods"; the demo uses kubectl run (a bare pod) and a Deployment (a pod that comes back).
 */
(function () {
  "use strict";

  KL.lesson({
    id: "intro", group: "Start here", name: "Containers & Kubernetes", tag: "Why Kubernetes exists",
    overview: {
      text: [
        "Before Kubernetes, the classic problem: an app works on one machine and breaks on another, because a library, a version or a setting is different.",
        "Containers fix that: you package the app with everything it needs, once, and it runs the same everywhere. Kubernetes is the next step: it runs lots of containers across lots of machines and keeps them running for you. This lesson explains both in plain words, then shows Kubernetes doing it."
      ],
      facts: [["Image", "the app + everything it needs, packaged"], ["Container", "a running copy of an image"], ["Kubernetes", "runs and looks after containers on many machines"]]
    },
    steps: [
      {
        title: "Image and container",
        highlight: ["kubectl"],
        text: [
          "An image is a package: your app plus its libraries and settings, frozen into layers. nginx:1.27 is an image (nginx, version 1.27), stored in a registry like Docker Hub.",
          "A container is a running copy of an image: an ordinary process on the machine, but isolated, with its own files and network. `docker run nginx:1.27` starts one. Ten containers from the same image are ten identical copies."
        ],
        facts: [["Image", "a package (read-only)"], ["Container", "a running copy of it (a process)"], ["Registry", "where images are stored (e.g. Docker Hub)"]]
      },
      {
        title: "Many containers, many machines",
        highlight: ["nodes"],
        text: [
          "One container on your laptop is easy. A real app is many containers (several copies of the web server, an API, a database …) on many machines. Now the questions pile up:",
          "Which machine has room for this container? What happens when one crashes at 3 a.m., or a whole machine dies? How do you ship version 2 without downtime? How does the web server find the API when containers keep moving?"
        ],
        facts: [["Placement", "which machine has room?"], ["Failures", "who restarts crashed containers?"], ["Updates, discovery", "zero downtime, finding each other"]]
      },
      {
        title: "Kubernetes: say what you want",
        highlight: ["kubectl", "api", "sched", "kubelet"],
        text: [
          "With Kubernetes you don’t start containers yourself. You describe what you want (“one nginx container”) and Kubernetes makes it happen: the API server stores your request, the scheduler picks a machine (a node), and that node’s kubelet starts the container.",
          "Kubernetes wraps containers in a Pod, the smallest thing it runs. Watch the arrows: this is the whole pattern you’ll see in every lesson."
        ],
        facts: [["You write", "what you want"], ["Kubernetes", "picks a node and starts it"], ["Pod", "one or more containers, run together"]],
        actions: [
          { kubectl: "run hello --image=nginx:1.27" },
          { kubectl: "get pods -o wide" },
          { select: "Pod/default/hello", until: 0 }
        ]
      },
      {
        title: "A pod on its own doesn’t come back",
        highlight: ["kubectl", "api"],
        text: [
          "Delete that pod and it’s simply gone. Nothing asked Kubernetes to keep one running; you only asked it to start one.",
          "That’s why you almost never create pods directly."
        ],
        facts: [["Bare pod", "deleted = gone"], ["Nobody", "is watching over it"], ["Fix", "ask for a Deployment instead"]],
        actions: [
          { kubectl: "delete pod hello" },
          { kubectl: "get pods" }
        ]
      },
      {
        title: "Desired state: it keeps it that way",
        highlight: ["cm", "sched", "kubelet"],
        text: [
          "A Deployment says “keep 2 copies of this running”. That’s the desired state. Controllers in the control plane compare it with what actually runs, all the time, and fix any difference.",
          "Delete one of the pods: a replacement appears within a second. This loop (want → compare → fix) is the heart of Kubernetes. Lesson 2 shows each step of it."
        ],
        facts: [["Desired state", "2 copies of nginx"], ["A pod is deleted", "a controller makes a new one"], ["The loop", "want → compare → fix, forever"]],
        actions: [
          { kubectl: "create deployment hello --image=nginx:1.27 --replicas=2" },
          { kubectl: "get pods" },
          { kubectl: "delete pod {pod:hello:0}" },
          { kubectl: "get pods" }
        ]
      },
      {
        title: "Your practice cluster",
        highlight: ["nodes"],
        text: [
          "The picture is a kind cluster (Kubernetes IN Docker): four nodes, each one a Docker container on your Mac. One is the control plane (the brain), three are workers (where pods run). It behaves like a real cluster, it’s just small.",
          "Hover any shape in the picture to see what it is. Hover a dotted word in this text for a quick definition, or open the Glossary from the sidebar."
        ],
        facts: [["kind", "Kubernetes IN Docker"], ["Nodes", "1 control plane + 3 workers"], ["Stuck on a word?", "hover it, or press G for the Glossary"]],
        actions: [{ kubectl: "get nodes" }]
      }
    ],
    outro: {
      title: "Containers, and the thing that runs them",
      text: [
        "An image packages an app, a container runs it, a pod wraps containers, and Kubernetes keeps the pods you asked for running across many machines by comparing what you want with what exists, again and again.",
        "Next, Lesson 1 tours each part of the cluster. Take it slowly; the Slow speed (bottom right) helps."
      ],
      facts: [["Next", "Lesson 1: Cluster tour"]],
      tryit: {
        intro: "You need Docker Desktop running. Then install kind and kubectl with Homebrew.",
        cmds: [
          "brew install kind kubectl",
          "kind create cluster              # one node is enough to start",
          "kubectl get nodes",
          "",
          "kubectl run hello --image=nginx:1.27",
          "kubectl get pods -w              # watch it start; Ctrl+C to stop",
          "kubectl delete pod hello",
          "",
          "kubectl create deployment hello --image=nginx:1.27 --replicas=2",
          "kubectl delete pod -l app=hello --wait=false; kubectl get pods   # new ones appear"
        ],
        notice: [
          "The STATUS column: Pending → ContainerCreating → Running.",
          "After deleting the Deployment's pods, new pod names appear: they're replacements, not the same pods."
        ]
      }
    }
  });
})();
