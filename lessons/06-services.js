/* Lesson 6 · Services + DNS: a stable name and IP in front of changing pods.
 * Based on kubernetes.io "Service", "EndpointSlices", "Virtual IPs and Service Proxies" (kube-proxy)
 * and "DNS for Services and Pods" (<service>.<namespace>.svc.cluster.local, search domains).
 */
(function () {
  "use strict";

  KL.lesson({
    id: "services", group: "Basics", name: "Services + DNS", tag: "A stable name for changing pods",
    prelude: [
      { kubectl: "apply -f web.yaml", objects: [KL.WEB] },
      { kubectl: "run client --image=busybox:1.36 --command -- sleep 3600" }
    ],
    overview: {
      text: [
        "web has 3 pods, and there’s a client pod (busybox) to make requests from. Pods come and go, and every new pod gets a new IP, so nothing should point at pod IPs directly.",
        "A Service gives the pods one stable virtual IP and DNS name. Three watchers make it work: the EndpointSlice controller tracks which pods are behind it, kube-proxy on every node turns it into network rules, and CoreDNS answers its name."
      ],
      facts: [["Pods", "web × 3 + client"], ["Service type", "ClusterIP (inside the cluster)"], ["DNS name", "web.default.svc.cluster.local"]]
    },
    steps: [
      {
        title: "Pod IPs are not stable",
        highlight: ["nodes"],
        text: [
          "Each pod got an IP from its node’s range (10.244.1.x, 10.244.2.x …). When a pod is replaced (lesson 3) the new one gets a different IP, maybe on a different node.",
          "So the client needs something that doesn’t change: a Service."
        ],
        facts: [["Pod IPs", "10.244.<node>.x"], ["Replaced pod", "new IP"], ["Fix", "Service: stable IP + name"]],
        actions: [{ kubectl: "get pods -o wide" }]
      },
      {
        title: "Create a Service",
        highlight: ["cm", "proxy", "dns"],
        text: [
          "`kubectl expose` creates a Service whose selector is app=web. The API server gives it a ClusterIP from the service range (10.96.x.y). Then the watchers react:",
          "the EndpointSlice controller creates an EndpointSlice listing the ready pod IPs; kube-proxy on every node hears about the Service and the EndpointSlice and programs rules for that IP; CoreDNS hears about the Service and starts answering its name. No process listens on the ClusterIP: it exists only as rules."
        ],
        facts: [["ClusterIP", "virtual, from 10.96.0.0/16"], ["EndpointSlice", "ready pod IPs behind it"], ["kube-proxy", "rules on every node"]],
        actions: [{ kubectl: "expose deployment web --port=80" }, { kubectl: "get svc,endpointslices" }, { select: "Service/default/web" }]
      },
      {
        title: "Call it by name",
        highlight: ["dns", "proxy"],
        text: [
          "The client runs `wget http://web`. Its /etc/resolv.conf points at the kube-dns Service (10.96.0.10) with search domains like default.svc.cluster.local, so “web” becomes web.default.svc.cluster.local and CoreDNS answers with the ClusterIP.",
          "The packet to the ClusterIP never leaves the client’s node as-is: kube-proxy’s rules there rewrite the destination (DNAT) to one ready web pod, picked at random, which may live on another node. Pink arrows are network packets, not API calls."
        ],
        facts: [["DNS", "web → web.default.svc.cluster.local → ClusterIP"], ["Then", "DNAT to a random ready pod"], ["Where", "on the client's own node"]],
        actions: [{ kubectl: "exec client -- wget -qO- http://web" }]
      },
      {
        title: "Call it again",
        highlight: ["proxy"],
        text: [
          "Each new connection is matched against the rules again, so another pod may answer. That’s the Service’s load balancing: simple, per connection, done by every node for its own pods’ traffic.",
          "Look at the terminal: the last line says which pod answered."
        ],
        facts: [["Balancing", "per connection, random"], ["Done by", "the client's node"], ["Central load balancer", "none"]],
        actions: [{ kubectl: "exec client -- wget -qO- http://web" }]
      },
      {
        title: "A pod is replaced: the endpoints follow",
        highlight: ["cm", "proxy"],
        text: [
          "Delete a web pod. As soon as it’s Terminating, the EndpointSlice controller marks it not ready, and kube-proxy everywhere stops sending new connections to it. When the replacement pod becomes Ready, it’s added, and the rules update again.",
          "The client keeps using the same name and IP the whole time."
        ],
        facts: [["Terminating pod", "ready: false → no new traffic"], ["New pod", "added when Ready"], ["Client", "same name, same IP"]],
        actions: [{ kubectl: "delete pod {pod:web:0}" }, { kubectl: "get endpointslices" }, { kubectl: "exec client -- wget -qO- http://web" }]
      }
    ],
    outro: {
      title: "Stable name, moving pods",
      text: [
        "A Service is a selector plus a virtual IP. The EndpointSlice controller keeps the list of ready pods, kube-proxy turns that list into rules on every node, and CoreDNS maps the name to the IP. All three just watch the API server.",
        "Other Service types build on this: NodePort opens a port on every node, LoadBalancer asks a cloud for an external load balancer. Both still end in the same ClusterIP rules."
      ],
      facts: [["Next", "Lesson 7: Node trouble"]],
      tryit: {
        intro: "On kind, with web from lesson 2.",
        cmds: [
          "kubectl expose deployment web --port=80",
          "kubectl get svc,endpointslices -o wide",
          "kubectl run client --image=busybox:1.36 --command -- sleep 3600",
          "kubectl exec client -- cat /etc/resolv.conf",
          "kubectl exec client -- nslookup web",
          "kubectl exec client -- wget -qO- http://web",
          "",
          "# the rules kube-proxy wrote (iptables mode; on nftables mode use: nft list ruleset | grep web)",
          "docker exec kind-worker iptables-save | grep default/web",
          "",
          "kubectl delete pod <one-web-pod>; kubectl get endpointslices -w",
          "kubectl delete pod client; kubectl delete svc web"
        ],
        notice: [
          "resolv.conf: nameserver 10.96.0.10 and the search domains that turn “web” into the full name.",
          "nslookup returns the ClusterIP, not a pod IP.",
          "iptables-save shows KUBE-SVC / KUBE-SEP chains: the ClusterIP and one entry per ready pod.",
          "The EndpointSlice changes when a pod is replaced; the Service doesn’t."
        ]
      }
    }
  });
})();
