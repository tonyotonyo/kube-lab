# Developing Kube Lab

Plain HTML/CSS/JS. No build step, no dependencies, no server: open `index.html` in a browser.
`index.html` adds `?v=<time>` to every file it loads, so the browser never serves a stale copy after an edit.

## How the simulator works (js/sim.js)

It follows the real design, simplified:

- Components only talk to the **API server**. It stores objects, writes them to **etcd**, replies, then pushes
  **watch events** to whoever is interested.
- **Controllers** (Deployment, ReplicaSet, EndpointSlice, garbage collector), the **scheduler** and each **kubelet** react to
  watch events by comparing spec with status and sending more requests.
- Messages move in **waves**: everything in a wave travels at once. When a wave arrives, its effect runs and may queue
  the next wave. Lessons can pause controllers so that each step releases one more part of the chain.
- Things that take time (image pulls, crash back-off 10s → 20s → 40s …, graceful shutdown) are **timers**. When nothing
  else is moving, the clock jumps to the next timer (you see "⏩ +10s"). Each lesson action has a time limit, so a crash
  loop doesn't run forever.
- Also simulated:
  - kube-proxy and CoreDNS as watchers.
  - A per-node image cache.
  - ErrImagePull/ImagePullBackOff (any image tag `:1.99`).
  - Crashing containers (a command containing `exit N`).
  - Probes, memory limits (OOMKilled), node failure with taints and eviction.
- **ConfigMaps/Secrets** (kubelet): read before the container starts. Env vars are fixed at start; mounted files are refreshed on the
  kubelet's periodic sync (60 s). A missing reference gives CreateContainerConfigError (env) or FailedMount (volume), retried with back-off.
- **Add-ons** (js/addons.js):
  - ingress-nginx: a watcher that routes `curl` straight to pod IPs.
  - metrics-server: a real Deployment in kube-system that scrapes kubelets on the 15 s grid, only when something changed.
  - The HPA controller: replica calculator with tolerance, unready/missing pods, scale-up rate limit and 5-minute scale-down stabilization.
    A pod looping `wget http://SVC` adds CPU load.
- **Storage** (js/storage.js): kind's default StorageClass (rancher.io/local-path, WaitForFirstConsumer, reclaim Delete). The scheduler
  writes `volume.kubernetes.io/selected-node` on an unbound PVC, local-path-provisioner makes the directory (helper pod) and a PV
  pinned to that node, the PV controller binds them, then the pod is bound. Files written under a PVC mount survive the pod
  (`sim.disks`); other paths live in the container's writable layer. Deleting a PVC in use only sets a deletionTimestamp
  (pvc-protection finalizer) until no pod uses it; then PV Released → the provisioner deletes it.
- **NetworkPolicy** (js/netpol.js): checked at connection time in `kubectl exec … wget` and `curl` through ingress-nginx.
  Egress of the client (including DNS to CoreDNS on port 53), then ingress of the target. Dropped = no reply (timeout / 504).
- Names, hashes and timings come from a seeded random generator, so every run looks the same. Anything seeded into
  every cluster must use fixed names/uids (no random draws), or every generated name in every lesson changes.

## Files

```
index.html            page + script loader
css/style.css         styles, light + dark
js/sim.js             simulated control plane: objects, etcd writes, watches, controllers, scheduler, kubelets
js/addons.js          ingress-nginx, metrics-server, HPA controller, curl, CPU load from a wget loop
js/storage.js         StorageClass "standard", local-path-provisioner, PV controller, pvc-protection, volume-aware scheduling hooks
js/netpol.js          NetworkPolicy checks (ingress + egress, additive allow rules), describe networkpolicy
js/kubectl.js         kubectl commands and their output
js/yaml.js            kubectl-style YAML + field explanations
js/icons.js           line icons for both diagram pages (24×24, drawn for Kube Lab; not the Kubernetes logo/icon set)
js/view.js            page 1 (Data flow): SVG cluster picture and message animation (Cluster panel)
js/objview.js         page 2 (Object map): object graph, pop-in / fade / flash, current-wave activity line
js/panels.js          What happened (Events / API calls), Inspector (object tree + YAML)
js/player.js          lesson player, story, terminal, controls, URL (#lesson/step), page switch, layout handles
js/playground.js      playground terminal, built-ins, sample files, challenges, Tab completion
js/views.js           which diagram page each lesson screen shows (auto-pick, reason, "other page too" dot)
js/glossary.js        Glossary terms (definition + lesson + words to link), dotted links in lesson text, hover box, search panel (G)
lessons/*.js          one file per lesson (data: steps, text, actions). 00-intro.js is Lesson 0; lessons are numbered from 0 when it is first
docs/                 README screenshots, this file
```

Page 2 needs no extra wiring: `View.attach(page2)` forwards every render, selection, wave and reset, so the lesson player
and the playground only talk to page 1.

## Add a lesson

1. Copy `lessons/02-deployment.js` and change `id`, `name`, `tag`, `steps`.
2. A step has `title`, `text`, `facts`, `highlight` (components to light up) and `actions`, which run in order:
   - `{ kubectl: "get pods -o wide" }`, `{ kubectl: "apply -f x.yaml", objects: [obj] }`
   - `{ resume: "replicaset-controller" }` / `{ pause: "kubelet" }` (prefix match)
   - `{ select: "Deployment/default/web" }`, `{ select: "first:Pod" }`, `{ select: "{pod:web:0}" }`, `{ select: "pending:first" }`
   - `{pod:web:0}` inside a kubectl command = the first live pod of web
   - `until: 75` on an action = let the clock run up to 75 s (default 30 s for changes, 0 for get/logs; use `until: 0` on `select`)
   - lesson `prelude: [...]` = actions run instantly to set up the starting point
   - `{ note: ["api", "TEXT", "ok"] }`, `{ msg: {...} }` / `{ msgs: [...] }` (just an arrow, no effect)
3. Add the file to the `klLoad([...])` list at the bottom of `index.html`.
4. Optional: add sample files and a challenge in `js/playground.js`.

## Publishing

The site is served by GitHub Pages from the `main` branch (root folder). Pushing to `main` updates the live site
within a minute or two. Reload with Cmd+Shift+R (Safari: Cmd+Option+R) if the browser shows an old version.
