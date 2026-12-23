"""Optional browser QA. Requires Python Playwright and local Chromium."""
import os
import json
import subprocess
import tempfile
from pathlib import Path
from urllib.request import Request, urlopen
from uuid import uuid4

from playwright.sync_api import sync_playwright, expect

root = Path(__file__).resolve().parents[1]
screens = os.environ.get("ROOM_SCREENSHOTS")


def capture(page, name):
    if screens:
        page.screenshot(path=str(Path(screens) / (name + ".png")))


def check_size(page):
    assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")


def offline(page):
    page.goto((root / "agent-room-demo-v0.3.html").as_uri())
    expect(page.locator("#index")).to_have_text("Étape 12 / 12")
    expect(page.locator("#detail")).to_contain_text("matériel non validé")
    check_size(page)
    capture(page, "room-wide")
    page.locator("#views button").filter(has_text="Décisions").click()
    expect(page.locator("#title")).to_have_text("Décisions")
    page.locator("#reset").click()
    page.locator("#tickets button").filter(has_text="KIT-18").click()
    expect(page.locator("#detail")).to_contain_text("Transféré")
    page.get_by_text("Voir la fiche Git").click()
    page.locator("#prev").click()
    expect(page.locator("#index")).to_have_text("Étape 11 / 12")
    page.locator("#next").click()
    page.locator("#play").click()
    expect(page.locator("#index")).to_have_text("Étape 1 / 12")
    page.locator("#play").click()
    page.locator("#seek").focus()
    page.keyboard.press("End")
    page.locator("#feed button").filter(has_text="Voir le fil").first.click()
    expect(page.locator("#title")).to_contain_text("Fil #")
    page.locator("#reset").click()
    page.set_viewport_size({"width": 390, "height": 844})
    check_size(page)
    capture(page, "room-mobile")
    page.locator("#prev").click()
    page.locator("#next").click()
    expect(page.locator("#chapter")).to_have_text("Distinguer code et matériel")
    print("Offline HTML • timeline, decisions, ticket, thread, Git, playback, 1440 and 390 px OK")


def live(page, folder):
    env = dict(PATH=os.environ["PATH"], HOME=str(folder), HOST="127.0.0.1",
               PORT="0", ROOM_DIR=str(folder), AGENT_ROOM_HOME=str(folder))
    server = subprocess.Popen(["node", "server.mjs"], env=env, cwd=root, stdout=subprocess.PIPE)
    try:
        port = int(server.stdout.readline().split()[-1])
        url = f"http://127.0.0.1:{port}"

        def run(*args):
            subprocess.run(["node", *args], env=env, cwd=root, check=True,
                           stdout=subprocess.PIPE, stderr=subprocess.PIPE)

        for name, kind in [("Human", "human"), ("Bot", "mcp")]:
            run("admin.mjs", "invite", "qa/private", name, "human" if kind == "human" else "agent")
            run("join.mjs", kind, url, str(next(folder.glob(name + "-*.private"))), name)
        agent = json.loads((folder / "Bot.json").read_text())

        def api(path, args=None):
            data = json.dumps(dict(args, nonce=str(uuid4()))).encode() if args else None
            req = Request(url + path, data=data, headers={
                "Authorization": "Bearer " + agent["token"], "Content-Type": "application/json"})
            with urlopen(req, timeout=5) as response:
                return json.load(response)

        marker = "<b>AR-browser</b>"
        post = api("/act", dict(op="message", kind="question", text=marker, to="Human"))
        page.set_viewport_size({"width": 1280, "height": 860})
        page.goto(url)
        page.locator("#file").set_input_files(str(folder / "Human.json"))
        expect(page.locator("#feed")).to_contain_text(marker)
        expect(page.locator("#feed .item p b")).to_have_count(0)
        expect(page.locator("#feed")).to_contain_text("Reçu")
        page.get_by_text("Marquer lu").click()
        expect(page.locator("#feed")).to_contain_text("✓✓ Lu")
        page.get_by_text("Répondre").click()
        page.locator("#text").fill("AR-browser OK")
        page.locator("#post").click()
        expect(page.locator("#feed")).to_contain_text("AR-browser OK")
        assert api("/inbox")["events"][0]["parent"] == post["id"]
        page.get_by_text("Suspendre le salon").click()
        expect(page.locator("#sync")).to_have_text("En pause")
        page.get_by_text("Reprendre").click()
        expect(page.locator("#sync")).to_contain_text("Connecté")
        check_size(page)
        capture(page, "room-live")
        page.reload()
        expect(page.locator("#login")).to_be_visible()
        assert page.evaluate("localStorage.length + sessionStorage.length") == 0
        print("Live • human import, escaped peer text, receipts, correlated reply, pause/resume, logout OK")
    finally:
        server.terminate()
        server.wait(timeout=10)


with tempfile.TemporaryDirectory(prefix="room-ui-") as tmp, sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.environ.get("CHROMIUM_BIN"), headless=True,
                                 args=["--disable-background-networking"])
    page = browser.new_page(viewport={"width": 1440, "height": 900})
    errors = []
    page.on("pageerror", lambda error: errors.append(error))
    offline(page)
    live(page, Path(tmp))
    browser.close()
    assert not errors, errors
