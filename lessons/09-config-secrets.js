/* Lesson 9 · ConfigMaps + Secrets: settings and passwords kept outside the image.
 * Based on kubernetes.io "ConfigMaps", "Secrets", "Configure a Pod to Use a ConfigMap"
 * ("Mounted ConfigMaps are updated automatically" after kubelet sync period + cache delay; env vars are not),
 * "Good practices for Kubernetes Secrets" (base64 is not encryption; encryption at rest; RBAC)
 * and `kubectl rollout restart`.
 */
(function () {
  "use strict";

  var APP = {
    apiVersion: "apps/v1", kind: "Deployment",
    metadata: { name: "app", labels: { app: "app" } },
    spec: {
      replicas: 2, selector: { matchLabels: { app: "app" } },
      template: {
        metadata: { labels: { app: "app" } },
        spec: {
          containers: [{
            name: "app", image: "busybox:1.36", command: ["sh", "-c", "echo color is $COLOR; sleep 3600"],
            env: [
              { name: "COLOR", valueFrom: { configMapKeyRef: { name: "app-config", key: "COLOR" } } },
              { name: "DB_PASSWORD", valueFrom: { secretKeyRef: { name: "db-pass", key: "password" } } }
            ],
            volumeMounts: [{ name: "config", mountPath: "/etc/config" }]
          }],
          volumes: [{ name: "config", configMap: { name: "app-config" } }]
        }
      }
    }
  };
  var APP_YAML = [
    "apiVersion: apps/v1", "kind: Deployment", "metadata:", "  name: app", "spec:", "  replicas: 2", "  selector:", "    matchLabels:", "      app: app",
    "  template:", "    metadata:", "      labels:", "        app: app", "    spec:", "      containers:", "      - name: app", "        image: busybox:1.36",
    "        command: [\"sh\", \"-c\", \"echo color is $COLOR; sleep 3600\"]", "        env:", "        - name: COLOR            # one key of a ConfigMap", "          valueFrom:",
    "            configMapKeyRef:", "              name: app-config", "              key: COLOR", "        - name: DB_PASSWORD      # one key of a Secret", "          valueFrom:",
    "            secretKeyRef:", "              name: db-pass", "              key: password", "        volumeMounts:            # every key as a file", "        - name: config",
    "          mountPath: /etc/config", "      volumes:", "      - name: config", "        configMap:", "          name: app-config"].join("\n");

  var WORKER = {
    apiVersion: "apps/v1", kind: "Deployment",
    metadata: { name: "worker", labels: { app: "worker" } },
    spec: {
      replicas: 1, selector: { matchLabels: { app: "worker" } },
      template: {
        metadata: { labels: { app: "worker" } },
        spec: { containers: [{ name: "worker", image: "busybox:1.36", command: ["sh", "-c", "echo queue is $QUEUE; sleep 3600"],
          env: [{ name: "QUEUE", valueFrom: { configMapKeyRef: { name: "worker-config", key: "QUEUE" } } }] }] }
      }
    }
  };
  var WORKER_YAML = [
    "apiVersion: apps/v1", "kind: Deployment", "metadata:", "  name: worker", "spec:", "  replicas: 1", "  selector:", "    matchLabels:", "      app: worker",
    "  template:", "    metadata:", "      labels:", "        app: worker", "    spec:", "      containers:", "      - name: worker", "        image: busybox:1.36",
    "        command: [\"sh\", \"-c\", \"echo queue is $QUEUE; sleep 3600\"]", "        env:", "        - name: QUEUE", "          valueFrom:", "            configMapKeyRef:",
    "              name: worker-config     # doesn't exist yet", "              key: QUEUE"].join("\n");
  KL.APP = APP; KL.APP_YAML = APP_YAML; KL.WORKER = WORKER; KL.WORKER_YAML = WORKER_YAML;

  KL.lesson({
    id: "config-secrets", group: "Next steps", name: "ConfigMaps + Secrets", tag: "Settings and passwords outside the image",
    overview: {
      text: [
        "The same image should run in dev and prod; only the settings change. A ConfigMap holds plain settings, a Secret holds things like passwords. Both are ordinary API objects stored in etcd.",
        "A pod can read them two ways: as environment variables (set once, when the container starts) or as files in a volume (the kubelet keeps those up to date). That difference matters as soon as you change a value."
      ],
      facts: [["ConfigMap", "plain key/value settings"], ["Secret", "base64-encoded values"], ["Pods read them as", "env vars or files"]]
    },
    steps: [
      {
        title: "A ConfigMap is just data",
        highlight: ["kubectl", "api", "etcd"],
        text: [
          "`kubectl create configmap` with two `--from-literal` keys. The API server stores it in etcd and replies. That’s all: no controller watches ConfigMaps, so nothing else moves.",
          "There’s already one ConfigMap: kube-root-ca.crt. Every namespace gets it automatically (the cluster’s CA certificate, for pods that call the API server)."
        ],
        facts: [["Keys", "COLOR=blue, MODE=production"], ["Stored in", "etcd: /registry/configmaps/default/app-config"], ["Controllers that react", "none"]],
        actions: [
          { kubectl: "create configmap app-config --from-literal=COLOR=blue --from-literal=MODE=production" },
          { kubectl: "get configmaps" }, { kubectl: "describe configmap app-config" },
          { select: "ConfigMap/default/app-config", until: 0 }
        ]
      },
      {
        title: "A Secret: base64 is not encryption",
        highlight: ["api", "etcd"],
        text: [
          "A Secret looks almost the same, but its values are base64-encoded: data.password is `czNjcjN0`. Anyone who can read the Secret can decode that (`echo czNjcjN0 | base64 -d` prints s3cr3t). It only makes binary values safe to store.",
          "What actually protects a Secret: RBAC (who may read it), encryption at rest in etcd (off by default), and the kubelet keeping it in memory (tmpfs) only on nodes that run a pod using it."
        ],
        facts: [["data.password", "czNjcjN0 = base64(\"s3cr3t\")"], ["Encrypted in etcd", "only if you turn on encryption at rest"], ["Real protection", "RBAC + encryption at rest"]],
        actions: [
          { kubectl: "create secret generic db-pass --from-literal=password=s3cr3t" },
          { kubectl: "get secret db-pass -o yaml" },
          { select: "Secret/default/db-pass", until: 0 }
        ]
      },
      {
        title: "Use them in a Deployment",
        highlight: ["kubelet"],
        text: [
          "app gets COLOR from the ConfigMap and DB_PASSWORD from the Secret as env vars, and the whole ConfigMap as files in /etc/config. Watch each kubelet: before starting the container it fetches the ConfigMap and Secret from the API server (“GET ConfigMap + Secret”), mounts the files, then starts the container with the env vars filled in.",
          "Inside the container the password is plain text again. Secrets keep values out of your image and your YAML, not away from the app."
        ],
        code: ["app.yaml", APP_YAML],
        facts: [["env COLOR", "configMapKeyRef → blue"], ["env DB_PASSWORD", "secretKeyRef → s3cr3t (decoded)"], ["/etc/config", "one file per key"]],
        actions: [
          { kubectl: "apply -f app.yaml", objects: [APP] },
          { kubectl: "get pods" },
          { kubectl: "exec {pod:app:0} -- printenv COLOR DB_PASSWORD", until: 0 },
          { kubectl: "exec {pod:app:0} -- ls /etc/config", until: 0 },
          { kubectl: "logs {pod:app:0}" },
          { select: "{pod:app:0}", until: 0 }
        ]
      },
      {
        title: "Change the ConfigMap: files yes, env no",
        highlight: ["kubelet"],
        text: [
          "Patch COLOR to green. The kubelets that mount app-config hear about it (they watch just the ConfigMaps their pods use), but they rewrite the files only on their next periodic sync of each pod, so it takes up to about a minute. Right after the patch, the file still says blue.",
          "A minute later the file says green. The env var still says blue, and it always will in this container: env vars are set once, when the container starts."
        ],
        facts: [["Mounted files", "updated after the kubelet sync (~1 min)"], ["Env vars", "never change in a running container"], ["Restarts", "none"]],
        actions: [
          { kubectl: "patch configmap app-config -p '{\"data\":{\"COLOR\":\"green\"}}'", until: 0 },
          { kubectl: "exec {pod:app:0} -- cat /etc/config/COLOR", until: 0 },
          { sleep: 62 },
          { kubectl: "exec {pod:app:0} -- cat /etc/config/COLOR", until: 0 },
          { kubectl: "exec {pod:app:0} -- printenv COLOR", until: 0 }
        ]
      },
      {
        title: "Roll out the change",
        highlight: ["cm", "kubelet"],
        text: [
          "To pick up new env values, the pods must be replaced. `kubectl rollout restart` just adds an annotation with the current time (kubectl.kubernetes.io/restartedAt) to the pod template. A changed template means a new template hash, so the Deployment does a normal rolling update (lesson 5).",
          "The new pods read the ConfigMap when they start, so they get COLOR=green."
        ],
        facts: [["rollout restart", "template annotation restartedAt"], ["Then", "new ReplicaSet, rolling update"], ["New pods", "COLOR=green"]],
        actions: [
          { kubectl: "rollout restart deployment/app" },
          { kubectl: "get pods" },
          { kubectl: "exec {pod:app:0} -- printenv COLOR", until: 0 },
          { kubectl: "logs {pod:app:0}" },
          { select: "first:ReplicaSet", until: 0 }
        ]
      },
      {
        title: "A missing ConfigMap",
        highlight: ["kubelet"],
        text: [
          "worker reads QUEUE from a ConfigMap called worker-config, which doesn’t exist. The pod is scheduled and the image is pulled, but the kubelet can’t build the container’s environment: status CreateContainerConfigError, and the Events say configmap \"worker-config\" not found.",
          "The API server accepted the Deployment anyway: it doesn’t check references to other objects. The kubelet finds out at start time and keeps retrying with back-off."
        ],
        code: ["worker.yaml", WORKER_YAML],
        facts: [["STATUS", "CreateContainerConfigError"], ["Event", "Error: configmap \"worker-config\" not found"], ["Kubelet", "retries with back-off"]],
        actions: [
          { kubectl: "apply -f worker.yaml", objects: [WORKER], until: 15 },
          { kubectl: "get pods" },
          { select: "{pod:worker:0}", until: 0 }
        ]
      },
      {
        title: "Create it: the pod starts by itself",
        highlight: ["kubelet"],
        text: [
          "Create worker-config. Nothing tells the kubelet; on its next retry it finds the ConfigMap, fills in QUEUE and starts the container. No delete, no restart needed.",
          "To make a missing ConfigMap harmless instead, mark the reference `optional: true`: the variable is then just left out."
        ],
        facts: [["Fix", "create the ConfigMap"], ["Pod", "starts on the next retry"], ["optional: true", "start without it"]],
        actions: [
          { kubectl: "create configmap worker-config --from-literal=QUEUE=jobs", until: 30 },
          { kubectl: "get pods" },
          { kubectl: "logs {pod:worker:0}" }
        ]
      }
    ],
    outro: {
      title: "Config outside the image",
      text: [
        "ConfigMaps and Secrets are plain API objects; nothing reconciles them. The kubelet reads them when it starts a container (env) and keeps mounted files in sync (with a delay). Change a value used as an env var and you need new pods: `kubectl rollout restart`.",
        "Treat base64 as packaging, not protection: limit who can read Secrets with RBAC and turn on encryption at rest on real clusters."
      ],
      facts: [["Next", "Lesson 10: Ingress"]],
      tryit: {
        intro: "Save the step 3 YAML as app.yaml first.",
        cmds: [
          "kubectl create configmap app-config --from-literal=COLOR=blue --from-literal=MODE=production",
          "kubectl create secret generic db-pass --from-literal=password=s3cr3t",
          "kubectl get secret db-pass -o jsonpath='{.data.password}' | base64 -d; echo",
          "kubectl apply -f app.yaml",
          "kubectl exec deploy/app -- printenv COLOR DB_PASSWORD",
          "kubectl exec deploy/app -- cat /etc/config/COLOR",
          "",
          "kubectl patch configmap app-config -p '{\"data\":{\"COLOR\":\"green\"}}'",
          "sleep 90; kubectl exec deploy/app -- cat /etc/config/COLOR    # green (can take 1-2 minutes)",
          "kubectl exec deploy/app -- printenv COLOR                      # still blue",
          "kubectl rollout restart deployment/app",
          "kubectl rollout status deployment/app && kubectl exec deploy/app -- printenv COLOR   # green",
          "",
          "# Secrets sit in etcd unencrypted unless encryption at rest is configured (binary output; look for s3cr3t):",
          "kubectl -n kube-system exec etcd-kind-control-plane -- etcdctl --cacert=/etc/kubernetes/pki/etcd/ca.crt \\",
          "  --cert=/etc/kubernetes/pki/etcd/server.crt --key=/etc/kubernetes/pki/etcd/server.key get /registry/secrets/default/db-pass",
          "",
          "kubectl delete deployment app; kubectl delete configmap app-config; kubectl delete secret db-pass"
        ],
        notice: [
          "base64 -d gives the password back: anyone who can read the Secret has it.",
          "The mounted file changes after a while; the env var doesn't until the pod is replaced.",
          "The etcd value contains s3cr3t in plain text (no encryption at rest on kind)."
        ]
      }
    }
  });
})();
