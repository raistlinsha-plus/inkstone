"""Exercise the installed NSIS engineering build on a disposable Windows runner."""
import json
import os
from pathlib import Path
import re
import socket
import subprocess
import sys
import tempfile
import time
from urllib.request import urlopen

from playwright.sync_api import expect, sync_playwright

IDENTIFIER = "local.inkstone.desktop.e2e"
FILENAME = "Windows 中文验收.md"
CONTENT = "第一行。\nSaved after a second edit."
REPO = Path(__file__).resolve().parents[1]


def wait_until(check, message, seconds=40):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        if check():
            return
        time.sleep(0.25)
    raise RuntimeError(message)


def exercise(playwright, executable, data, scratch, create):
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
    endpoint = f"http://127.0.0.1:{port}"
    marker = data / "bootstrap-probe.json"
    if marker.exists():
        marker.unlink()
    env = dict(os.environ, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=f"--remote-debugging-port={port}",
               WEBVIEW2_USER_DATA_FOLDER=str(scratch / "webview"))
    proc = subprocess.Popen([str(executable)], env=env)

    def ready():
        if proc.poll() is not None:
            raise RuntimeError(f"Installed application exited early ({proc.returncode})")
        if not marker.is_file():
            return False
        try:
            with urlopen(endpoint + "/json/list", timeout=2) as response:
                return any(target.get("type") == "page" and "tauri.localhost" in target.get("url", "")
                           for target in json.load(response))
        except OSError:
            return False

    try:
        wait_until(ready, "WebView2 did not bootstrap the isolated application", 90)
        assert json.loads(marker.read_text(encoding="utf-8"))["identifier"] == IDENTIFIER
        browser = playwright.chromium.connect_over_cdp(endpoint)
        page = next(p for context in browser.contexts for p in context.pages if "tauri.localhost" in p.url)
        if create:
            page.get_by_role("button", name=re.compile(r"^(新建|New)$")).first.click()
            dialog = page.get_by_role("dialog", name=re.compile(r"^(文件名称|File name)$"))
            dialog.get_by_role("textbox").fill(FILENAME)
            dialog.get_by_role("button", name=re.compile(r"^(确定|OK)$")).click()
        else:
            page.locator(f'.library-open[title="{FILENAME}"]').click()
        page.get_by_role("button", name=re.compile(r"^(源码|Source)$")).click()
        editor = page.locator(".cm-content[contenteditable=true]")
        if create:
            editor.fill(CONTENT)
            editor.press("Control+s")
            def saved():
                matches = list((data / "library" / "projects").rglob(FILENAME))
                return len(matches) == 1 and matches[0].read_text(encoding="utf-8").strip() == CONTENT
            wait_until(saved, "Edited text was not persisted in the isolated library")
        else:
            expect(editor).to_contain_text("Saved after a second edit.")
            expect(editor).to_contain_text("第一行。")
        # Exercise the native title-bar close request and wait for the process to release its data.
        subprocess.run(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command",
                        f"if (!(Get-Process -Id {proc.pid}).CloseMainWindow()) {{ exit 1 }}"], check=True)
        assert proc.wait(timeout=40) == 0
    finally:
        if proc.poll() is None:
            proc.terminate()
            proc.wait(timeout=20)


def main():
    if sys.platform != "win32":
        raise SystemExit("Run on a disposable Windows account with WebView2.")
    data = Path(os.environ["APPDATA"]) / IDENTIFIER
    if data.exists():
        raise SystemExit("Use a fresh test account; the isolated app directory already exists.")
    output = REPO / "src-tauri" / "target" / "debug" / "bundle" / "nsis"
    installers = list(output.glob("*E2E*x64*setup.exe"))
    if len(installers) != 1:
        raise SystemExit(f"Expected one isolated x64 installer in {output}")
    with tempfile.TemporaryDirectory(prefix="inkstone-win-test-") as folder:
        scratch = Path(folder)
        install = scratch / "Installed"
        # NSIS requires the override to be the last, unquoted argument, including spaces.
        subprocess.run(f'"{installers[0]}" /S /D={install}', check=True, timeout=240)
        uninstall = install / "uninstall.exe"
        if not uninstall.is_file():
            raise RuntimeError("Missing NSIS uninstaller in the selected destination")
        exe, = [path for path in install.glob("*.exe") if path != uninstall]
        with sync_playwright() as playwright:
            exercise(playwright, exe, data, scratch, create=True)
            exercise(playwright, exe, data, scratch, create=False)
        subprocess.run([str(uninstall), "/S"], check=True, timeout=180)
        wait_until(lambda: not exe.exists(), "Uninstaller did not remove the executable")
        saved, = (data / "library" / "projects").rglob(FILENAME)
        assert saved.read_text(encoding="utf-8").strip() == CONTENT
    print("Passed: per-user NSIS installation, two packaged WebView2 sessions, Chinese note save/read, native close, uninstall with data retained.")


if __name__ == "__main__":
    main()
