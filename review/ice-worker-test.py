"""Local libnice integration. Set AGENT_ROOM_NICE_PATH, then run with python3 -I -B."""
import json
import os
from pathlib import Path
import select
import socket
import subprocess
import sys
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack

LOOP = "127.0.0.1"
COMMAND = [sys.executable, "-I", "-B", str(Path(__file__).resolve().parents[1] / "v1/ice_worker.py")]


def start(stack):
    proc = stack.enter_context(subprocess.Popen(COMMAND, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                               stderr=subprocess.PIPE))

    def stop():
        if proc.poll() is None:
            proc.kill()
        proc.wait(timeout=3)

    stack.callback(stop)
    return proc


def send(proc, data):
    proc.stdin.write(data if isinstance(data, bytes) else json.dumps(data).encode("ascii") + b"\n")
    proc.stdin.flush()


def line(pool, proc):
    data = pool.submit(proc.stdout.readline, 1025).result(timeout=15)
    if not data.endswith(b"\n") or len(data) > 1024:
        raise AssertionError(f"Missing or oversized worker response (exit {proc.poll()})")
    return data


def endpoint(stack):
    s = stack.enter_context(socket.socket(socket.AF_INET, socket.SOCK_DGRAM))
    s.bind((LOOP, 0))
    return s


class WorkerTest(unittest.TestCase):
    def test_check(self):
        for setting, valid in [(os.environ["AGENT_ROOM_NICE_PATH"], True), ("libnice.so.10", False)]:
            result = subprocess.run([*COMMAND, "--check"], capture_output=True, timeout=8,
                                    env={**os.environ, "AGENT_ROOM_NICE_PATH": setting})
            if valid and result.returncode and result.stdout.startswith(b"CHECK FAILED "):
                self.fail(result.stdout.decode("ascii").strip())
            self.assertEqual(result.returncode == 0, valid)
            if valid:
                self.assertEqual(result.stdout, b"OK\n")
            else:
                self.assertRegex(result.stdout, rb"^CHECK FAILED [0-9/]+\n$")
            self.assertFalse(result.stderr)

    def test_bad_input(self):
        for bad in [
            dict(controller=True, port=True),
            dict(controller=0, port=45000),
            dict(controller=True, port=45000, oob=1),
            dict(controller=True, port=45000, oob="true"),
            dict(controller=True, port=1023),
            dict(controller=True, port=40001, stunPort=65536),
            dict(controller=True, port=40001, host=LOOP),
            b'{"controller":true,"port":40001,"port":40002}\n',
            b"X" * 1025,
        ]:
            with ExitStack() as stack:
                proc = start(stack)
                send(proc, bad)
                self.assertEqual(proc.wait(timeout=5), 1)
                self.assertFalse(proc.stdout.read() or proc.stderr.read())

    def test_no_sdp_injection(self):
        with ThreadPoolExecutor(1) as pool, ExitStack() as stack:
            mux = endpoint(stack)
            proc = start(stack)
            send(proc, dict(controller=False, port=mux.getsockname()[1]))
            offer = json.loads(line(pool, proc))
            self.assertEqual(set(offer), {"ufrag", "password", "port"})
            send(proc, dict(ufrag="abcd", password="A" * 22 + "\r\na=candidate:2 1 UDP 1 127.0.0.1 40000 typ host"))
            self.assertEqual(proc.wait(timeout=5), 1)
            self.assertFalse(proc.stdout.read() or proc.stderr.read())
            self.assertFalse(select.select([mux], [], [], .05)[0])

    def test_unreachable_peer(self):
        # The designated local mux receives the ICE checks but never replies.
        with ThreadPoolExecutor(1) as pool, ExitStack() as stack:
            mux = endpoint(stack)
            proc = start(stack)
            send(proc, dict(controller=True, port=mux.getsockname()[1]))
            offer = json.loads(line(pool, proc))
            send(proc, dict(ufrag="abcd", password="A" * 22))
            mux.settimeout(4)
            _, source = mux.recvfrom(65535)
            self.assertEqual(source, (LOOP, offer["port"]))
            self.assertEqual(proc.wait(timeout=15), 1)
            self.assertFalse(proc.stdout.read() or proc.stderr.read())

    def test_bidirectional(self):
        self.bidirectional(False)

    def test_oob_late_peer(self):
        self.bidirectional(True)

    def bidirectional(self, oob):
        # One local UDP proxy per process. No forwarding outside the two bound ports.
        with ThreadPoolExecutor(6) as pool, ExitStack() as stack:
            mux = [endpoint(stack), endpoint(stack)]
            agents = [start(stack), start(stack)]
            offers = []
            for i, proc in enumerate(agents):
                first = dict(controller=i == 0, port=mux[i].getsockname()[1])
                if oob:
                    first["oob"] = True
                send(proc, first)
                offers.append(json.loads(line(pool, proc)))
                self.assertEqual(set(offers[i]), {"ufrag", "password", "port"})
            self.assertNotEqual(offers[0]["port"], offers[1]["port"])
            self.assertTrue(offers[0]["password"] != offers[1]["password"])
            addresses = [(LOOP, offer["port"]) for offer in offers]
            stop = threading.Event()
            drop_one = threading.Event()
            both_selected = threading.Event()
            first_check = threading.Event()
            stats = dict(datagrams=0, largest=0, dropped=0)

            def bridge():
                while not stop.is_set():
                    for s in select.select(mux, [], [], .03)[0]:
                        frame, source = s.recvfrom(65535)
                        i = mux.index(s)
                        self.assertEqual(source, addresses[i])
                        if not both_selected.is_set():
                            first_check.set()
                            continue
                        stats["datagrams"] += 1
                        stats["largest"] = max(stats["largest"], len(frame))
                        if drop_one.is_set() and len(frame) > 800:
                            drop_one.clear()
                            stats["dropped"] += 1
                            continue
                        mux[1-i].sendto(frame, addresses[1-i])

            pump = pool.submit(bridge)
            stack.callback(pump.result, timeout=3)
            stack.callback(stop.set)
            for i, proc in enumerate(agents):
                if i == 1 and oob:
                    # No path at peer B yet. Drop all early checks while B
                    # reviews A's offer. This exercises actual native timers.
                    self.assertTrue(first_check.wait(4))
                    self.assertFalse(stop.wait(30))
                    self.assertTrue(all(p.poll() is None for p in agents))
                if i == 1 or not oob:
                    both_selected.set()
                remote = offers[1-i]
                send(proc, dict(ufrag=remote["ufrag"], password=remote["password"]))
            for proc in agents:
                self.assertTrue(line(pool, proc) == b"READY\n")
            drop_one.set()
            payloads = [bytes(range(256)) * 2048, os.urandom(400123)]
            incoming = [pool.submit(proc.stdout.read, len(payloads[1-i])) for i, proc in enumerate(agents)]
            writes = [pool.submit(send, proc, payloads[i]) for i, proc in enumerate(agents)]
            for task in writes:
                task.result(timeout=20)
            for i, task in enumerate(incoming):
                self.assertTrue(task.result(timeout=20) == payloads[1-i], "Stream corruption")
            self.assertEqual(stats["dropped"], 1)
            print("Loopback payload bytes", list(map(len, payloads)), stats, flush=True)
            stop.set()
            pump.result(timeout=3)
            for proc in agents:
                proc.stdin.close()
                self.assertEqual(proc.wait(timeout=4), 0)
                self.assertFalse(proc.stderr.read())


if __name__ == "__main__":
    unittest.main()
