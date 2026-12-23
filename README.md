# Kube Lab

**Watch Kubernetes work.** A simulated Kubernetes cluster in your browser: see the API server, etcd, the scheduler,
the controllers and the kubelets react to every `kubectl` command, one message at a time.

### ▶ [Open Kube Lab](https://tonyotonyo.github.io/kube-lab/)

Nothing to install, no account, no real cluster needed.

| ① Data flow: who talks to whom | ② Object map: what exists and how it links |
|---|---|
| ![Data flow page: control plane, worker nodes, pods and messages](docs/data-flow.png) | ![Object map: Deployments, ReplicaSets, Pods, EndpointSlices, Services, Ingress](docs/objects.png) |

## What it is

- **A kind cluster, simulated.** One control plane and three workers, like `kind create cluster` with 3 workers. Every
  request goes to the API server, gets written to etcd, and is pushed to the components that watch it, the same way a real cluster works.
- **Two views of the same cluster.**
  - **Data flow:** kubectl requests, etcd writes, watch events, scheduler binds and kubelet status updates moving between components.
  - **Object map:** Deployment → ReplicaSet → Pods ← EndpointSlice ← Service ← Ingress, plus HPAs, NetworkPolicies, ConfigMaps,
    Secrets, PVCs → PVs and Nodes.
    When you scale to 3, you see 3 pods appear. When a pod dies, you see its replacement.
- **Real output.** `kubectl` tables, `describe`, events, every API call, and the YAML of any object with each field explained
  (blue = spec, green = status, yellow = just changed).
- **Lessons, then practice.** 14 guided lessons (0–13) step through one idea at a time. The playground lets you type `kubectl` yourself and has self-checking challenges.
- **Try it for real.** Every lesson ends with the same commands to run on a local [kind](https://kind.sigs.k8s.io/) cluster.

## How to use it

1. Open **[tonyotonyo.github.io/kube-lab](https://tonyotonyo.github.io/kube-lab/)**. New to containers? Start with **Lesson 0**; otherwise jump to Lesson 1.
2. Press **Start ▶ / Next ▶** to play each step. Each step is a small part of the story with its own animation.
3. The **Cluster** panel picks the best view for each step by itself (**① Data flow** or **② Object map**) and says why;
   an orange dot means the other view has something too. Click a tab to choose yourself (**↺ Auto** hands it back).
   **Legend ▾** explains the colors.
4. Open the detail panels with **▴ Show details**. **What happened** lists events and API calls, and the **Inspector** shows the YAML
   of any object you click (a pod, a box, or the list). Hover a line to see what the field means.

| Control | What it does |
|---|---|
| `→` / `←` | next / previous step |
| `R` | replay the current step |
| `1` / `2` | Data flow / Object map |
| `G` | open the Glossary |
| ↺ Restart all lessons | clears every check mark and starts again from Lesson 0 |
| Speed | Normal / Slow / Fast animations |
| ☾ / ☀ | dark / light theme |
| ▴ Show details / ▾ Hide details | open or close the What happened and Inspector panels |
| Drag the panel edges | resize any panel (double-click an edge to reset); **Reset layout** puts everything back |

**Stuck on a word?** Terms with a dotted underline in the lesson text show a short definition on hover; click one (or press `G`)
to open the **Glossary**: 57 key terms in plain words, searchable, each linked to the lesson that teaches it.

Your progress (check marks), layout and theme are saved in your browser.
Links go straight to a step, e.g. [`#rolling-update/3`](https://tonyotonyo.github.io/kube-lab/#rolling-update/3) or [`#playground`](https://tonyotonyo.github.io/kube-lab/#playground).

## Lessons

| # | Lesson | What you'll see |
|---|---|---|
| 0 | Containers & Kubernetes | for complete beginners: image vs container, why Kubernetes exists, a pod that's gone vs one that comes back |
| 1 | Cluster tour | what each component does and who talks to whom |
| 2 | Create a Deployment | kubectl → API server → etcd → controllers → scheduler → kubelet → running pods |
| 3 | Self-healing | delete a pod and watch it come back; CrashLoopBackOff and its growing back-off |
| 4 | Scaling | pods spread across nodes; Pending + FailedScheduling when they don't fit |
| 5 | Rolling update + rollback | two ReplicaSets, maxSurge/maxUnavailable, a stuck bad release, `rollout undo` |
| 6 | Services + DNS | ClusterIP, EndpointSlices, kube-proxy rules, CoreDNS, a request between pods |
| 7 | Node trouble | cordon, drain, a node that dies (NotReady, then eviction after 5 minutes) and comes back |
| 8 | Probes + limits | readiness vs liveness, memory limit → OOMKilled, QoS classes |
| 9 | ConfigMaps + Secrets | env vars vs mounted files, base64 is not encryption, a missing ConfigMap |
| 10 | Ingress | nothing happens without a controller; ingress-nginx, path routing, `curl localhost` |
| 11 | Autoscaling (HPA) | metrics-server, `kubectl top`, scale up under load, the 5-minute scale-down wait |
| 12 | Storage (PVC + PV) | kind's default StorageClass, WaitForFirstConsumer, data that survives the pod, a pod pinned to its volume's node, pvc-protection |
| 13 | NetworkPolicy | default deny, allow by label, `kubectl label`, the egress DNS trap |

## Playground

A fresh cluster with every controller running ([open it](https://tonyotonyo.github.io/kube-lab/#playground)).
Type commands in the terminal (the `kubectl` prefix is optional). Use ↑/↓ for history and Tab to complete.

- **kubectl:** `get` (incl. `pvc`, `pv`, `sc`, `netpol`, `--show-labels`), `describe`, `apply -f`, `delete`,
  `create deployment|configmap|secret`, `scale`, `set image`, `set resources`, `rollout status|history|undo|restart`, `expose`,
  `run`, `logs`, `exec` (incl. `sh -c 'echo … > FILE'`), `label`, `patch`, `top`, `autoscale`, `cordon`, `uncordon`, `drain`, `explain`.
- **Extras:** `ls` / `cat` for the sample YAML files, `sleep N` (let cluster time pass), `curl localhost/PATH`
  (through the Ingress), `docker stop|start kind-worker2` (break a node), `reset`, `help`.
- **Challenges:** 11 goals (e.g. "update hello to nginx:1.28 without downtime") that tick themselves when the cluster gets
  there, each with a hint.

## What's simplified

Kube Lab follows the real design, but some parts are simplified on purpose:

- **Pods:** one container per pod, and CPU requests are the only resources used for scheduling.
- **Network:** traffic is drawn, not sent over a real network.
- **Scope:** only what the lessons need is modelled, such as the `default` namespace and a subset of API defaults.
- **Storage and policies:** volumes are kind's local-path directories, and NetworkPolicies are checked when a connection is made.
- **Not covered (yet):** Jobs, CronJobs, StatefulSets, DaemonSets, RBAC, Helm.

Output and event messages are modelled on Kubernetes v1.34 and kind. Names, hashes and timings come from a seeded random
generator, so every run of a lesson looks the same.

## Credits

- Some lessons use examples from the [Kubernetes documentation](https://kubernetes.io/docs/) (liveness-exec, memory-demo-2,
  the HPA php-apache walkthrough), licensed [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), and the
  [kind Ingress guide](https://kind.sigs.k8s.io/docs/user/ingress/).
- Kube Lab is an independent learning project, not affiliated with or endorsed by the Kubernetes project or the CNCF.
  Kubernetes is a registered trademark of The Linux Foundation.

Developer notes (how the simulator works, files, adding a lesson): [docs/DEVELOPING.md](docs/DEVELOPING.md).

## License

[MIT](LICENSE)
