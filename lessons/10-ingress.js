/* Lesson 10 · Ingress: HTTP from outside the cluster, routed by path to Services.
 * Based on kubernetes.io "Ingress" and "Ingress Controllers" (an Ingress does nothing without a controller;
 * pathType Prefix matches whole path elements; the longest match wins) and the kind "Ingress" guide
 * (extraPortMappings for port 80/443 on the control-plane node, deploy-ingress-nginx.yaml, curl localhost).
 */
(function () {
  "use strict";

  var API = {
    apiVersion: "apps/v1", kind: "Deployment",
    metadata: { name: "api", labels: { app: "api" } },
    spec: {
      replicas: 2, selector: { matchLabels: { app: "api" } },
      template: { metadata: { labels: { app: "api" } },
        spec: { containers: [{ name: "echo", image: "hashicorp/http-echo:1.0", args: ["-text=hello from api"], ports: [{ containerPort: 5678 }] }] } }
    }
  };
  var API_SVC = { apiVersion: "v1", kind: "Service", metadata: { name: "api", labels: { app: "api" } },
    spec: { selector: { app: "api" }, ports: [{ port: 80, targetPort: 5678 }] } };
  var ECHO_YAML = [
    "apiVersion: apps/v1", "kind: Deployment", "metadata:", "  name: api", "spec:", "  replicas: 2", "  selector:", "    matchLabels:", "      app: api",
    "  template:", "    metadata:", "      labels:", "        app: api", "    spec:", "      containers:", "      - name: echo", "        image: hashicorp/http-echo:1.0",
    "        args: [\"-text=hello from api\"]", "        ports:", "        - containerPort: 5678", "---", "apiVersion: v1", "kind: Service", "metadata:", "  name: api",
    "spec:", "  selector:", "    app: api", "  ports:", "  - port: 80", "    targetPort: 5678"].join("\n");

  var ING = {
    apiVersion: "networking.k8s.io/v1", kind: "Ingress",
    metadata: { name: "shop" },
    spec: {
      ingressClassName: "nginx",
      rules: [{ http: { paths: [
        { path: "/", pathType: "Prefix", backend: { service: { name: "web", port: { number: 80 } } } },
        { path: "/api", pathType: "Prefix", backend: { service: { name: "api", port: { number: 80 } } } }
      ] } }]
    }
  };
  var ING_YAML = [
    "apiVersion: networking.k8s.io/v1", "kind: Ingress", "metadata:", "  name: shop", "spec:", "  ingressClassName: nginx      # which controller handles it", "  rules:",
    "  - http:                      # no host: any host", "      paths:", "      - path: /", "        pathType: Prefix", "        backend:", "          service:", "            name: web",
    "            port:", "              number: 80", "      - path: /api", "        pathType: Prefix", "        backend:", "          service:", "            name: api",
    "            port:", "              number: 80"].join("\n");
  KL.ECHO_API = [API, API_SVC]; KL.ECHO_YAML = ECHO_YAML; KL.ING = ING; KL.ING_YAML = ING_YAML;

  var INSTALL = "apply -f https://kind.sigs.k8s.io/examples/ingress/deploy-ingress-nginx.yaml";

  KL.lesson({
    id: "ingress", group: "Next steps", name: "Ingress", tag: "HTTP from outside, routed by path",
    prelude: [
      { kubectl: "apply -f web.yaml", objects: [KL.WEB] },
      { kubectl: "expose deployment web --port=80" },
      { kubectl: "apply -f echo-api.yaml", objects: [API, API_SVC] }
    ],
    overview: {
      text: [
        "web (nginx × 3) and api (a small echo server × 2) each have a ClusterIP Service. ClusterIPs only work inside the cluster. How does a browser on your Mac reach them?",
        "An Ingress is a set of HTTP routing rules (host and path → Service). An Ingress controller, which you install, reads those rules and does the actual proxying. In kind, port 80 on your Mac is mapped to the control-plane node, where the controller runs."
      ],
      code: ["echo-api.yaml (the api backend; web is the nginx Deployment from lesson 2)", ECHO_YAML],
      facts: [["Services", "web:80, api:80 (ClusterIP)"], ["Goal", "localhost/ → web, localhost/api → api"], ["Needs", "an Ingress + an Ingress controller"]]
    },
    steps: [
      {
        title: "No way in from outside",
        highlight: ["kubectl"],
        text: [
          "Both Services are type ClusterIP: virtual IPs that only kube-proxy rules inside the cluster understand (lesson 6). From your Mac, `curl localhost` reaches the kind control-plane node (this kind cluster maps port 80 there, as the kind Ingress guide does), but nothing listens on port 80 inside it.",
          "Ways in: NodePort (a port on every node), LoadBalancer (a cloud load balancer), or Ingress (one HTTP entry point that routes by host and path)."
        ],
        facts: [["ClusterIP", "inside the cluster only"], ["localhost:80", "→ kind-control-plane:80 (port mapping)"], ["Listening there", "nothing yet"]],
        actions: [{ kubectl: "get svc" }, { curl: "localhost" }]
      },
      {
        title: "An Ingress on its own does nothing",
        highlight: ["api", "etcd"],
        text: [
          "Apply the Ingress: `/` goes to web, `/api` goes to api. The API server stores it in etcd, and that’s it. kube-controller-manager has no controller for Ingress, so no one reacts: ADDRESS stays empty and curl still fails.",
          "Ingress is an API without a built-in implementation. You pick and install a controller (ingress-nginx, Traefik, a cloud one …); `ingressClassName` says which one should handle this Ingress."
        ],
        code: ["ingress.yaml", ING_YAML],
        facts: [["Stored", "yes, in etcd"], ["ADDRESS", "empty"], ["Built-in Ingress controller", "none"]],
        actions: [{ kubectl: "apply -f ingress.yaml", objects: [ING] }, { kubectl: "get ingress" }, { curl: "localhost" }, { select: "Ingress/default/shop", until: 0 }]
      },
      {
        title: "Install an Ingress controller",
        highlight: ["ingress"],
        text: [
          "Apply the kind build of ingress-nginx: a namespace, RBAC, an IngressClass called nginx, and the controller Deployment. kind pins the controller pod to the control-plane node (where port 80 is mapped) using a node label.",
          "When it starts, the controller lists and watches Ingresses, Services and EndpointSlices. It finds shop, turns its rules into nginx config, and writes its address into the Ingress status: ADDRESS localhost."
        ],
        facts: [["Controller", "ingress-nginx pod on kind-control-plane"], ["Watches", "Ingress, Service, EndpointSlice"], ["Writes", "status.loadBalancer: localhost"]],
        actions: [{ kubectl: INSTALL, until: 20 }, { kubectl: "get pods -n ingress-nginx" }, { kubectl: "get ingress" }, { select: "Ingress/default/shop", until: 0 }]
      },
      {
        title: "Route by path",
        highlight: ["ingress"],
        text: [
          "Now curl works. The controller picks the longest matching path: `/` → web, `/api` and `/api/orders` → api. Prefix matches whole path segments, so `/apiv2` doesn’t match /api and goes to web.",
          "Watch the pink arrows: the controller sends the request straight to a pod IP it learned from the Service’s EndpointSlice. It doesn’t go through the ClusterIP or kube-proxy."
        ],
        facts: [["/", "web"], ["/api, /api/orders", "api (longest prefix wins)"], ["/apiv2", "web (Prefix = whole segments)"]],
        actions: [{ curl: "localhost/" }, { curl: "localhost/api" }, { curl: "localhost/api/orders" }, { curl: "localhost/apiv2" }]
      },
      {
        title: "No endpoints: 503",
        highlight: ["cm", "ingress"],
        text: [
          "Scale api to 0. The EndpointSlice controller empties api’s EndpointSlice, the Ingress controller hears about it (it watches EndpointSlices too) and has nowhere to send /api: 503 Service Temporarily Unavailable. web keeps working.",
          "Scale back to 2: as soon as the new pods are Ready they’re in the EndpointSlice again, and /api answers. The Ingress itself never changed."
        ],
        facts: [["api replicas 0", "/api → 503"], ["Back to 2", "/api → 200 once pods are Ready"], ["Ingress object", "unchanged"]],
        actions: [
          { kubectl: "scale deployment api --replicas=0", until: 15 },
          { curl: "localhost/api" },
          { kubectl: "scale deployment api --replicas=2", until: 20 },
          { curl: "localhost/api" },
          { kubectl: "describe ingress shop" }
        ]
      }
    ],
    outro: {
      title: "One way in, many Services behind it",
      text: [
        "An Ingress is only routing rules. The Ingress controller is a normal pod that watches the API server (Ingresses, Services, EndpointSlices), configures its proxy, and forwards each request straight to a ready pod.",
        "Real clusters add hosts (`host: shop.example.com`), TLS (a Secret with the certificate in spec.tls) and a cloud LoadBalancer Service in front of the controller. The newer Gateway API does the same job with more structure."
      ],
      facts: [["Next", "Lesson 11: HPA"]],
      tryit: {
        intro: "This needs a kind cluster with port 80/443 mapped to the control-plane node, so it means re-creating the cluster (from the kind Ingress guide). Save ingress.yaml (step 2) and echo-api.yaml (overview) first.",
        cmds: [
          "cat > kind-ingress.yaml <<'EOF'",
          "kind: Cluster",
          "apiVersion: kind.x-k8s.io/v1alpha4",
          "nodes:",
          "- role: control-plane",
          "  labels:",
          "    ingress-ready: \"true\"",
          "  extraPortMappings:",
          "  - containerPort: 80",
          "    hostPort: 80",
          "  - containerPort: 443",
          "    hostPort: 443",
          "- role: worker",
          "- role: worker",
          "- role: worker",
          "EOF",
          "kind delete cluster && kind create cluster --config kind-ingress.yaml",
          "",
          "kubectl apply -f https://kind.sigs.k8s.io/examples/ingress/deploy-ingress-nginx.yaml",
          "kubectl wait -n ingress-nginx --for=condition=ready pod -l app.kubernetes.io/component=controller --timeout=90s",
          "",
          "kubectl create deployment web --image=nginx:1.27 --replicas=3 && kubectl expose deployment web --port=80",
          "kubectl apply -f echo-api.yaml && kubectl apply -f ingress.yaml",
          "kubectl get ingress -w            # wait for ADDRESS localhost, then Ctrl+C",
          "curl localhost/ ; curl localhost/api ; curl localhost/apiv2",
          "kubectl scale deployment api --replicas=0 && curl localhost/api     # 503"
        ],
        notice: [
          "Before the controller is installed, the Ingress has no ADDRESS and curl gets nothing.",
          "/api answers “hello from api”; / and /apiv2 answer with the nginx page.",
          "kubectl logs -n ingress-nginx deploy/ingress-nginx-controller shows each request and the pod IP it went to."
        ]
      }
    }
  });
})();
