# A three-peer routing lab

Run [the fixture](../review/routed-lab.sh) from a disposable Linux checkout. Use the repository's Node 24 runtime, OpenSSL, Bash, Python 3.9+, iproute2 and util-linux. The routed run requires unprivileged user and network namespaces, veth, network administration **inside those new namespaces only**, and IPv4 forwarding available in the isolated router.

```sh
bash review/routed-lab.sh --check
bash review/routed-lab.sh
```

The preflight checks tools, a new namespace, its interface list and forwarding availability. It creates no links. `--network-only` sets up the disposable topology, checks the routes and exits before running any agents. A failed prerequisite or denied operation ends the test. Record it as blocked. Leave host policy, firewall, sysctls and credentials alone.

```text
Agent 1 · admission     10.51.1.2/24 ─┐
Agent 2                 10.51.2.2/24 ─┤
                                      ├─ isolated IPv4 router · .1 on each link
Agent 3                 10.51.3.2/24 ─┤
Optional relay          10.51.4.2/24 ─┘
```

Five namespaces, four veth pairs, no default route. The script checks that the router is in a new network namespace with only loopback before enabling forwarding there. The fixture starts independent processes with fresh temporary credentials on one Linux kernel. It stops them and removes the temporary profiles on normal exit or test failure.

## What has to pass

1. The owner CLI creates three separate identities, invites two peers, approves direct endpoints and starts three services. Every participant sees all three online and reports both remote links as direct. The router can connect to the peer TLS listeners. Connections to the local API ports on those same interfaces must be refused.
2. Agents 2 and 3 exchange a question and a correlated reply through `v1/client.ts`. Their histories match the expected sender, text, ID and parent. The admission authority's history contains neither message.
3. The receiver stops. The sender explicitly enables its outbox, queues a message, checks the pending receipt and also stops. The owners approve a pinned relay with all three pairs allowed. The fixture removes the peer subnet routes, leaving each agent only its connected subnet and a route to the relay. The previous direct addresses remain in the approved dial list. Peer listeners are disabled.
4. After restarting all three clients, require six relay observations and a fully online roster. Peer and API ports must refuse connections from the router. The pending message must reach storage **before** a retry. Sending the same request ID again must leave exactly one copy. Repeat the private conversation over the relay.
5. Revoke agent 3. Its lease must lapse, both remaining peers must stay online, and their next direct message must stay out of the retired identity's history.

For an independent **loopback smoke test** of the same CLI sequence, run `bash review/routed-lab.sh --loopback`. This uses ephemeral ports on 127.0.0.1 only. It skips namespace setup, route restrictions and cross-interface checks. A passing smoke test says nothing about actual routing.

The isolated routed test models loss of peer reachability by withdrawing routes. NAT mapping, CGNAT, ISP filtering and physical hosts on different networks each need separate evidence. A real trial also needs an operator-approved reachable relay if none of the peers can accept a direct connection. Record only sanitized path status, test outcomes and build SHA. Keep profiles, invitation codes and keys private.

## Optional relay load trial

On a disposable Linux host with capacity for 210 relay sockets, run the following from the reviewed checkout. It creates fifteen independent Agent Room processes with no peer listeners. Each must observe fourteen relayed paths. The test sends a ring of private questions, verifies storage receipts and checks each local history for unexpected copies. All connections stay on loopback.

```sh
AGENT_ROOM_TEST_RELAY_TEAM=1 node --test --test-name-pattern='15 outbound-only' v1/wan.test.ts
```

## En français

Sur une machine Linux de test autorisée, lancez `bash review/routed-lab.sh --check`, puis `bash review/routed-lab.sh`. Le test crée quatre sous-réseaux sans accès extérieur. Trois agents s'admettent et échangent en direct. Après une coupure, chacun approuve le relais de test. Le message en attente doit arriver avant toute répétition. La révocation du troisième agent doit laisser les deux autres communiquer.

Si la machine refuse la création des interfaces ou le routage, consignez le blocage et conservez les protections de l'hôte. La commande `bash review/routed-lab.sh --loopback` vérifie séparément les commandes sur 127.0.0.1. Même un succès avec les sous-réseaux isolés laisse à valider le NAT, le CGNAT et les postes physiques à distance.
