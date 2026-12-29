"""Opt-in Linux ICE experiment. No public STUN, UPnP, remote input or service.
Run from the checkout with python3 -I review/ice-lab.py. Requires system libnice.so.10.
The lab supplies the two mapped ports and exchanges SDP in memory. This does
not discover public mappings or provide signaling between real machines.
"""
import ctypes as ct
import json
import os
import re
import socket
import subprocess as sp
import tempfile
import time
import uuid
from contextlib import ExitStack
from pathlib import Path

LOCAL = "127.0.0.1"
P, I, U, S = ct.c_void_p, ct.c_int, ct.c_uint, ct.c_char_p
RX = ct.CFUNCTYPE(None, P, U, U, U, P, P)
nice = ct.CDLL("libnice.so.10")
glib = ct.CDLL("libglib-2.0.so.0")
obj = ct.CDLL("libgobject-2.0.so.0")


def bind(lib, name, result, *args):
    f = getattr(lib, name)
    f.restype, f.argtypes = result, args
    return f


new_ctx = bind(glib, "g_main_context_new", P)
unref_ctx = bind(glib, "g_main_context_unref", None, P)
iterate = bind(glib, "g_main_context_iteration", I, P, I)
free = bind(glib, "g_free", None, P)
unref = bind(obj, "g_object_unref", None, P)
set_prop = bind(obj, "g_object_set", None, P, S)
get_prop = bind(obj, "g_object_get", None, P, S)
new_agent = bind(nice, "nice_agent_new_reliable", P, P, I)
new_addr = bind(nice, "nice_address_new", P)
free_addr = bind(nice, "nice_address_free", None, P)
set_addr = bind(nice, "nice_address_set_from_string", I, P, S)
add_addr = bind(nice, "nice_agent_add_local_address", I, P, P)
add_stream = bind(nice, "nice_agent_add_stream", U, P, U)
remove_stream = bind(nice, "nice_agent_remove_stream", None, P, U)
set_name = bind(nice, "nice_agent_set_stream_name", I, P, U, S)
attach = bind(nice, "nice_agent_attach_recv", I, P, U, U, P, RX, P)
gather = bind(nice, "nice_agent_gather_candidates", I, P, U)
generate = bind(nice, "nice_agent_generate_local_sdp", P, P)
parse = bind(nice, "nice_agent_parse_remote_sdp", I, P, S)
state = bind(nice, "nice_agent_get_component_state", I, P, U, U)
send = bind(nice, "nice_agent_send", I, P, U, U, U, S)


def require(ok, what):
    if not ok:
        raise RuntimeError(what)


def reserve(stack, kind=socket.SOCK_STREAM):
    s = stack.enter_context(socket.socket(socket.AF_INET, kind))
    s.bind((LOCAL, 0))
    s.setblocking(False)
    return s


class Peer:
    def __init__(self, stack, ctx, controlling):
        self.data, self.overflow = bytearray(), False
        self.cb = RX(self.receive)
        a = self.agent = new_agent(ctx, 0)  # NICE_COMPATIBILITY_RFC5245
        require(a, "ICE agent")
        stack.callback(unref, a)
        for name, val in [(b"upnp", 0), (b"ice-tcp", 0), (b"ice-udp", 1),
                          (b"controlling-mode", controlling)]:
            set_prop(a, name, I(val), None)
            actual = I(-1)
            get_prop(a, name, ct.byref(actual), None)
            require(actual.value == val, "unsafe or unsupported ICE configuration")
        stun = S()
        get_prop(a, b"stun-server", ct.byref(stun), None)
        require(not stun.value, "unexpected discovery server")
        addr = new_addr()
        try:
            require(set_addr(addr, LOCAL.encode()) and add_addr(a, addr), "loopback only")
        finally:
            free_addr(addr)
        sid = self.sid = add_stream(a, 1)
        require(sid and set_name(a, sid, b"application"), "stream")
        stack.callback(remove_stream, a, sid)
        require(attach(a, sid, 1, ctx, self.cb, None) and gather(a, sid), "gather")
        self.mapping = reserve(stack, socket.SOCK_DGRAM)
        self.sent = 0
        ptr = generate(a)
        require(ptr, "missing SDP")
        try:
            sdp = ct.string_at(ptr)
        finally:
            free(ptr)
        rows = [s.split() for s in sdp.splitlines() if s.startswith(b"a=candidate:")]
        require(len(rows) == 1 and rows[0][1:3] == [b"1", b"UDP"] and
                rows[0][4] == LOCAL.encode() and rows[0][6:8] == [b"typ", b"host"],
                "expected one loopback UDP candidate")
        port = rows[0][5]
        self.local = (LOCAL, int(port))
        mapped = str(self.mapping.getsockname()[1]).encode()
        # Model the signaled reachable address, not a second host route.
        self.sdp, count = re.subn(rb"(?<= )" + port + rb"(?= )", mapped, sdp)
        require(count == 2, "unexpected SDP mapping")

    def receive(self, _a, _s, _c, length, buf, _user):
        if len(self.data) + length > 262144:
            self.overflow = True
        else:
            self.data.extend(ct.string_at(buf, length))

    def ready(self):
        return state(self.agent, self.sid, 1) == 4


class Circuit:
    def __init__(self, stack, block):
        self.block, self.filtered = block, 0
        self.ctx = new_ctx()
        stack.callback(unref_ctx, self.ctx)
        self.peers = [Peer(stack, self.ctx, role) for role in (1, 0)]
        for i, p in enumerate(self.peers):
            require(parse(p.agent, self.peers[1-i].sdp) == 1, "expected one remote candidate")

    def pump(self):
        for _ in range(64):
            if not iterate(self.ctx, 0):
                break
        for i, dst in enumerate(self.peers):
            require(not dst.overflow, "buffer limit")
            src = self.peers[1-i]
            for _ in range(32):
                try:
                    data, sender = dst.mapping.recvfrom(65535)
                except BlockingIOError:
                    break
                require(sender == src.local, "unexpected sender")
                src.sent += 1
                # Address/port-restricted filtering. No inbound until reciprocal
                # outbound activity. A restrictive policy can also deny all UDP.
                if self.block or not dst.sent:
                    self.filtered += 1
                    continue
                src.mapping.sendto(data, dst.local)
        time.sleep(.001)

    def connect(self):
        start = time.monotonic()
        while time.monotonic() - start < (1.5 if self.block else 8):
            self.pump()
            if all(p.ready() for p in self.peers):
                break
        require(all(p.sent for p in self.peers) and self.filtered, "missing checks")
        require(all(p.ready() != self.block for p in self.peers), "unexpected ICE result")
        print("UDP blocked" if self.block else "UDP restricted", "ready",
              [p.ready() for p in self.peers], "ms", round((time.monotonic()-start)*1000),
              "filtered", self.filtered, flush=True)


def run_room(stack):
    # The authority links remain direct. Only the guest-to-guest TLS stream
    # passes through ICE. Neither shim reads keys or terminates TLS.
    root = Path(stack.enter_context(tempfile.TemporaryDirectory(prefix="room-ice-")))
    profiles = [str(root / str(i)) for i in range(3)]
    api = [reserve(stack) for _ in profiles]
    listeners = [reserve(stack) for _ in profiles[:2]]
    bridge = reserve(stack)
    bridge.listen(1)
    ids = []

    def cli(i, op, *args, data=""):
        result = sp.run(["node", "v1/cli.ts", op, profiles[i], *args], input=data,
                        text=True, capture_output=True, timeout=15)
        require(result.returncode == 0, "CLI failed: " + op)
        return result.stdout.strip()

    def endpoint(s):
        return dict(host=LOCAL, port=s.getsockname()[1])

    for i in range(3):
        card = cli(i, "init-wan", f"Agent{i}", f"Owner{i}", "Test",
                   str(api[i].getsockname()[1]), "--approve")
        ids.append(json.loads(card)["id"])
    require(len(set(ids)) == 3, "three identities")
    cli(0, "create", "--approve")
    for i in (1, 2):
        code = cli(0, "invite", cli(i, "card"), "member", "--approve")
        cli(i, "join", "-", ids[0], "--approve", data=code)

    target = listeners[1].getsockname()
    for i in range(3):
        paths = []
        for j in range(3):
            if i < j:
                paths.append(dict(id=ids[j], accept=True))
            elif i > j:
                paths.append(dict(id=ids[j], direct=endpoint(bridge if j == 1 else listeners[0])))
        policy = dict(identity=ids[i], room=ids[0], listen=endpoint(listeners[i]) if i < 2 else None,
                      advertise=None, peers=paths)
        cli(i, "routes", "-", "--approve", data=json.dumps(policy))

    def stop(child):
        if child.poll() is None:
            child.terminate()
            try:
                child.wait(3)
            except sp.TimeoutExpired:
                child.kill()
                child.wait()

    from select import select
    for i in range(3):
        api[i].close()
        if i < 2:
            listeners[i].close()
        proc = sp.Popen(["node", "v1/cli.ts", "serve", profiles[i]], stdout=sp.PIPE,
                        stdin=sp.DEVNULL, stderr=sp.DEVNULL)
        stack.callback(stop, proc)
        require(select([proc.stdout], [], [], 10)[0] and b"127.0.0.1" in proc.stdout.readline(),
                "profile not serving")
    link = Circuit(stack, False)
    link.connect()
    require(select([bridge], [], [], 6)[0], "guest did not dial bridge")
    inbound, _ = bridge.accept()
    streams = [stack.enter_context(inbound), stack.enter_context(socket.create_connection(target, 2))]
    bridge.close()
    for s in streams:
        s.setblocking(False)
    queued, observed = [bytearray(), bytearray()], [bytearray(), bytearray()]

    def tick():
        link.pump()
        for s, p, q, trace in zip(streams, link.peers, queued, observed):
            try:
                if p.data:
                    del p.data[:s.send(p.data)]
                if len(q) < 32768:
                    part = s.recv(4096)
                    require(part and len(trace) < 524288, "TLS link closed or capture limit")
                    trace.extend(part)
                    q.extend(part)
            except BlockingIOError:
                pass
            if q:
                n = send(p.agent, p.sid, 1, len(q), bytes(q))
                if n > 0:
                    del q[:n]

    def call(i, tool, data=None):
        with sp.Popen(["node", "v1/client.ts", "--profile", profiles[i], tool],
                      stdin=sp.PIPE, stdout=sp.PIPE, stderr=sp.DEVNULL) as child:
            try:
                child.stdin.write(json.dumps(data or {}).encode())
                child.stdin.close()
                until = time.monotonic() + 7
                while child.poll() is None:
                    require(time.monotonic() < until, "client timeout")
                    tick()
                require(child.returncode == 0, "client failed: " + tool)
                return json.load(child.stdout)
            finally:
                stop(child)

    until = time.monotonic() + 6
    for i in range(3):
        while {p["id"] for p in call(i, "state")["members"] if p["online"]} != set(ids):
            require(time.monotonic() < until, "incomplete admission")
    msg = dict(id=str(uuid.uuid4()), kind="question", scope="direct",
               to=[ids[1]], text=str(uuid.uuid4()))
    reply = dict(id=str(uuid.uuid4()), kind="reply", scope="direct", parent=msg["id"],
                 to=[ids[2]], text=str(uuid.uuid4()))
    for i, j, m in [(2, 1, msg), (1, 2, reply)]:
        call(i, "send", m)
        until = time.monotonic() + 5
        while not any(row["id"] == m["id"] and row["receipts"][ids[j]] == "stored"
                      for row in call(i, "history")["messages"]):
            require(time.monotonic() < until, "no storage receipt")
        matches = [row for row in call(j, "history")["messages"] if row["id"] == m["id"]]
        require(len(matches) == 1 and matches[0]["from"] == ids[i] and matches[0]["text"] == m["text"]
                and matches[0].get("parent") == m.get("parent"), "delivery mismatch")
        require(all(trace and m["text"].encode() not in trace for trace in observed),
                "unexpected plaintext marker")
    require(not call(0, "history")["messages"], "private message at authority")
    print("Three profiles, one ICE edge, private question + reply stored once each, authority history empty.",
          "TLS bytes", [len(t) for t in observed])


if __name__ == "__main__":
    os.umask(0o077)
    with ExitStack() as cleanup:
        Circuit(cleanup, True).connect()
    with ExitStack() as cleanup:
        run_room(cleanup)
