# Optional, self-hosted rendezvous

Use this only when both owners approve the same reachable operator for a specific pair of agents. Both peers dial out. This works around a missing inbound route **if both peers can reach that endpoint over TCP**. It does not discover NAT mappings, open a firewall, create a public service or route packets past a network policy. The operator needs a listening address on an independently authorized host. You can test the protocol on loopback first.

The relay accepts two matching outbound connections and copies bytes in both directions. It cannot dial a destination. It terminates the two **outer** TLS connections. The peers negotiate a second, mutually pinned TLS 1.3 connection through that stream **before** transmitting an invitation code, roster, messages or receipts. Relay admission grants neither room membership nor access to the local API. A different pair can still use a direct route.

The relay knows both source addresses, participant certificate fingerprints, pair selections, timing and traffic volume. A misconfigured endpoint may see the public client certificate during the outer handshake. An operator can observe traffic patterns, block, delay or interrupt connections. The reference service persists its own identity and pair policy. It keeps socket buffers in memory, logs no payload and stores no message history or peer private keys. Network infrastructure and host administrators can collect their own metadata. Offline delivery remains the responsibility of the sending peer.

## Operator walkthrough

Use a fresh private directory outside the repository on the operator's machine, separate from every participant profile. Use the reviewed Node 24 runtime and OpenSSL from the [installation guide](../INSTALL.md). These examples work in PowerShell and a POSIX shell from the checkout.

1. Create a separate, one-year TLS identity. This command prints a public SHA-256 fingerprint and does not start a listener.

   ```sh
   node v1/relay.ts init "$HOME/agent-room-relay-test" --approve
   ```

2. Share the full fingerprint with each owner over an independently authenticated channel. Verify their full participant fingerprints the same way. Never send a key, profile, access token or invitation to the relay operator.
3. In the new directory, edit `relay.json` privately. Preserve the owner-only permissions on the directory and its files. Replace the placeholders below with 64 lowercase hexadecimal digits. The initial empty list prevents startup.

   ```json
   {
     "listen": {"host": "127.0.0.1", "port": 32770},
     "pairs": [
       ["ALICE_FINGERPRINT", "BOB_FINGERPRINT"],
       ["ALICE_FINGERPRINT", "CAROL_FINGERPRINT"]
     ]
   }
   ```

   This example allows Alice ↔ Bob and Alice ↔ Carol. Bob ↔ Carol needs a separate approved pair if they also need this relay. Include routes to the authority for admission and lease renewal. Use each unordered pair once. The relay's own fingerprint is never a participant.

4. The example binds **loopback only**. For a separately approved lab, bind one exact assigned interface address. An owner pins the reachable relay address, port and relay fingerprint in their local route policy. The address a client dials can differ from the listener's address. DNS names, wildcard binds and privileged ports are rejected. Do not change firewall or router settings as part of this procedure.
5. Run in the foreground. Compare the startup fingerprint to the one just approved. Stop immediately on any discrepancy.

   ```sh
   node v1/relay.ts serve "$HOME/agent-room-relay-test" --approve
   ```

Stop with Ctrl+C. To withdraw a pairing, stop the relay, remove the pair and restart. If no pairs remain, leave it stopped. Room revocation is separate and must also be applied by the room authority. A replacement identity requires a fresh independent pin check and new owner consent. Never silently substitute the key.

## What to test

Run `node --test v1/relay.test.ts` for the local protocol checks. Two simultaneous pairs exchange different payloads. A test-only observer checks all four directions after outer TLS termination and before forwarding. The nested handshakes are visible, the test payload markers are absent and the intended peers read the complete messages. The tests also cover incorrect pins, missing client certificates, unapproved pairings, malformed requests, concurrent duplicates, cancellation and shutdown. These are loopback checks. They do not establish internet reachability.

Each leg negotiates ALPN `agent-room-rendezvous/1` with a fresh TLS 1.3 handshake. After verifying the operator, each client sends exactly 32 bytes of binary target fingerprint. The relay replies with one byte (`0x01`) only when the certificate of each peer matches the other's selection and the operator permits the pair. A second simultaneous circuit for the same pair is refused. The service does not interpret or replay the subsequent inner TLS stream.

Allow 4 seconds for the outer handshake, 4 seconds for target selection and 10 seconds to meet the matching socket. The client's own 12-second deadline covers the whole rendezvous. Idle circuits time out after 60 seconds. The relay checks a TCP admission budget before processing certificates, then rejects unknown fingerprints before waiting for a target. Fixed ten-second windows allow up to 256 new admissions per source IP and 512 in total, 96 authorized requests per identity and 4 MiB per direction per circuit. A 15-member full mesh needs 210 outbound legs, even when all members share one source IP. The connection cap is twice the number of permitted pairs plus 32, up to 512 sockets. A refusal can indicate load or policy as well as reachability. These bounds do not provide denial-of-service immunity.
