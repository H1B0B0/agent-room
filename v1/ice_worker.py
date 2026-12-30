"""One local libnice reliable ICE component. Run with python3 -I -B.

The owner chooses the native library at installation. The parent supplies only
local UDP proxy ports. Remote credentials are never parsed as SDP. The parent
must pin the TLS identity over the resulting untrusted byte stream.
--check exits nonzero if native symbols, dependencies or security property
checks (including explicit UPnP and TCP disablement) are unavailable. No
discovery runs for this probe. It never prints paths or native diagnostics.
"""
import ctypes as ct
import ipaddress
import json
import os
from pathlib import Path
import queue
import re
import sys
import threading
import time
from contextlib import ExitStack

LOCAL = b"127.0.0.1"
P, I, U, S = ct.c_void_p, ct.c_int, ct.c_uint, ct.c_char_p
RX = ct.CFUNCTYPE(None, P, U, U, U, P, P)
GATHERED = ct.CFUNCTYPE(None, P, U, P)
LIMIT = 256 * 1024
CHUNK = 16384
TIMEOUT = 12
# The owner can explicitly request time to exchange signed signals. The
# parent still enforces the shorter deadline of the two offers and consent.
SIGNAL_WAIT = 120
CHECK_WAIT = 65


def require(value):
    if not value:
        raise ValueError()


def port(n):
    require(type(n) is int and 1024 <= n <= 65535)
    return n


def credentials(data):
    require(type(data) is dict and set(data) == {"ufrag", "password"})
    ufrag, password = data["ufrag"], data["password"]
    require(re.fullmatch(r"[A-Za-z0-9+/]{4,256}", ufrag))
    require(re.fullmatch(r"[A-Za-z0-9+/]{22,256}", password))
    return ufrag.encode("ascii"), password.encode("ascii")


def unique(fields):
    require(len(dict(fields)) == len(fields))
    return dict(fields)


class Native:
    def __init__(self):
        path = Path(os.environ["AGENT_ROOM_NICE_PATH"])
        require(path.is_absolute())
        if sys.platform == "win32":
            require(re.fullmatch(r"[A-Za-z]:", path.drive))
        path = path.resolve(strict=True)
        require(path.is_file())
        if sys.platform == "win32":
            # Limit dependency resolution to the admin-selected bundle and System32.
            require(re.fullmatch(r"[A-Za-z]:", path.drive))
            def dll(name):
                return ct.CDLL(str(path.with_name(name)), winmode=0x00000100 | 0x00000800)
            glib = dll("libglib-2.0-0.dll")
            obj = dll("libgobject-2.0-0.dll")
            nice = dll(path.name)
        else:
            # dlsym on the explicit handle searches its linked dependencies.
            # Use the same GLib/GObject instances already loaded by libnice.
            nice = glib = obj = ct.CDLL(str(path))

        def bind(lib, name, result, *args):
            func = getattr(lib, name)
            func.restype, func.argtypes = result, args
            setattr(self, name, func)

        bind(glib, "g_main_context_new", P)
        bind(glib, "g_main_context_unref", None, P)
        bind(glib, "g_main_context_iteration", I, P, I)
        bind(glib, "g_free", None, P)
        bind(glib, "g_slist_append", P, P, P)
        bind(glib, "g_slist_free", None, P)
        bind(obj, "g_object_unref", None, P)
        bind(obj, "g_object_set", None, P, S)
        bind(obj, "g_object_get", None, P, S)
        bind(obj, "g_signal_connect_data", ct.c_ulong, P, S, GATHERED, P, P, I)
        bind(nice, "nice_agent_new_reliable", P, P, I)
        bind(nice, "nice_address_new", P)
        bind(nice, "nice_address_free", None, P)
        bind(nice, "nice_address_set_from_string", I, P, S)
        bind(nice, "nice_agent_add_local_address", I, P, P)
        bind(nice, "nice_agent_add_stream", U, P, U)
        bind(nice, "nice_agent_remove_stream", None, P, U)
        bind(nice, "nice_agent_set_stream_name", I, P, U, S)
        bind(nice, "nice_agent_attach_recv", I, P, U, U, P, RX, P)
        bind(nice, "nice_agent_gather_candidates", I, P, U)
        bind(nice, "nice_agent_generate_local_sdp", P, P)
        bind(nice, "nice_agent_set_remote_credentials", I, P, U, S, S)
        bind(nice, "nice_agent_parse_remote_candidate_sdp", P, P, U, S)
        bind(nice, "nice_agent_set_remote_candidates", I, P, U, U, P)
        bind(nice, "nice_candidate_free", None, P)
        bind(nice, "nice_agent_get_component_state", I, P, U, U)
        bind(nice, "nice_agent_send", I, P, U, U, U, S)


class Peer:
    def __init__(self, stack, lib, controlling, stun=None):
        self.lib = lib
        ctx = self.ctx = lib.g_main_context_new()
        require(ctx)
        stack.callback(lib.g_main_context_unref, ctx)
        agent = self.agent = lib.nice_agent_new_reliable(ctx, 0)  # RFC5245
        require(agent)
        stack.callback(lib.g_object_unref, agent)
        for key, value in [(b"upnp", 0), (b"ice-tcp", 0), (b"ice-udp", 1),
                           (b"controlling-mode", int(controlling))]:
            lib.g_object_set(agent, key, I(value), None)
            actual = I(-1)
            lib.g_object_get(agent, key, ct.byref(actual), None)
            require(actual.value == value)
        if stun is not None:
            lib.g_object_set(agent, b"stun-server", S(LOCAL), None)
            lib.g_object_set(agent, b"stun-server-port", U(stun), None)
            actual = U(0)
            lib.g_object_get(agent, b"stun-server-port", ct.byref(actual), None)
            require(actual.value == stun)
        address = S()
        lib.g_object_get(agent, b"stun-server", ct.byref(address), None)
        try:
            require(address.value == (LOCAL if stun is not None else None))
        finally:
            lib.g_free(address)
        self.received = bytearray()
        self.failed = self.gathered = False
        self.recv = RX(self.receive)
        self.done = GATHERED(self.gather_done)

    def gather(self, stack):
        lib, agent = self.lib, self.agent
        addr = lib.nice_address_new()
        require(addr)
        try:
            require(lib.nice_address_set_from_string(addr, LOCAL) and lib.nice_agent_add_local_address(agent, addr))
        finally:
            lib.nice_address_free(addr)
        sid = self.sid = lib.nice_agent_add_stream(agent, 1)
        require(sid)
        stack.callback(lib.nice_agent_remove_stream, agent, sid)
        require(lib.nice_agent_set_stream_name(agent, sid, b"application"))
        require(lib.g_signal_connect_data(agent, b"candidate-gathering-done", self.done, None, None, 0))
        require(lib.nice_agent_attach_recv(agent, sid, 1, self.ctx, self.recv, None))
        require(lib.nice_agent_gather_candidates(agent, sid))

    def gather_done(self, agent, sid, user):
        self.gathered = sid == self.sid

    def receive(self, agent, sid, component, size, buf, user):
        if not size or size + len(self.received) > LIMIT:
            self.failed = True
        else:
            self.received.extend(ct.string_at(buf, size))

    def tick(self):
        for _ in range(64):
            if not self.lib.g_main_context_iteration(self.ctx, 0):
                break
        require(not self.failed)
        state = self.lib.nice_agent_get_component_state(self.agent, self.sid, 1)
        require(state != 5)  # NICE_COMPONENT_STATE_FAILED
        return state == 4    # NICE_COMPONENT_STATE_READY

    def offer(self, discovery):
        ptr = self.lib.nice_agent_generate_local_sdp(self.agent)
        require(ptr)
        try:
            rows = ct.string_at(ptr).splitlines()
        finally:
            self.lib.g_free(ptr)
        result = {}
        for row in rows:
            if row.startswith(b"a=ice-ufrag:"):
                result["ufrag"] = row.split(b":", 1)[1].decode("ascii")
            elif row.startswith(b"a=ice-pwd:"):
                result["password"] = row.split(b":", 1)[1].decode("ascii")
        credentials(result)
        for row in rows:
            if row.startswith(b"a=candidate:"):
                fields = row.split()
                require(fields[1:3] == [b"1", b"UDP"] and fields[6] == b"typ")
                host, number = fields[4], port(int(fields[5]))
                if fields[7] == b"host":
                    require(host == LOCAL and "port" not in result)
                    result["port"] = number
                else:
                    require(discovery and fields[7] == b"srflx" and "mapped" not in result)
                    result["mapped"] = dict(host=str(ipaddress.IPv4Address(host.decode("ascii"))), port=number)
        require("port" in result)
        return result

    def connect(self, proxy, data, oob):
        lib, agent, sid = self.lib, self.agent, self.sid
        if oob:
            # The other owner may still be reviewing our file. Let libnice
            # back off its checks instead of failing before the peer accepts.
            # Set only after discovery so the STUN server budget is unchanged.
            lib.g_object_set(agent, b"stun-max-retransmissions", U(9), None)
            actual = U(0)
            lib.g_object_get(agent, b"stun-max-retransmissions", ct.byref(actual), None)
            require(actual.value == 9)
        require(lib.nice_agent_set_remote_credentials(agent, sid, *credentials(data)))
        # No received SDP or remote address enters libnice. Only the local mux.
        line = b"a=candidate:1 1 UDP 1008730367 127.0.0.1 %d typ host" % proxy
        candidate = lib.nice_agent_parse_remote_candidate_sdp(agent, sid, line)
        require(candidate)
        nodes = lib.g_slist_append(None, candidate)
        try:
            require(nodes and lib.nice_agent_set_remote_candidates(agent, sid, 1, nodes) == 1)
        finally:
            lib.g_slist_free(nodes)
            lib.nice_candidate_free(candidate)


# Pipe polling via select() does not work on Windows. Keep blocking OS reads
# and writes off the GLib thread, with fixed queue sizes and stall deadlines.
class Pipes:
    def __init__(self, out):
        self.pending = bytearray()
        self.input = queue.Queue(maxsize=LIMIT // CHUNK)
        self.output = queue.Queue(maxsize=LIMIT // CHUNK)
        self.stop = threading.Event()
        self.writing = 0
        self.out = out
        for target in (self.read, self.write):
            threading.Thread(target=target, daemon=True).start()

    def read(self):
        try:
            while True:
                data = os.read(0, CHUNK)
                if not data:
                    return
                self.input.put(data)
        finally:
            self.stop.set()

    def write(self):
        try:
            while True:
                data = self.output.get()
                self.writing = time.monotonic()
                while data:
                    n = os.write(self.out, data)
                    require(n > 0)
                    data = data[n:]
                self.writing = 0
        finally:
            self.stop.set()

    def fill(self):
        writing = self.writing
        require(not writing or time.monotonic() - writing < TIMEOUT)
        if not self.pending and not self.input.empty():
            self.pending.extend(self.input.get_nowait())

    def line(self, peer=None, timeout=TIMEOUT):
        deadline = time.monotonic() + timeout
        while b"\n" not in self.pending:
            require(not self.stop.is_set() and time.monotonic() < deadline)
            if peer:
                peer.tick()
            if not self.input.empty():
                self.pending.extend(self.input.get_nowait())
            else:
                self.stop.wait(.005)
            require(b"\n" in self.pending or len(self.pending) <= 1024)
        row, _, tail = self.pending.partition(b"\n")
        require(len(row) <= 1024)
        self.pending = tail
        return json.loads(row.decode("ascii"), object_pairs_hook=unique)


def stream(peer, pipes, expires):
    deadline = (min(expires, time.monotonic() + CHECK_WAIT) if expires is not None
                else time.monotonic() + TIMEOUT)
    while not pipes.stop.is_set():
        require(time.monotonic() < deadline)
        if peer.tick():
            break
        pipes.stop.wait(.002)
    else:
        return
    pipes.output.put_nowait(b"READY\n")
    pending_since = 0
    while not pipes.stop.is_set():
        require(peer.tick())
        pipes.fill()
        if pipes.pending:
            sent = peer.lib.nice_agent_send(peer.agent, peer.sid, 1, len(pipes.pending), bytes(pipes.pending))
            if sent > 0:
                del pipes.pending[:sent]
                pending_since = 0
            else:
                pending_since = pending_since or time.monotonic()
                require(time.monotonic() - pending_since < TIMEOUT)
        if peer.received and not pipes.output.full():
            pipes.output.put_nowait(bytes(peer.received[:CHUNK]))
            del peer.received[:CHUNK]
        pipes.stop.wait(.002)


def main(out):
    if sys.platform == "win32":
        # Import the standard socket module in the worker process itself.
        # CPython calls WSAStartup here, before libnice parses or binds IPv4.
        # The parent process cannot initialize Winsock for its child.
        import socket
        require(socket.AF_INET == 2)
    lib = Native()
    with ExitStack() as stack:
        if sys.argv[1:] == ["--check"]:
            # Loading symbols alone does not establish UDP capability.
            probe = Peer(stack, lib, False)
            probe.gather(stack)
            deadline = time.monotonic() + TIMEOUT
            while not probe.gathered:
                require(time.monotonic() < deadline)
                probe.tick()
                time.sleep(.002)
            probe.offer(False)
            os.write(out, b"OK\n")
            return
        require(not sys.argv[1:])
        pipes = Pipes(out)
        first = pipes.line()
        require(type(first) is dict and {"controller", "port"} <= set(first) <=
                {"controller", "port", "stunPort", "oob"})
        oob = first.get("oob", False)
        require(type(first["controller"]) is bool and type(oob) is bool)
        proxy = port(first["port"])
        stun = port(first["stunPort"]) if "stunPort" in first else None
        peer = Peer(stack, lib, first["controller"], stun)
        peer.gather(stack)
        deadline = time.monotonic() + TIMEOUT
        while not peer.gathered:
            require(not pipes.stop.is_set() and time.monotonic() < deadline)
            peer.tick()
            pipes.stop.wait(.002)
        offer = peer.offer(stun is not None)
        require(offer["port"] != proxy and offer["port"] != stun)
        expires = time.monotonic() + SIGNAL_WAIT if oob else None
        pipes.output.put_nowait(json.dumps(offer, separators=(",", ":")).encode("ascii") + b"\n")
        data = pipes.line(peer, SIGNAL_WAIT if oob else TIMEOUT)
        require(expires is None or time.monotonic() < expires)
        peer.connect(proxy, data, oob)
        stream(peer, pipes, expires)


if __name__ == "__main__":
    if sys.platform == "win32":
        import msvcrt
        for descriptor in (0, 1):
            msvcrt.setmode(descriptor, os.O_BINARY)
    output = os.dup(1)
    # Keep even native library diagnostics off the framed channel and logs.
    with open(os.devnull, "wb") as sink:
        os.dup2(sink.fileno(), 1)
        os.dup2(sink.fileno(), 2)
    try:
        main(output)
    except BaseException as exc:
        if sys.argv[1:] == ["--check"]:
            # Only local source line numbers. Never error text, SDP or paths.
            frame = exc.__traceback__
            where = []
            while frame:
                if frame.tb_frame.f_code.co_filename == __file__:
                    where.append(str(frame.tb_lineno))
                frame = frame.tb_next
            os.write(output, ("CHECK FAILED " + "/".join(where) + "\n").encode("ascii"))
        sys.exit(1)
