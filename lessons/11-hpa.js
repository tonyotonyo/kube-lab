/* Lesson 11 · HorizontalPodAutoscaler: more pods when CPU is busy, fewer when it's quiet.
 * Based on kubernetes.io "Horizontal Pod Autoscaling" (algorithm: desired = ceil(current × currentMetric / target),
 * 10 % tolerance, 15 s sync, 5-minute scale-down stabilization window, unready/missing pods) and the
 * "HorizontalPodAutoscaler Walkthrough" (php-apache with requests cpu 200m / limits 500m, kubectl autoscale
 * --cpu-percent=50 --min=1 --max=10, the busybox wget load generator), plus metrics-server (components.yaml,
 * --kubelet-insecure-tls on kind).
 */
(function () {
  "use strict";

  var PHP = {
    apiVersion: "apps/v1", kind: "Deployment",
    metadata: { name: "php-apache" },
    spec: {
      selector: { matchLabels: { run: "php-apache" } },
      template: { metadata: { labels: { run: "php-apache" } },
        spec: { containers: [{ name: "php-apache", image: "registry.k8s.io/hpa-example", ports: [{ containerPort: 80 }],
          resources: { limits: { cpu: "500m" }, requests: { cpu: "200m" } } }] } }
    }
  };
  var PHP_SVC = { apiVersion: "v1", kind: "Service", metadata: { name: "php-apache", labels: { run: "php-apache" } },
    spec: { selector: { run: "php-apache" }, ports: [{ port: 80 }] } };
  var PHP_YAML = [
    "apiVersion: apps/v1", "kind: Deployment", "metadata:", "  name: php-apache", "spec:", "  selector:", "    matchLabels:", "      run: php-apache", "  template:",
    "    metadata:", "      labels:", "        run: php-apache", "    spec:", "      containers:", "      - name: php-apache", "        image: registry.k8s.io/hpa-example",
    "        ports:", "        - containerPort: 80", "        resources:", "          limits:", "            cpu: 500m", "          requests:", "            cpu: 200m",
    "---", "apiVersion: v1", "kind: Service", "metadata:", "  name: php-apache", "  labels:", "    run: php-apache", "spec:", "  ports:", "  - port: 80", "  selector:", "    run: php-apache"].join("\n");
  KL.PHP = [PHP, PHP_SVC]; KL.PHP_YAML = PHP_YAML;

  var METRICS = "apply -f https://github.com/kubernetes-sigs/metrics-server/releases/latest/download/components.yaml";
  var LOAD = "run load-generator --image=busybox:1.28 --restart=Never -- /bin/sh -c \"while sleep 0.01; do wget -q -O- http://php-apache; done\"";
  KL.LOAD_CMD = LOAD;

  KL.lesson({
    id: "hpa", group: "Next steps", name: "Autoscaling (HPA)", tag: "More pods when CPU is busy",
    prelude: [{ kubectl: "apply -f php-apache.yaml", objects: [PHP, PHP_SVC] }],
    overview: {
      text: [
        "php-apache (the kubernetes.io HPA example) runs 1 pod that burns CPU on every request. It requests 200m CPU (a fifth of a core) and may use up to 500m.",
        "A HorizontalPodAutoscaler keeps average CPU near a target by changing the Deployment’s replicas. It needs numbers to work with, and a bare kind cluster has none: first install metrics-server."
      ],
      code: ["php-apache.yaml (kubernetes.io example)", PHP_YAML],
      facts: [["Starting point", "php-apache × 1, requests cpu 200m"], ["Target", "50% of requests (100m per pod)"], ["Needs", "metrics-server"]]
    },
    steps: [
      {
        title: "Install metrics-server",
        highlight: ["ms", "kubelet"],
        text: [
          "metrics-server is just a Deployment in kube-system: it gets scheduled to a worker and started by that node’s kubelet like any pod. It also registers the Metrics API (metrics.k8s.io) with the API server, so `kubectl top` and the HPA can ask for numbers through the API server.",
          "Every 15 s it asks each kubelet for its pods’ CPU and memory (the green arrows into metrics-server). On kind it needs `--kubelet-insecure-tls`, because kind’s kubelets use self-signed certificates; Kube Lab’s install includes it."
        ],
        facts: [["Runs as", "Deployment metrics-server (kube-system)"], ["Scrapes", "every kubelet, every 15 s"], ["Serves", "metrics.k8s.io → kubectl top, HPA"]],
        actions: [{ kubectl: METRICS, until: 50 }, { kubectl: "get deployment metrics-server -n kube-system" }, { kubectl: "top pods" }]
      },
      {
        title: "Create the HPA",
        highlight: ["cm", "ms"],
        text: [
          "`kubectl autoscale` creates a HorizontalPodAutoscaler: keep average CPU at 50% of requests, with 1 to 10 replicas. The HPA controller (inside the controller manager) asks the Metrics API for php-apache’s pods, then computes:",
          "desired = ceil(current replicas × current CPU% / target%). Idle php-apache uses ~1m of its 200m request (0%), so desired = 1. Nothing changes."
        ],
        facts: [["Target", "cpu 50% of requests"], ["Range", "1 to 10 replicas"], ["Now", "0% → desired 1"]],
        actions: [{ kubectl: "autoscale deployment php-apache --cpu-percent=50 --min=1 --max=10", until: 10 }, { kubectl: "get hpa" }, { select: "HorizontalPodAutoscaler/default/php-apache", until: 0 }]
      },
      {
        title: "Add load: scale up",
        highlight: ["cm", "ms", "kubelet"],
        text: [
          "A busybox pod calls php-apache in a tight loop (the walkthrough’s load generator). The single pod hits its 500m limit: 250% of its request. At the next scrape the HPA sees it: ceil(1 × 250 / 50) = 5, and patches the Deployment’s scale to 5.",
          "The 4 new pods aren’t counted until they report metrics. Once they do, the load is spread: ~123m each = 61%, so ceil(5 × 61 / 50) = 7. With 7 pods it’s ~44%: ceil(7 × 44 / 50) = 7, so it stays at 7."
        ],
        facts: [["1 pod", "500m = 250% → 5"], ["5 pods", "~61% → 7"], ["7 pods", "~44% → stays 7"]],
        actions: [{ kubectl: LOAD, until: 90 }, { kubectl: "get hpa" }, { kubectl: "get deployment php-apache" }, { kubectl: "top pods" }]
      },
      {
        title: "How the HPA decided",
        highlight: ["cm"],
        text: [
          "`describe hpa` shows the current metric against the target, the replica counts, the conditions, and one SuccessfulRescale event per change.",
          "Scale-up is fast on purpose: by default it may double the pods (or add 4) every 15 s. The HPA only changes replicas; the Deployment controller, scheduler and kubelets do the rest, as in lesson 4."
        ],
        facts: [["Metric", "cpu ~44% / 50%"], ["Events", "New size: 5, then 7"], ["Scale-up limit", "×2 or +4 pods per 15 s"]],
        actions: [{ kubectl: "describe hpa php-apache" }]
      },
      {
        title: "Stop the load: it waits",
        highlight: ["cm"],
        text: [
          "Delete the load generator. CPU drops to ~0% and the raw recommendation is 1 pod, but the HPA doesn’t scale down yet. It uses the highest recommendation of the last 5 minutes (the scale-down stabilization window), which is still 7.",
          "That stops it from flapping when load goes up and down. The AbleToScale condition says so: ScaleDownStabilized."
        ],
        facts: [["CPU", "~0%"], ["Raw recommendation", "1"], ["Applied", "7 (highest of the last 5 min)"]],
        actions: [{ kubectl: "delete pod load-generator", until: 40 }, { kubectl: "get hpa" }, { kubectl: "describe hpa php-apache" }]
      },
      {
        title: "Five minutes later",
        highlight: ["cm", "kubelet"],
        text: [
          "Once 5 minutes have passed with lower recommendations, the HPA scales php-apache back to 1 (its minReplicas). The ReplicaSet controller deletes 6 pods and the cluster is back where it started.",
          "Tune it per HPA with spec.behavior (stabilizationWindowSeconds, policies); 5 minutes is just the default."
        ],
        facts: [["After", "~5 min below target"], ["Replicas", "7 → 1"], ["Tune", "spec.behavior"]],
        actions: [{ sleep: 330 }, { kubectl: "get hpa" }, { kubectl: "get deployment php-apache" }]
      }
    ],
    outro: {
      title: "Replicas that follow the load",
      text: [
        "metrics-server collects CPU from the kubelets; the HPA controller reads it through the API server, computes ceil(replicas × current / target), and writes only the Deployment’s replica count. Scale-up is quick; scale-down waits 5 minutes.",
        "It only works if pods have CPU requests (utilization is a percentage of the request). Without them the HPA reports FailedGetResourceMetric and does nothing. Try it in the Playground."
      ],
      facts: [["Done", "all 11 lessons, try the Playground"]],
      tryit: {
        intro: "This is the kubernetes.io walkthrough, plus the metrics-server flag kind needs.",
        cmds: [
          "kubectl apply -f https://github.com/kubernetes-sigs/metrics-server/releases/latest/download/components.yaml",
          "# kind's kubelets have self-signed certificates:",
          "kubectl -n kube-system patch deployment metrics-server --type=json \\",
          "  -p '[{\"op\":\"add\",\"path\":\"/spec/template/spec/containers/0/args/-\",\"value\":\"--kubelet-insecure-tls\"}]'",
          "kubectl -n kube-system rollout status deployment metrics-server",
          "kubectl top nodes",
          "",
          "kubectl apply -f https://k8s.io/examples/application/php-apache.yaml",
          "kubectl autoscale deployment php-apache --cpu-percent=50 --min=1 --max=10",
          "kubectl run -i --tty load-generator --rm --image=busybox:1.28 --restart=Never -- /bin/sh -c \"while sleep 0.01; do wget -q -O- http://php-apache; done\"",
          "",
          "# in a second terminal:",
          "kubectl get hpa php-apache --watch",
          "# Ctrl+C the load generator, keep watching: replicas go back to 1 after ~5 minutes",
          "",
          "kubectl delete hpa php-apache; kubectl delete -f https://k8s.io/examples/application/php-apache.yaml"
        ],
        notice: [
          "TARGETS shows cpu: <unknown>/50% until metrics-server has data.",
          "Your numbers differ from Kube Lab's (they depend on your Mac's CPU), but the pattern is the same: up within a minute, down after 5.",
          "kubectl describe hpa: the SuccessfulRescale events and the ScaleDownStabilized condition."
        ]
      }
    }
  });
})();
