# Kube Lab

A visual Kubernetes cluster that runs in your browser. Watch the API server, etcd, the scheduler,
the controllers and the kubelets work together, one message at a time.

Personal learning project. Static site: plain HTML/CSS/JS, no build step, no server, nothing to install.

## Open it

```
open /Users/franzanthonygabijan/Desktop/kube-lab/index.html
```

Keys: `→` next step, `←` back, `R` replay. If Safari shows an old version, reload with Cmd+Option+R.

Lesson check marks are saved in Safari (local storage), so they survive reloads. Clear them with
**Reset progress** at the bottom of the sidebar.

- **Restart lesson** (next to Replay) starts the current lesson over with a fresh cluster and removes its check mark.
- **Layout:** drag the handles between panels to resize them (sidebar, diagram | story, top | bottom, Events | Objects,
  object list | YAML). Double-click a handle to reset it. **Hide panels** hides the bottom section; **Reset layout**
  puts everything back. Sizes are remembered in Safari.

## What you see

- **Cluster picture**: control plane (API server, etcd, scheduler, controller manager) and 3 worker nodes
  (kubelet, kube-proxy, pods). Messages move between them: kubectl requests, controller requests, scheduler
  binds, kubelet status updates, etcd writes, watch events, replies.
- **Story + terminal**: what is happening in each step, with real kubectl output.
- **Events / API calls**: like `kubectl get events`, and every REST call / watch event the components made.
- **Objects**: Deployment → ReplicaSet → Pods tree and the YAML (`kubectl get -o yaml` style).
  Hover a line for what the field means. Blue = spec, green = status, yellow = changed by the last write.
- **Try it for real**: each lesson ends with the same steps on a local kind cluster.

## Lessons

| # | Lesson | Status |
|---|---|---|
| 1 | Cluster tour: what each part does | done |
| 2 | Create a Deployment: kubectl → API → etcd → controllers → scheduler → kubelet | done |
| 3 | Self-healing: delete a pod, CrashLoopBackOff with back-off, garbage collection | done |
| 4 | Scaling: spread across nodes, Pending + FailedScheduling, which pods go first on scale-down | done |
| 5 | Rolling update + rollback: maxSurge/maxUnavailable, a stuck bad release, `rollout undo` | done |
| 6 | Services + DNS: ClusterIP, EndpointSlices, kube-proxy, CoreDNS, packets between pods | done |
| 7 | Node trouble: cordon, drain, uncordon, a node dies (NotReady after ~40s, eviction after 300s), it comes back | done |
| 8 | Probes + limits: readiness vs liveness (kubernetes.io liveness-exec), memory limit → OOMKilled (memory-demo-2), QoS | done |
| 9 | ConfigMaps + Secrets: env vs mounted files, base64 ≠ encryption, `rollout restart`, CreateContainerConfigError | done |
| 10 | Ingress: no controller = nothing happens, install ingress-nginx (kind guide), path routing, `curl localhost`, 503 | done |
| 11 | Autoscaling (HPA): metrics-server, `kubectl top`, php-apache under load (kubernetes.io walkthrough), 5-min scale-down | done |
| - | Playground: type kubectl yourself + 9 self-checking challenges | done |

## Playground

Sidebar → Practice → Playground (or `index.html#playground`). A fresh cluster with every controller running.
Type commands in the terminal (`kubectl` / `k` prefix optional). ↑/↓ = history, Tab = complete.

- kubectl: `get` (`-o wide|yaml`, `-l`, names, `all`), `describe` (pod, deployment, node, service), `apply -f`,
  `delete`, `create deployment`, `scale`, `set image`, `set resources`, `rollout status|history|undo`, `expose`,
  `run`, `logs [--previous]`, `exec POD -- wget -qO- http://SVC | env | printenv K | cat FILE | ls DIR`, `cordon`, `uncordon`, `drain`, `explain`,
  `create configmap|secret generic NAME --from-literal=K=V`, `patch configmap NAME -p '{"data":{…}}'`, `rollout restart`, `top pods|nodes`,
  `autoscale deployment NAME --cpu-percent=50 --min=1 --max=10`.
- Built-ins: `help`, `ls`, `cat FILE`, `sleep N` (let cluster time pass), `clear`, `reset`, `history`, `curl localhost/PATH` (from your Mac, through the Ingress controller).
- Sample files: web.yaml, web-v2.yaml, api.yaml, crashy.yaml, client.yaml, web-svc.yaml, liveness-exec.yaml, memory-demo-2.yaml,
  app.yaml, worker.yaml, echo-api.yaml, ingress.yaml, php-apache.yaml, and two add-on manifests: deploy-ingress-nginx.yaml, components.yaml (metrics-server).
- Break a node: `docker stop kind-worker2` (NotReady after ~40s; `sleep 300` to see the eviction), `docker start kind-worker2`.
- Buttons: Reset cluster, +30s (cluster time), Skip animation.
- Challenges tick themselves when the cluster reaches the goal; each has a hidden hint.

## How the simulator works (js/sim.js)

It follows the real design, simplified:

- Components only talk to the **API server**. It stores objects, writes them to **etcd**, replies, then pushes
  **watch events** to whoever is interested.
- **Controllers** (Deployment, ReplicaSet), the **scheduler** and each **kubelet** react to watch events by
  comparing spec with status and sending more requests.
- Messages move in **waves**: everything in a wave travels at once; when it arrives its effect runs and may queue
  the next wave. Lessons can pause controllers so each step releases one more part of the chain.
- Things that take time (image pulls, crash back-off 10s → 20s → 40s …, graceful shutdown) are **timers**. When nothing
  else is moving the clock jumps to the next timer (you see "⏩ +10s"). Each lesson action has a time limit, so a crash
  loop doesn't run forever.
- Also simulated: the garbage collector (ownerReferences), the EndpointSlice controller, kube-proxy and CoreDNS as
  watchers, a per-node image cache, ErrImagePull/ImagePullBackOff (any image tag `:1.99`), and crashing containers
  (a command containing `exit N`).
- Names, hashes and timings come from a seeded random generator, so every run looks the same.
- ConfigMaps/Secrets (js/sim.js kubelet): read before the container starts; env vars fixed at start; mounted files refreshed on the
  kubelet's periodic sync (60 s); a missing reference → CreateContainerConfigError (env) or FailedMount (volume), retried with back-off.
- Add-ons (js/addons.js): ingress-nginx (a watcher that routes `curl` straight to pod IPs), metrics-server (a real Deployment in
  kube-system; scrapes kubelets on the 15 s grid only when something changed), and the HPA controller (replica calculator with
  tolerance, unready/missing pods, scale-up rate limit, 5-minute scale-down stabilization). A pod looping `wget http://SVC` adds CPU load.

Simplified on purpose: one container per pod, CPU requests only, a subset of defaulting, no readiness probes yet
(lesson 8), the packet path is drawn but not a real network.

## Files

```
index.html            page + script loader (adds ?v= so Safari never serves stale files)
css/style.css         styles, light + dark
js/sim.js             the simulated control plane: objects, etcd writes, watches, controllers, scheduler, kubelets
js/addons.js          ingress-nginx, metrics-server, HPA controller, curl, CPU load from a wget loop
js/kubectl.js         kubectl commands (get, apply, delete, scale, set image, rollout, expose, run, logs, exec, create, patch, top, autoscale)
js/yaml.js            kubectl-style YAML + field explanations
js/view.js            SVG cluster picture and message animation
js/panels.js          Events / API calls, object tree, YAML view
js/player.js          lesson player, story, terminal, controls, URL (#lesson/step), Reset progress, layout handles
js/playground.js      playground terminal, built-ins, sample files, challenges, Tab completion
lessons/*.js          one file per lesson (data: steps, text, actions)
```

## Add a lesson

1. Copy `lessons/02-deployment.js` and change `id`, `name`, `tag`, `steps`.
2. A step has `title`, `text`, `facts`, `highlight` (components to light up) and `actions`, run in order:
   - `{ kubectl: "get pods -o wide" }`, `{ kubectl: "apply -f x.yaml", objects: [obj] }`
   - `{ resume: "replicaset-controller" }` / `{ pause: "kubelet" }` (prefix match)
   - `{ select: "Deployment/default/web" }`, `{ select: "first:Pod" }`, `{ select: "{pod:web:0}" }`, `{ select: "pending:first" }`
   - `{pod:web:0}` inside a kubectl command = the first live pod of web
   - `until: 75` on an action = let the clock run up to 75 s (default 30 s for changes, 0 for get/logs)
   - lesson `prelude: [...]` = actions run instantly to set up the starting point
   - `{ note: ["api", "TEXT", "ok"] }`, `{ msg: {...} }` / `{ msgs: [...] }` (just an arrow, no effect)
3. Add the file to the `klLoad([...])` list at the bottom of `index.html`.

## Put it online for free (optional, later)

It's plain static files, so any free static host works. Use your personal GitHub account.

1. Create a public repo (e.g. `kube-lab`) on github.com and push this folder to it.
2. Repo → Settings → Pages → Source: "Deploy from a branch", Branch: `main`, folder `/ (root)`.
3. After a minute it's live at `https://<your-username>.github.io/kube-lab/`.

Cloudflare Pages, Netlify and Vercel also work (connect the repo or drag-and-drop the folder).
