/* Lesson 2 · Create a Deployment: kubectl → API server → etcd → controllers → scheduler → kubelet.
 * Based on kubernetes.io "Deployments", "ReplicaSet", "Pod Lifecycle", "Kubernetes Scheduler" and "Controllers".
 * The controllers start paused so each step releases one more part of the chain.
 */
(function () {
  "use strict";

  var WEB = {
    apiVersion: "apps/v1", kind: "Deployment",
    metadata: { name: "web", labels: { app: "web" } },
    spec: {
      replicas: 3,
      selector: { matchLabels: { app: "web" } },
      template: {
        metadata: { labels: { app: "web" } },
        spec: { containers: [{ name: "nginx", image: "nginx:1.27", ports: [{ containerPort: 80 }] }] }
      }
    }
  };
  var WEB_YAML = [
    "apiVersion: apps/v1",
    "kind: Deployment",
    "metadata:",
    "  name: web",
    "  labels:",
    "    app: web",
    "spec:",
    "  replicas: 3",
    "  selector:",
    "    matchLabels:",
    "      app: web",
    "  template:",
    "    metadata:",
    "      labels:",
    "        app: web",
    "    spec:",
    "      containers:",
    "      - name: nginx",
    "        image: nginx:1.27",
    "        ports:",
    "        - containerPort: 80"
  ].join("\n");
  KL.WEB = WEB; KL.WEB_YAML = WEB_YAML;

  KL.lesson({
    id: "deployment", group: "Basics", name: "Create a Deployment", tag: "From kubectl to running pods",
    paused: ["deployment-controller", "replicaset-controller", "default-scheduler", "kubelet"],
    overview: {
      text: [
        "You’ll ask for 3 copies of an nginx pod and watch every component play its part. To make each part visible, the controllers start paused; each step switches one more on.",
        "Open the detail panels (▴ Show details) and keep an eye on them: What happened → Events shows what the components report, API calls shows every request, and the Inspector shows the YAML as it changes (yellow lines just changed)."
      ],
      facts: [["You send", "1 Deployment (replicas: 3)"], ["Kubernetes makes", "1 ReplicaSet + 3 Pods"], ["Image", "nginx:1.27"]]
    },
    steps: [
      {
        title: "kubectl apply: a POST to the API server",
        highlight: ["kubectl", "api", "etcd"],
        text: [
          "`kubectl apply` turns the file into an HTTP POST. The API server checks who you are and whether you’re allowed, fills in defaults (strategy, restartPolicy …), writes the object to etcd, and only then answers 201 Created.",
          "That’s all kubectl does. Nothing is running yet: no ReplicaSet, no pods. The Deployment is just a record of what you want."
        ],
        code: ["web.yaml", WEB_YAML],
        facts: [["Request", "POST /apis/apps/v1/namespaces/default/deployments"], ["Stored at", "/registry/deployments/default/web"], ["Pods running", "0"]],
        actions: [
          { note: ["api", "authn ✓ · authz ✓ · admission ✓", "ok"] },
          { kubectl: "apply -f web.yaml", objects: [WEB] },
          { select: "Deployment/default/web" },
          { kubectl: "get deployments" }
        ]
      },
      {
        title: "The Deployment controller creates a ReplicaSet",
        highlight: ["cm"],
        text: [
          "The controller manager has a watch on Deployments, so the API server pushes “Deployment ADDED” to it. The Deployment controller compares: this pod template needs a ReplicaSet, there is none, so it creates one.",
          "The ReplicaSet is named web-<hash>. The hash comes from the pod template, so a new template (a new image, say) gets a new ReplicaSet. That’s how rolling updates work (lesson 5). Look at ownerReferences in its YAML: it points back to the Deployment."
        ],
        facts: [["Created", "ReplicaSet web-<hash>"], ["Owner chain", "Deployment → ReplicaSet"], ["Event", "ScalingReplicaSet"]],
        actions: [{ resume: "deployment-controller" }, { select: "first:ReplicaSet" }]
      },
      {
        title: "The ReplicaSet controller creates 3 Pods",
        highlight: ["cm", "tray"],
        text: [
          "A different controller, the same loop. The ReplicaSet wants 3 pods and owns 0, so the ReplicaSet controller sends 3 creates.",
          "The pods now exist as objects in etcd, but nobody has decided where they run: spec.nodeName is empty. They wait in the dashed area, and kubectl shows them as Pending."
        ],
        facts: [["Created", "3 Pods (name = ReplicaSet + 5 chars)"], ["spec.nodeName", "empty"], ["Event", "SuccessfulCreate ×3"]],
        actions: [{ resume: "replicaset-controller" }, { kubectl: "get pods" }, { select: "first:Pod" }]
      },
      {
        title: "The scheduler picks a node for each pod",
        highlight: ["sched", "tray"],
        text: [
          "The scheduler watches for pods with no node. For each one it filters out nodes that can’t run it (the control-plane node has a NoSchedule taint), scores the rest (it prefers spreading pods of the same app across nodes), and posts a Binding that sets spec.nodeName.",
          "The pods move onto the workers but are still Pending: nothing has started them yet."
        ],
        facts: [["Filter", "taints, free resources …"], ["Score", "spread the same app, least busy"], ["Event", "Scheduled ×3"]],
        actions: [{ resume: "default-scheduler" }, { kubectl: "get pods -o wide" }]
      },
      {
        title: "The kubelets start the containers",
        highlight: ["kubelet", "nodes"],
        text: [
          "Each kubelet watches for pods bound to its own node. It asks containerd to create the pod sandbox (network namespace, pod IP), pull nginx:1.27 and start the container, and reports progress back: ContainerCreating, then Running.",
          "Then the ReplicaSet and Deployment controllers notice the pods became Ready and update their own status. Watch the Events tab: Pulling, Pulled, Created, Started."
        ],
        facts: [["Kubelet reports", "ContainerCreating → Running"], ["Pod IP", "from the node's 10.244.N.0/24"], ["Events", "Pulling, Pulled, Created, Started"]],
        actions: [{ resume: "kubelet" }]
      },
      {
        title: "Check the result",
        highlight: [],
        text: [
          "READY 3/3. Open the Deployment’s YAML: spec (blue) is still exactly what you sent plus defaults; status (green) is what the controllers wrote: readyReplicas 3, and the Available condition is True.",
          "Switch the bottom-left panel to API calls: every arrow you saw is one of those lines."
        ],
        facts: [["Deployment", "3/3 ready"], ["Spec", "written by you"], ["Status", "written by controllers + kubelets"]],
        actions: [{ kubectl: "get deploy,rs,pods" }, { select: "Deployment/default/web" }]
      }
    ],
    outro: {
      title: "Desired state, reached",
      text: [
        "You wrote one object. The Deployment controller made a ReplicaSet, the ReplicaSet controller made pods, the scheduler placed them, and the kubelets ran them, each reacting to a watch event and writing back through the API server.",
        "Nobody told a kubelet what to do directly. That’s the pattern behind everything in Kubernetes."
      ],
      facts: [["Next", "Lesson 3: self-healing"]],
      tryit: {
        intro: "Run it on the kind cluster from lesson 1. Use two terminals so you can watch events live.",
        cmds: [
          "# terminal 1: stream events as they happen",
          "kubectl get events -w",
          "",
          "# terminal 2",
          "cat > web.yaml <<'EOF'",
          WEB_YAML,
          "EOF",
          "kubectl apply -f web.yaml",
          "kubectl get deploy,rs,pods -o wide",
          "kubectl get pods -l app=web -o yaml | less",
          "kubectl describe deployment web",
          "",
          "# clean up",
          "kubectl delete -f web.yaml"
        ],
        notice: [
          "Event order: ScalingReplicaSet → SuccessfulCreate → Scheduled → Pulling → Pulled → Created → Started.",
          "The ReplicaSet is web-<hash>; each pod is the ReplicaSet name plus 5 random characters.",
          "The pods are spread over the three workers, and none lands on kind-control-plane.",
          "In the pod YAML, find ownerReferences, spec.nodeName and status.podIP.",
          "Deleting the Deployment also removes the ReplicaSet and pods (garbage collection follows ownerReferences)."
        ]
      }
    }
  });
})();
