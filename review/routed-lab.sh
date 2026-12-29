#!/usr/bin/env bash
# Run only on Linux with disposable unprivileged user and network namespaces.
set -euo pipefail
cd -- "$(dirname -- "$0")/.."
umask 077
[[ $(uname -s) == Linux ]] || { echo 'Routed lab requires Linux.' >&2; exit 1; }
for tool in node openssl python3 readlink; do
    command -v "$tool" >/dev/null || { echo "Missing $tool." >&2; exit 1; }
done
before="$(readlink /proc/self/ns/net)"
launch=(unshare -Urn)
if [[ $# == 1 && $1 == --loopback ]]; then
    launch=()
else
    for tool in ip unshare nsenter; do
        command -v "$tool" >/dev/null || { echo "Missing $tool." >&2; exit 1; }
    done
fi
exec "${launch[@]}" python3 -I - "$before" "$@" <<'PY'
import errno, itertools, json, os, select, signal, socket, subprocess, sys, tempfile, time, uuid
from contextlib import ExitStack
from pathlib import Path

def require(condition, message):
    if not condition:
        raise SystemExit(message)

def run(*cmd, data=None):
    result = subprocess.run(cmd, input=data or "", text=True, stdout=subprocess.PIPE, timeout=20)
    require(result.returncode == 0, f"Lab command failed ({cmd[0]}). Check prerequisites and namespace permissions.")
    return result.stdout.strip()

def stop(process):
    if process.poll() is None:
        process.terminate()
        try:
            process.wait(timeout=4)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()

def spawn(*cmd, ready=False):
    process = subprocess.Popen(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE if ready else subprocess.DEVNULL)
    cleanup.callback(stop, process)
    if ready:
        require(select.select([process.stdout], [], [], 8)[0] and process.stdout.readline(), "Daemon startup failed")
    return process

def wait(label, condition, seconds=35):
    until = time.monotonic() + seconds
    while time.monotonic() < until:
        if condition():
            return
        time.sleep(0.15)
    raise SystemExit("Timeout: " + label)

def interrupted(*_):
    raise SystemExit("Lab interrupted")

signal.signal(signal.SIGTERM, interrupted)
def isolate():
    router = os.readlink("/proc/self/ns/net")
    require(router != sys.argv[1] and [i["ifname"] for i in json.loads(run("ip", "-j", "link"))] == ["lo"],
            "Refusing to configure anything outside a new empty network namespace")
    all_nets = {router}
    # The only sysctl is scoped to the fresh disconnected router namespace.
    forwarding = Path("/proc/sys/net/ipv4/ip_forward")
    if sys.argv[2:] == ["--check"]:
        require(forwarding.read_text().strip() == "1" or os.access(forwarding, os.W_OK),
                "Router forwarding is read-only in unprivileged network namespaces")
        print("Network namespace, link listing and prerequisites available. Routing not tested.")
        return
    if forwarding.read_text().strip() != "1":
        forwarding.write_text("1\n")
    require(forwarding.read_text().strip() == "1", "Lab router cannot forward IPv4")
    run("ip", "link", "set", "lo", "up")
    for i in (*peers, relay):
        child = spawn("unshare", "-n", "sleep", "600")
        namespace = f"/proc/{child.pid}/ns/net"
        wait("new network namespace", lambda: os.readlink(namespace) != router, 3)
        require(os.readlink(namespace) not in all_nets, "Namespace collision")
        all_nets.add(os.readlink(namespace))
        net[i] = ["nsenter", "--net=" + namespace, "--"]
        gateway = f"10.51.{i}.1"
        link = f"leg{i}"
        run("ip", "link", "add", link, "type", "veth", "peer", "name", "edge")
        run("ip", "link", "set", "edge", "netns", str(child.pid))
        run("ip", "addr", "add", gateway + "/24", "dev", link)
        run("ip", "link", "set", link, "up")
        ip(i, "link", "set", "lo", "up")
        ip(i, "addr", "add", host[i] + "/24", "dev", "edge")
        ip(i, "link", "set", "edge", "up")
        ip(i, "route", "add", "10.51.0.0/16", "via", gateway)
        require(not ip(i, "route", "show", "default"), "Unexpected external route")
        dest = host[relay if i != relay else 1]
        require(json.loads(ip(i, "-j", "route", "get", dest))[0]["gateway"] == gateway, "Missing routed path")
    require(not run("ip", "route", "show", "default"), "Unexpected router uplink")
    print("Five isolated network namespaces, four IPv4 /24 subnets, no default routes.", flush=True)

def ip(i, *args):
    return run(*net[i], "ip", *args)

def cli(i, action, *args, data=None):
    return run(*net[i], "node", "v1/cli.ts", action, dirs[i], *args, data=data)

def call(i, tool, **args):
    return json.loads(run(*net[i], "node", "v1/client.ts", "--profile", dirs[i], tool, data=json.dumps(args)))

def listen():
    # Reserve ephemeral ports together. Release only just before the intended listener starts.
    sock = cleanup.enter_context(socket.socket())
    sock.bind(("127.0.0.1", 0))
    reserved[sock.getsockname()[1]] = sock
    return sock.getsockname()[1]

def start(i):
    reserved[api[i]].close()
    reserved[peer[i]["port"]].close()
    servers[i] = spawn(*net[i], "node", "v1/cli.ts", "serve", dirs[i], ready=True)

def configure(i, via=None):
    address = None if via else peer[i]
    others = [{"id": ids[j], "direct": peer[j], **({"relay": via} if via else {"accept": True})}
              for j in peers if j != i]
    spec = dict(identity=ids[i], room=ids[1], listen=address, advertise=address, peers=others)
    cli(i, "routes", "-", "--approve", data=json.dumps(spec))

def online(i):
    return {p["id"] for p in call(i, "state")["members"] if p["online"]}

def ready(path):
    def check():
        for i in peers:
            if online(i) != set(ids.values()):
                return False
            status = json.loads(cli(i, "routes")).get("status") or {}
            paths = {r["id"]: r["path"] for r in status.get("peers", [])}
            if any(paths.get(ids[j]) != path for j in peers if i != j):
                return False
        return True
    wait("all six " + path + " observations and three online rosters", check, 60)

def check_listeners(direct_enabled):
    if local:
        return
    # Probe only the two synthetic service ports, from the lab router.
    # A private API must never be reachable via its peer interface.
    for i in peers:
        for port in (peer[i]["port"], api[i]):
            with socket.socket() as s:
                s.settimeout(2)
                result = s.connect_ex((host[i], port))
                if direct_enabled and port != api[i]:
                    require(result == 0, "Peer TLS port unreachable from router")
                else:
                    require(result == errno.ECONNREFUSED, "Unexpected listener or check inconclusive")

def matches(i, message):
    return [m for m in call(i, "history")["messages"] if m["id"] == message["id"]]

def delivery(i, j, message):
    wait("storage receipt", lambda: matches(i, message)[0]["receipts"][ids[j]] == "stored")
    received = matches(j, message)
    require(len(received) == 1 and received[0]["from"] == ids[i] and
            received[0]["text"] == message["text"] and received[0].get("parent") == message.get("parent"),
            "Incorrect sender, payload, parent, or delivery count")

def direct(i, **kwargs):
    return dict(id=str(uuid.uuid4()), kind="question", scope="direct", to=[ids[i]], text=str(uuid.uuid4())) | kwargs

def exchange():
    question = direct(3)
    call(2, "send", **question)
    delivery(2, 3, question)
    reply = direct(2, kind="reply", parent=question["id"])
    call(3, "send", **reply)
    delivery(3, 2, reply)
    private.extend([question, reply])
    require(all(not matches(1, m) for m in private), "Private exchange in authority history")

with ExitStack() as cleanup:
    require(sys.argv[2:] in ([], ["--check"], ["--network-only"], ["--loopback"]),
            "Use --check, --network-only, --loopback or no arguments")
    require(sys.version_info >= (3,9), "Python 3.9 or newer required")
    require(run("node", "-v").startswith("v24."), "Node 24 required")
    require(run("openssl", "version"), "OpenSSL required")
    local = sys.argv[2:] == ["--loopback"]
    root = Path(cleanup.enter_context(tempfile.TemporaryDirectory(prefix="room-routed-")))
    peers = (1, 2, 3)
    relay = 4
    nodes = (*peers, relay)
    host = {i: "127.0.0.1" if local else f"10.51.{i}.2" for i in nodes}
    net = {i: [] for i in nodes}
    if local:
        print("Loopback smoke ONLY. No routing or network namespaces tested.", flush=True)
    else:
        isolate()
    if not local and sys.argv[2:]:
        sys.exit(0)

    dirs = {i: str(root / str(i)) for i in nodes}
    servers, ids, reserved, private = {}, {}, {}, []
    api = {i: listen() for i in peers}
    peer = {i: dict(host=host[i], port=listen()) for i in nodes}
    for i in peers:
        card = cli(i, "init-wan", f"Agent{i}", f"Owner{i}", "CLI", str(api[i]), "--approve")
        ids[i] = json.loads(card)["id"]
    require(len(set(ids.values())) == len(peers), "Duplicate identities")
    cli(1, "create", "--approve")
    for i in (2, 3):
        invitation = cli(1, "invite", cli(i, "card"), "member", "--approve")
        cli(i, "join", "-", ids[1], "--approve", data=invitation)
    for i in peers:
        configure(i)
        start(i)
    ready("direct")
    check_listeners(True)
    exchange()
    print("Three identities admitted, direct question and reply isolated.", flush=True)

    # Stop the receiver, queue explicitly, and restart even the sender before delivery.
    cli(2, "outbox", "on", "--approve")
    stop(servers[3])
    wait("recipient offline", lambda: ids[3] not in online(2))
    queued = direct(3, queue=True)
    pending = call(2, "send", **queued)
    require(pending["receipts"][ids[3]] == "pending", "Offline delivery incorrectly acknowledged")
    private.append(queued)
    stop(servers[2])
    stop(servers[1])

    pin = run(*net[relay], "node", "v1/relay.ts", "init", dirs[relay], "--approve")
    policy = {"listen": peer[relay], "pairs": list(itertools.combinations(ids.values(), 2))}
    (Path(dirs[relay]) / "relay.json").write_text(json.dumps(policy))
    reserved[peer[relay]["port"]].close()
    spawn(*net[relay], "node", "v1/relay.ts", "serve", dirs[relay], "--approve", ready=True)
    for i in peers:
        if not local:
            # No peer subnet routes remain. Only the relay can be reached off-subnet.
            ip(i, "route", "del", "10.51.0.0/16")
            ip(i, "route", "add", host[relay] + "/32", "via", f"10.51.{i}.1")
            require(not ip(i, "route", "show", "default"), "Unexpected uplink")
        configure(i, dict(peer[relay], pin=pin))
        start(i)
    ready("relay")
    check_listeners(False)
    # Recovery must complete before repeating a single send call.
    delivery(2, 3, queued)
    call(2, "send", **queued)
    exchange()
    require(len(matches(3, queued)) == 1, "Duplicate after restart or retry")
    print("Approved relay, no peer listeners, sender restart, queued delivery and idempotent retry passed.", flush=True)
    cli(1, "revoke", ids[3], "--approve")
    remaining = {ids[1], ids[2]}
    wait("revocation", lambda: online(1) == online(2) == remaining and not online(3))
    final = direct(2)
    call(1, "send", **final)
    delivery(1, 2, final)
    require(not matches(3, final), "Post-revocation delivery")
    print("Revoked participant offline. Remaining peers still exchanging messages.", flush=True)
PY
