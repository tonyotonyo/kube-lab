/* Lesson 8 · Probes + limits.
 * Based on kubernetes.io "Configure Liveness, Readiness and Startup Probes" (the liveness-exec example:
 * touch /tmp/healthy; sleep 30; rm -f /tmp/healthy) and "Assign Memory Resources to Containers and Pods"
 * (the memory-demo-2 example: polinux/stress asking for 250M with a 100Mi limit → OOMKilled),
 * plus "Pod Quality of Service Classes".
 */
(function () {
  "use strict";

  var ARGS = ["/bin/sh", "-c", "touch /tmp/healthy; sleep 30; rm -f /tmp/healthy; sleep 600"];
  var PROBE = { exec: { command: ["cat", "/tmp/healthy"] }, initialDelaySeconds: 5, periodSeconds: 5 };

  var READY = {
    apiVersion: "apps/v1", kind: "Deployment",
    metadata: { name: "ready-demo", labels: { app: "ready-demo" } },
    spec: {
      replicas: 2, selector: { matchLabels: { app: "ready-demo" } },
      template: { metadata: { labels: { app: "ready-demo" } },
        spec: { containers: [{ name: "app", image: "registry.k8s.io/busybox:1.27.2", args: ARGS, readinessProbe: KL.simutil.clone(PROBE) }] } }
    }
  };
  var READY_SVC = { apiVersion: "v1", kind: "Service", metadata: { name: "ready-demo", labels: { app: "ready-demo" } },
    spec: { selector: { app: "ready-demo" }, ports: [{ port: 80, targetPort: 80 }] } };
  var LIVE = {
    apiVersion: "v1", kind: "Pod",
    metadata: { name: "liveness-exec", labels: { test: "liveness" } },
    spec: { containers: [{ name: "liveness", image: "registry.k8s.io/busybox:1.27.2", args: ARGS, livenessProbe: KL.simutil.clone(PROBE) }] }
  };
  var MEM = {
    apiVersion: "v1", kind: "Pod",
    metadata: { name: "memory-demo-2" },
    spec: { containers: [{ name: "memory-demo-2-ctr", image: "polinux/stress", command: ["stress"], args: ["--vm", "1", "--vm-bytes", "250M", "--vm-hang", "1"],
      resources: { requests: { memory: "50Mi" }, limits: { memory: "100Mi" } } }] }
  };
  var LIVE_YAML = [
    "apiVersion: v1", "kind: Pod", "metadata:", "  name: liveness-exec", "  labels:", "    test: liveness", "spec:", "  containers:", "  - name: liveness",
    "    image: registry.k8s.io/busybox:1.27.2", "    args:", "    - /bin/sh", "    - -c", "    - touch /tmp/healthy; sleep 30; rm -f /tmp/healthy; sleep 600",
    "    livenessProbe:", "      exec:", "        command:", "        - cat", "        - /tmp/healthy", "      initialDelaySeconds: 5", "      periodSeconds: 5"].join("\n");
  var MEM_YAML = [
    "apiVersion: v1", "kind: Pod", "metadata:", "  name: memory-demo-2", "spec:", "  containers:", "  - name: memory-demo-2-ctr", "    image: polinux/stress",
    "    resources:", "      requests:", "        memory: 50Mi", "      limits:", "        memory: 100Mi", "    command: [\"stress\"]",
    "    args: [\"--vm\", \"1\", \"--vm-bytes\", \"250M\", \"--vm-hang\", \"1\"]"].join("\n");
  KL.LIVE = LIVE; KL.LIVE_YAML = LIVE_YAML; KL.MEM = MEM; KL.MEM_YAML = MEM_YAML;

  KL.lesson({
    id: "probes-limits", group: "Basics", name: "Probes + limits", tag: "Ready vs alive, and memory limits",
    overview: {
      text: [
        "So far “Ready” meant “the container started”. Probes let the kubelet ask the app itself: readiness = can it take traffic right now? liveness = is it still working, or should it be restarted?",
        "Limits cap what a container may use. Going over the memory limit gets it killed. The examples here are the ones from the kubernetes.io docs."
      ],
      facts: [["Readiness fails", "out of the Service, not restarted"], ["Liveness fails", "container restarted"], ["Memory over limit", "OOMKilled (exit 137)"]]
    },
    steps: [
      {
        title: "Readiness: running isn’t ready",
        highlight: ["kubelet"],
        text: [
          "This app creates /tmp/healthy when it starts and deletes it 30 s later (that’s the docs example; think “its database went away”). The readiness probe runs `cat /tmp/healthy` every 5 s, starting 5 s after the container starts.",
          "Watch: the pods are Running but READY 0/1 at first, so the Service has no ready endpoints. After the first probe passes they become Ready and join the EndpointSlice."
        ],
        code: ["readiness probe (in the pod template)", "readinessProbe:\n  exec:\n    command: [cat, /tmp/healthy]\n  initialDelaySeconds: 5\n  periodSeconds: 5"],
        facts: [["Probe", "exec cat /tmp/healthy every 5 s"], ["First check", "5 s after start"], ["Until it passes", "not Ready, no traffic"]],
        actions: [{ kubectl: "apply -f ready-demo.yaml", objects: [READY, READY_SVC], until: 12 }, { kubectl: "get pods" }, { kubectl: "get endpointslices" }]
      },
      {
        title: "The readiness probe starts failing",
        highlight: ["kubelet", "cm"],
        text: [
          "30 s in, the file is gone. After 3 failed probes in a row (failureThreshold), the kubelet marks the pods not Ready, and the EndpointSlice controller marks their endpoints ready: false, so the Service stops sending them traffic (`describe svc` shows Endpoints: <none>).",
          "Nothing is restarted: RESTARTS stays 0. Readiness only decides whether a pod gets traffic. If the file came back, the pods would rejoin by themselves."
        ],
        facts: [["Noticed after", "3 failures × 5 s"], ["Effect", "removed from the Service"], ["Restarts", "0"]],
        actions: [{ sleep: 40 }, { kubectl: "get pods" }, { kubectl: "describe svc ready-demo" }, { select: "first:EndpointSlice" }]
      },
      {
        title: "Liveness: restart a stuck container",
        highlight: ["kubelet"],
        text: [
          "Same app, but now a liveness probe: the exact liveness-exec Pod from the docs. When the probe fails 3 times in a row, the kubelet kills the container and starts it again. The restarted container creates /tmp/healthy again, so it’s healthy for another 30 s… and the cycle repeats.",
          "Look at the Events: “Liveness probe failed”, then “Container liveness failed liveness probe, will be restarted”."
        ],
        code: ["liveness-exec.yaml (kubernetes.io example)", LIVE_YAML],
        facts: [["Probe", "exec cat /tmp/healthy"], ["Fails 3×", "kill + restart"], ["RESTARTS", "goes up every ~45 s"]],
        actions: [{ kubectl: "apply -f liveness-exec.yaml", objects: [LIVE], until: 75 }, { kubectl: "get pod liveness-exec" }, { kubectl: "describe pod liveness-exec" }, { select: "Pod/default/liveness-exec" }]
      },
      {
        title: "A memory limit: OOMKilled",
        highlight: ["kubelet"],
        text: [
          "memory-demo-2 (also from the docs) runs a stress tool that tries to use 250 MB, but its memory limit is 100Mi. The moment it goes over, the Linux kernel kills it: reason OOMKilled, exit code 137 (128 + signal 9).",
          "restartPolicy is Always, so the kubelet restarts it, it gets killed again, and it ends up in CrashLoopBackOff. CPU is different: going over a CPU limit only slows a container down; it is never killed for it."
        ],
        code: ["memory-demo-2.yaml (kubernetes.io example)", MEM_YAML],
        facts: [["Wants", "250M"], ["Limit", "100Mi"], ["Result", "OOMKilled, exit 137, CrashLoopBackOff"]],
        actions: [{ kubectl: "apply -f memory-demo-2.yaml", objects: [MEM], until: 40 }, { kubectl: "get pod memory-demo-2" }, { kubectl: "describe pod memory-demo-2" }, { select: "Pod/default/memory-demo-2" }]
      },
      {
        title: "Requests, limits and QoS",
        highlight: [],
        text: [
          "requests = what the scheduler reserves (lesson 4). limits = the hard cap at runtime. Together they put each pod in a QoS class: Guaranteed (requests = limits for CPU and memory), Burstable (some set, like memory-demo-2), or BestEffort (none, like the other pods here).",
          "When a node runs low on memory, the kubelet evicts BestEffort pods first, then Burstable ones that use more than they requested. Guaranteed pods go last. Check status.qosClass in the YAML."
        ],
        facts: [["Guaranteed", "requests = limits (cpu + memory)"], ["Burstable", "some requests/limits"], ["BestEffort", "nothing set, evicted first"]],
        actions: [{ select: "Pod/default/memory-demo-2" }]
      }
    ],
    outro: {
      title: "Healthy, ready, and inside its limits",
      text: [
        "Readiness controls traffic (and rollout progress); liveness controls restarts. Use readiness for “not right now”, liveness only for “stuck for good”, because an aggressive liveness probe can restart a slow app forever.",
        "Set memory requests and limits on everything that matters: requests keep the scheduler honest, limits keep one container from eating the node, and OOMKilled + exit 137 tells you the limit was hit."
      ],
      facts: [["Next", "Lesson 9: ConfigMaps + Secrets"]],
      tryit: {
        intro: "These are the docs examples, so they work as-is on kind.",
        cmds: [
          "kubectl apply -f https://k8s.io/examples/pods/probe/exec-liveness.yaml",
          "kubectl get pod liveness-exec -w             # RESTARTS goes up",
          "kubectl describe pod liveness-exec           # Events: Unhealthy, Killing",
          "",
          "kubectl apply -f https://k8s.io/examples/pods/resource/memory-request-limit-2.yaml",
          "kubectl get pod memory-demo-2                # OOMKilled / CrashLoopBackOff",
          "kubectl describe pod memory-demo-2           # Last State: Terminated, Reason: OOMKilled, Exit Code: 137",
          "kubectl get pod memory-demo-2 -o jsonpath='{.status.qosClass}'",
          "",
          "kubectl delete pod liveness-exec memory-demo-2"
        ],
        notice: [
          "liveness-exec restarts roughly every minute; the Events explain why.",
          "memory-demo-2 never stays up: Reason OOMKilled, Exit Code 137.",
          "qosClass: Burstable for memory-demo-2 (requests ≠ limits)."
        ]
      }
    }
  });
})();
