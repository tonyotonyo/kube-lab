/* Lesson 13 · NetworkPolicy: firewall rules for pods, by label.
 * Based on kubernetes.io "Network Policies" (isolation, additive allow rules, default deny, DNS and egress)
 * and the "Declare Network Policy" task (access=true label). In kind, kindnet enforces policies on every node.
 */
(function () {
  "use strict";
  function np(name, spec) { return { apiVersion: "networking.k8s.io/v1", kind: "NetworkPolicy", metadata: { name: name }, spec: spec }; }

  var DENY = np("default-deny-ingress", { podSelector: {}, policyTypes: ["Ingress"] });
  var DENY_YAML = ["apiVersion: networking.k8s.io/v1", "kind: NetworkPolicy", "metadata:", "  name: default-deny-ingress", "spec:",
    "  podSelector: {}          # every pod in the namespace", "  policyTypes: [\"Ingress\"]  # no ingress rules = nothing allowed in"].join("\n");

  var ALLOW = np("web-allow-access", { podSelector: { matchLabels: { app: "web" } }, policyTypes: ["Ingress"],
    ingress: [{ from: [{ podSelector: { matchLabels: { access: "true" } } }], ports: [{ protocol: "TCP", port: 80 }] }] });
  var ALLOW_YAML = ["apiVersion: networking.k8s.io/v1", "kind: NetworkPolicy", "metadata:", "  name: web-allow-access", "spec:",
    "  podSelector:", "    matchLabels:", "      app: web               # protects the web pods", "  policyTypes: [\"Ingress\"]", "  ingress:", "  - from:",
    "    - podSelector:", "        matchLabels:", "          access: \"true\"     # only pods with this label", "    ports:", "    - protocol: TCP", "      port: 80"].join("\n");

  var EG_DENY = np("client-egress", { podSelector: { matchLabels: { run: "client" } }, policyTypes: ["Egress"] });
  var EG_DENY_YAML = ["apiVersion: networking.k8s.io/v1", "kind: NetworkPolicy", "metadata:", "  name: client-egress", "spec:",
    "  podSelector:", "    matchLabels:", "      run: client", "  policyTypes: [\"Egress\"]   # no egress rules = nothing allowed out"].join("\n");

  var EG_FIX = np("client-egress", { podSelector: { matchLabels: { run: "client" } }, policyTypes: ["Egress"],
    egress: [
      { to: [{ namespaceSelector: { matchLabels: { "kubernetes.io/metadata.name": "kube-system" } }, podSelector: { matchLabels: { "k8s-app": "kube-dns" } } }],
        ports: [{ protocol: "UDP", port: 53 }, { protocol: "TCP", port: 53 }] },
      { to: [{ podSelector: { matchLabels: { app: "web" } } }], ports: [{ protocol: "TCP", port: 80 }] }
    ] });
  var EG_FIX_YAML = ["apiVersion: networking.k8s.io/v1", "kind: NetworkPolicy", "metadata:", "  name: client-egress", "spec:",
    "  podSelector:", "    matchLabels:", "      run: client", "  policyTypes: [\"Egress\"]", "  egress:", "  - to:                         # 1) DNS: CoreDNS in kube-system",
    "    - namespaceSelector:", "        matchLabels:", "          kubernetes.io/metadata.name: kube-system", "      podSelector:", "        matchLabels:", "          k8s-app: kube-dns",
    "    ports:", "    - protocol: UDP", "      port: 53", "    - protocol: TCP", "      port: 53", "  - to:                         # 2) the web pods on port 80",
    "    - podSelector:", "        matchLabels:", "          app: web", "    ports:", "    - protocol: TCP", "      port: 80"].join("\n");
  KL.NP = { DENY: [DENY, DENY_YAML], ALLOW: [ALLOW, ALLOW_YAML], EG_DENY: [EG_DENY, EG_DENY_YAML], EG_FIX: [EG_FIX, EG_FIX_YAML] };

  var WGET = "exec client -- wget -qO- --timeout=2 http://web";

  KL.lesson({
    id: "network-policy", group: "Next steps", name: "NetworkPolicy", tag: "Who may talk to whom",
    prelude: [
      { kubectl: "apply -f web.yaml", objects: [KL.WEB] },
      { kubectl: "expose deployment web --port=80" },
      { kubectl: "run client --image=busybox:1.36 --command -- sleep 3600" }
    ],
    select: "Pod/default/client",
    overview: {
      text: [
        "By default every pod can reach every other pod, in every namespace. Fine for a lab; on a shared cluster you want walls: only the frontend may call the API, only the API may call the database.",
        "A NetworkPolicy picks pods by label and lists what may come in (ingress) or go out (egress). It’s enforced by the network plugin on each node, not by the control plane. kind’s plugin, kindnet, enforces them; some plugins silently don’t, and then a policy is just a stored object."
      ],
      facts: [["Already running", "web (3 pods) + Service web + pod client"], ["Default", "everything allowed"], ["Enforced by", "the CNI on each node (kindnet)"]]
    },
    steps: [
      {
        title: "Open by default",
        highlight: ["nodes"],
        text: [
          "client calls the web Service by name: a DNS lookup to CoreDNS, then kube-proxy’s rules send the connection to one web pod. No policy exists, so nothing is checked.",
          "`--timeout=2` makes busybox wget give up after 2 seconds. You’ll want that in the next steps: a blocked packet is dropped, not refused, so without a timeout the client just hangs."
        ],
        facts: [["Policies", "none"], ["client → web", "allowed"], ["wget --timeout=2", "fail fast when blocked"]],
        actions: [{ kubectl: WGET, until: 0 }]
      },
      {
        title: "Deny all incoming traffic",
        highlight: ["kubectl", "api", "etcd"],
        text: [
          "podSelector: {} selects every pod in the namespace, policyTypes: Ingress with no rules allows nothing in. Watch the diagram: the policy is stored in etcd and no controller in the control plane reacts. kindnet on each node watches policies and updates the node’s packet filter.",
          "Now the request times out. Every pod in default is isolated for ingress, including web."
        ],
        code: ["deny.yaml", DENY_YAML],
        facts: [["Selects", "all pods (podSelector: {})"], ["Ingress rules", "none → nothing allowed in"], ["client → web", "dropped → timed out"]],
        actions: [
          { kubectl: "apply -f deny.yaml", objects: [DENY] },
          { kubectl: "get networkpolicy" },
          { kubectl: WGET, until: 0 },
          { select: "NetworkPolicy/default/default-deny-ingress", until: 0 }
        ]
      },
      {
        title: "Allow one kind of client",
        highlight: ["nodes"],
        text: [
          "web-allow-access lets pods labelled access=true reach the web pods on port 80. Policies add up: the deny-all still exists, but web now has one allow rule. client has no such label, so it’s still blocked.",
          "Add the label to client and the same request works. Access follows labels, not pod names or IPs, so new pods with the label get in automatically."
        ],
        code: ["allow.yaml", ALLOW_YAML],
        facts: [["Rule", "from access=true, TCP 80"], ["Before the label", "timed out"], ["After `kubectl label`", "200 OK"]],
        actions: [
          { kubectl: "apply -f allow.yaml", objects: [ALLOW] },
          { kubectl: WGET, until: 0 },
          { kubectl: "label pod client access=true" },
          { kubectl: "get pods --show-labels" },
          { kubectl: WGET, until: 0 },
          { select: "NetworkPolicy/default/web-allow-access", until: 0 }
        ]
      },
      {
        title: "Egress: the DNS trap",
        highlight: ["dns"],
        text: [
          "Now limit what client may send. A policy with policyTypes: Egress and no rules blocks everything going out, including the DNS lookup to CoreDNS on port 53. The error isn’t a timeout this time: “bad address 'web'”, because the name never resolved.",
          "This is the classic mistake with egress policies: always allow DNS first."
        ],
        code: ["egress.yaml", EG_DENY_YAML],
        facts: [["Selects", "run=client"], ["Egress rules", "none"], ["Symptom", "bad address (DNS blocked)"]],
        actions: [
          { kubectl: "apply -f egress.yaml", objects: [EG_DENY] },
          { kubectl: WGET, until: 0 }
        ]
      },
      {
        title: "Allow DNS, then the app",
        highlight: ["dns", "nodes"],
        text: [
          "Two egress rules: DNS to the CoreDNS pods in kube-system (UDP and TCP 53), and TCP 80 to the web pods. Each ‘to’ entry with both namespaceSelector and podSelector means “these pods in that namespace”.",
          "Both sides must agree: client’s egress allows the call, and web’s ingress allows client (access=true). Remove either and the packet is dropped."
        ],
        code: ["egress.yaml", EG_FIX_YAML],
        facts: [["Rule 1", "kube-dns pods, port 53"], ["Rule 2", "app=web, port 80"], ["Needed", "egress of client AND ingress of web"]],
        actions: [
          { kubectl: "apply -f egress.yaml", objects: [EG_FIX] },
          { kubectl: WGET, until: 0 },
          { kubectl: "describe networkpolicy client-egress" }
        ]
      }
    ],
    outro: {
      title: "Allow-lists, by label",
      text: [
        "A pod is open until a policy selects it; then only what some rule allows gets through, and rules from several policies add up. Ingress rules protect the receiver, egress rules limit the sender, and a connection needs both to agree. Blocked packets are dropped, so clients time out.",
        "A good default per namespace: deny all ingress, then allow what each app needs. Remember that an Ingress controller and monitoring are clients too: allow them by namespaceSelector."
      ],
      facts: [["Done", "all lessons (0–13): try the Playground"]],
      tryit: {
        intro: "Recent kind versions ship kindnet with NetworkPolicy support. Save the YAML from steps 2–5 first.",
        cmds: [
          "kubectl create deployment web --image=nginx:1.27 --replicas=3",
          "kubectl expose deployment web --port=80",
          "kubectl run client --image=busybox:1.36 --command -- sleep 3600",
          "kubectl exec client -- wget -qO- --timeout=2 http://web        # works",
          "",
          "kubectl apply -f deny.yaml",
          "kubectl exec client -- wget -qO- --timeout=2 http://web        # download timed out",
          "kubectl apply -f allow.yaml",
          "kubectl label pod client access=true",
          "kubectl exec client -- wget -qO- --timeout=2 http://web        # works again",
          "",
          "kubectl apply -f egress.yaml    # the deny version: bad address 'web'",
          "kubectl get networkpolicy; kubectl describe networkpolicy client-egress",
          "kubectl delete networkpolicy --all"
        ],
        notice: [
          "If the deny step still answers, your CNI doesn't enforce NetworkPolicy (older kind versions, some plugins): the object is stored, nothing checks it.",
          "kubectl describe networkpolicy shows the rules in plain words; there's no status telling you whether anything enforces them."
        ]
      }
    }
  });
})();
