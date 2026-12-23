/* Lesson 1 · Cluster tour: what each part of Kubernetes does.
 * Based on kubernetes.io "Kubernetes Components" and "Cluster Architecture"; cluster shape = kind with 3 workers.
 */
(function () {
  "use strict";
  var W = KL.WORKERS;

  KL.lesson({
    id: "tour", group: "Basics", name: "Cluster tour", tag: "What each part does",
    overview: {
      text: [
        "A Kubernetes cluster is a control plane (the brain) plus worker nodes (where your containers run). This picture is a kind cluster: Kubernetes running inside Docker on your Mac, with one control-plane node and three workers.",
        "Step through to meet each part. The one idea to keep: every component talks only to the API server, and the API server is the only one that talks to etcd.",
        "Reading the screen: Cluster (left) is the picture, with two views: ① Data flow and ② Object map. Lesson (right) tells the story of each step. Two more panels sit below, hidden at first: What happened (events and API calls) and Inspector (any object’s YAML). Open them with ▴ Show details when you want to dig in."
      ],
      facts: [["Cluster", "kind: 1 control plane + 3 workers"], ["Control plane", "API server, etcd, scheduler, controller manager"], ["Every node", "kubelet + kube-proxy"], ["Source", "kubernetes.io → Concepts → Components"]]
    },
    steps: [
      {
        title: "Your cluster: four nodes",
        highlight: ["nodes"],
        text: [
          "A node is a machine that can run pods. In kind, each node is a Docker container on your Mac, so the whole cluster fits on one laptop.",
          "The three workers (kind-worker, kind-worker2, kind-worker3) run your apps. The control-plane node runs the cluster's own components and has a taint that keeps your pods off it."
        ],
        facts: [["Workers", W.join(", ")], ["Node IPs", "172.18.0.x (kind's Docker network)"], ["Pod IPs", "10.244.N.x (one range per node)"]],
        actions: [{ kubectl: "get nodes" }]
      },
      {
        title: "API server: the front door",
        highlight: ["api", "kubectl"],
        text: [
          "kube-apiserver is a REST API. kubectl, the scheduler, the controllers and every kubelet are all just clients of it. It checks who you are (authentication), what you may do (authorization, usually RBAC), runs admission (defaults and policies), and stores the result.",
          "Watch the arrows: `kubectl get pods` is an HTTP GET, and the reply is a list. Nothing exists in the default namespace yet."
        ],
        facts: [["Talks to", "everyone (they all call it)"], ["Checks", "authn → authz → admission"], ["Only one that", "reads/writes etcd"]],
        actions: [{ kubectl: "get pods" }]
      },
      {
        title: "etcd: the cluster's memory",
        highlight: ["etcd"],
        text: [
          "etcd is a small, consistent key-value database. Every object (each Deployment, Pod, Node …) is stored there under a key like /registry/pods/default/web-abc12.",
          "If etcd is lost, the cluster forgets everything it was told to run, so real clusters run several etcd members and back them up. Only the API server talks to etcd."
        ],
        facts: [["Stores", "every object, as the source of truth"], ["Keys", "/registry/<type>/<namespace>/<name>"], ["Protect it", "replicas + backups"]]
      },
      {
        title: "Scheduler: picks a node for each pod",
        highlight: ["sched", "tray"],
        text: [
          "kube-scheduler watches for pods that have no node yet (spec.nodeName is empty), like the ones that will wait in the dashed area.",
          "For each pod it filters out nodes that can't run it (not enough CPU, a taint it doesn't tolerate …), scores the rest, and writes its choice back to the API server. It never starts a container itself."
        ],
        facts: [["Watches", "pods with no node"], ["Decides", "filter → score → bind"], ["Writes", "a Binding (sets spec.nodeName)"]]
      },
      {
        title: "Controller manager: many control loops",
        highlight: ["cm"],
        text: [
          "kube-controller-manager runs dozens of controllers in one process: Deployment, ReplicaSet, Node lifecycle, Job, EndpointSlice, garbage collector and more.",
          "Each one is a loop: watch objects, compare what was asked for (spec) with what exists (status), and make one change to close the gap. That loop is how Kubernetes heals itself."
        ],
        facts: [["Pattern", "watch → compare → act"], ["Examples", "Deployment, ReplicaSet, Node, Job"], ["Writes", "only through the API server"]]
      },
      {
        title: "Kubelet: the agent on every node",
        highlight: ["kubelet", "nodes"],
        text: [
          "The kubelet watches the API server for pods assigned to its node. It tells the container runtime (containerd) to create the pod's sandbox, pull images and start containers, then reports their status back.",
          "It also runs health checks (probes) and restarts containers that crash."
        ],
        facts: [["Runs on", "every node"], ["Talks to", "API server + containerd"], ["Reports", "pod status, node status"]]
      },
      {
        title: "kube-proxy, CoreDNS and the system pods",
        highlight: ["proxy", "dns"],
        text: [
          "kube-proxy (one per node) programs network rules so a Service's virtual IP reaches the right pods (lesson 6). CoreDNS gives Services DNS names. kindnet is kind's pod network.",
          "In kind, even the control-plane components run as pods: the kubelet on kind-control-plane starts them from files (static pods). They all live in the kube-system namespace."
        ],
        facts: [["kube-system", "control plane, kube-proxy, kindnet, CoreDNS"], ["Per node", "kube-proxy, kindnet (DaemonSets)"], ["Static pods", "<component>-kind-control-plane"]],
        actions: [{ kubectl: "get pods -n kube-system -o wide" }]
      },
      {
        title: "The rule: everything goes through the API server",
        highlight: ["api"],
        text: [
          "Components don't call each other. Each keeps a long-lived watch on the API server, which pushes changes to them as they happen, so nobody polls and nobody bypasses the API.",
          "Next lesson: create a Deployment and watch the whole chain react, one message at a time."
        ],
        facts: [["Pattern", "watch (push), not polling"], ["Direct calls", "none between components"], ["Single source", "API server → etcd"]],
        actions: [{
          msgs: [
            { from: "api", to: "sched", tone: "watch", quick: true, label: "watch stream", sub: "pods with no node" },
            { from: "api", to: "cm", tone: "watch", quick: true, label: "watch stream", sub: "deployments, replicasets, pods …" },
            { from: "api", to: "kubelet:" + W[0], tone: "watch", quick: true, label: "watch", sub: "my pods" },
            { from: "api", to: "kubelet:" + W[1], tone: "watch", quick: true, label: "watch", sub: "my pods" },
            { from: "api", to: "kubelet:" + W[2], tone: "watch", quick: true, label: "watch", sub: "my pods" }
          ]
        }]
      }
    ],
    outro: {
      title: "The map",
      text: [
        "Control plane: the API server (front door), etcd (memory), the scheduler (where pods go) and the controller manager (control loops). Each node: a kubelet (runs pods) and kube-proxy (Service networking).",
        "Everything is an object stored through the API server; everything else watches and reacts."
      ],
      facts: [["Next", "Lesson 2: create a Deployment"]],
      tryit: {
        intro: "Build the same cluster with kind. You already have Docker and kubectl; kind installs with Homebrew.",
        cmds: [
          "brew install kind",
          "",
          "cat > kind-lab.yaml <<'EOF'",
          "kind: Cluster",
          "apiVersion: kind.x-k8s.io/v1alpha4",
          "nodes:",
          "- role: control-plane",
          "- role: worker",
          "- role: worker",
          "- role: worker",
          "EOF",
          "",
          "kind create cluster --config kind-lab.yaml",
          "kubectl get nodes -o wide",
          "kubectl get pods -n kube-system -o wide",
          "docker ps --format '{{.Names}}'"
        ],
        notice: [
          "The node names match this lab: kind-control-plane, kind-worker, kind-worker2, kind-worker3.",
          "docker ps shows one container per node: each “node” is just a container.",
          "In kube-system, the control-plane parts are pods named <component>-kind-control-plane.",
          "kube-proxy and kindnet appear once per node."
        ]
      }
    }
  });
})();
