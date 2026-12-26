"""Exercise the installed NSIS engineering build on a disposable Windows runner."""
import argparse
import ctypes
import hashlib
import json
import os
from pathlib import Path
import re
import socket
import subprocess
import sys
import tempfile
import time
from urllib.parse import urlsplit
from urllib.request import ProxyHandler, build_opener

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


def test_port():
    # Elevated WebView2 runtimes ignore WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS.
    # Only the disposable E2E package passes the loopback port via WebView2's API.
    config = json.loads((REPO / "src-tauri" / "tauri.e2e.conf.json").read_text(encoding="utf-8"))
    flags = config["app"]["windows"][0]["additionalBrowserArgs"]
    match = re.fullmatch(r"--remote-debugging-address=127[.]0[.]0[.]1 --remote-debugging-port=([0-9]+)", flags)
    if config["identifier"] != IDENTIFIER or not match or not 1024 <= int(match[1]) <= 65535:
        raise RuntimeError("Expected an isolated E2E build with a loopback-only debugging port")
    return int(match[1])


def port_free(port, restart=False):
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
            if restart:
                # Closed CDP sockets may still be in TIME_WAIT. Test whether
                # the old browser is actually listening instead of rebinding.
                probe.settimeout(3)
                try:
                    probe.connect(("127.0.0.1", port))
                except ConnectionRefusedError:
                    return True
                return False
            if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
                probe.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
            probe.bind(("127.0.0.1", port))
        return True
    except OSError:
        return False


def attached_page(browser, proc, seconds=30):
    from playwright.sync_api import TimeoutError as PlaywrightTimeout
    deadline = time.monotonic() + seconds
    while True:
        if proc.poll() is not None or not browser.is_connected() or not browser.contexts:
            raise RuntimeError("Isolated WebView2 disconnected during page registration")
        pages = [p for context in browser.contexts for p in context.pages
                 if not p.is_closed() and urlsplit(p.url).hostname == "tauri.localhost"]
        if len(pages) > 1:
            raise RuntimeError("Ambiguous Inkstone WebView2 target")
        if pages:
            pages[0].wait_for_load_state("domcontentloaded", timeout=15000)
            if urlsplit(pages[0].url).hostname != "tauri.localhost":
                raise RuntimeError("WebView2 navigated away during attachment")
            return pages[0]
        if time.monotonic() >= deadline:
            raise RuntimeError("Inkstone did not register a WebView2 page in time")
        try:
            browser.contexts[0].wait_for_event("page", timeout=250)
        except PlaywrightTimeout:
            # An already attached blank page can navigate without a page event.
            continue


def exercise(playwright, executable, data, scratch, create):
    from playwright.sync_api import expect

    port = test_port()
    endpoint = f"http://127.0.0.1:{port}"
    # On restart, allow the old WebView2 process to release its listener.
    wait_until(lambda: port_free(port, restart=not create), f"Isolated CDP port {port} already in use", 15)
    marker = data / "bootstrap-probe.json"
    marker.unlink(missing_ok=True)
    env = dict(os.environ, INKSTONE_E2E_PARENT=str(scratch),
               WEBVIEW2_USER_DATA_FOLDER=str(scratch / "webview"))
    env.pop("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", None)
    proc = subprocess.Popen([str(executable)], env=env)

    # Detect navigation before waiting for the app's frontend IPC.
    # A failed navigation, missing CDP endpoint and failed bootstrap are
    # independent failures, and require different fixes.
    client = build_opener(ProxyHandler({}))
    target_origins = []
    cdp_seen = False
    last_error = None

    def desktop_page():
        nonlocal cdp_seen, target_origins, last_error
        if proc.poll() is not None:
            raise RuntimeError(f"Installed application exited early ({proc.returncode})")
        try:
            with client.open(endpoint + "/json/list", timeout=2) as response:
                targets = json.load(response)
        except OSError as error:
            last_error = str(error)
            return False
        cdp_seen = True
        pages = [urlsplit(t.get("url", "")) for t in targets if t.get("type") == "page"]
        target_origins = [f"{p.scheme}://{p.netloc}" for p in pages]
        return any(p.hostname == "tauri.localhost" for p in pages)

    try:
        try:
            wait_until(desktop_page, "WebView2 did not navigate to Inkstone", 90)
        except RuntimeError:
            print(f"CDP reachable={cdp_seen}; pages={target_origins}; bootstrap={marker.is_file()}; last_error={last_error}", flush=True)
            raise
        # /json/list may publish a target before the first navigation has
        # committed. Wait for bootstrap before attaching, then let Playwright
        # dispatch its own page and navigation events. Sleeping alone cannot
        # advance the synchronous client's page registry.
        wait_until(marker.is_file, "Inkstone page loaded but did not invoke bootstrap", 30)
        browser = playwright.chromium.connect_over_cdp(endpoint)
        print(f"Connected to isolated WebView2 {browser.version}", flush=True)
        page = attached_page(browser, proc)
        # A tauri.localhost origin alone cannot distinguish two desktop apps.
        # Verify both the native marker and this exact webview's scratch directory.
        if json.loads(marker.read_text(encoding="utf-8"))["identifier"] != IDENTIFIER:
            raise RuntimeError("Unexpected E2E identity")
        actual = page.evaluate("async () => (await window.__TAURI_INTERNALS__.invoke('bootstrap')).dataDir")
        if not actual or not Path(actual).samefile(data):
            raise RuntimeError("CDP is not connected to this isolated Inkstone session")
        page.bring_to_front()
        # A fresh profile opens the desk. Its background rail remains
        # mounted but inert. On reopen either entry point may be active.
        page.locator(
            ".study-desk .study-library, .main-layout:not([inert]) nav.space-nav"
        ).get_by_role("button", name=re.compile(r"^(我的文档|My documents)$", re.I)).click()
        expect(page.locator(".study-desk")).to_have_count(0)
        if create:
            page.locator(".lib-new-trigger:visible").first.click()
            page.locator('[role="menuitem"]:has(.ce-icon.ce-note)').click()
            dialog = page.locator(".create-entry")
            dialog.locator(".ce-title input").fill(FILENAME)
            dialog.locator('button[type="submit"]').click()
            expect(dialog).to_have_count(0)
        else:
            page.locator(f'.library-open[title="{FILENAME}"]:visible').first.click()
        expect(page.locator(".document-title:visible")).to_contain_text(FILENAME)
        page.locator(".mode-switch:visible").get_by_role("button", name=re.compile(r"^(源码|Source)$")).click()
        editor = page.locator(".editor-source-pane .cm-content[contenteditable=true]:visible")
        expect(editor).to_be_editable()
        if create:
            # Drive CodeMirror's input handlers; replacing its DOM bypasses the editor state.
            editor.click()
            editor.press("Control+a")
            first, second = CONTENT.split("\n")
            page.keyboard.insert_text(first)
            page.keyboard.press("Enter")
            page.keyboard.insert_text(second)
            expect(editor).to_contain_text(second)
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


def host_details():
    version = sys.getwindowsversion()
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.GetCurrentProcess.restype = ctypes.c_void_p
    query = kernel.IsWow64Process2
    query.argtypes = (ctypes.c_void_p, ctypes.POINTER(ctypes.c_ushort), ctypes.POINTER(ctypes.c_ushort))
    process_machine, native_machine = ctypes.c_ushort(), ctypes.c_ushort()
    if not query(kernel.GetCurrentProcess(), ctypes.byref(process_machine), ctypes.byref(native_machine)):
        raise ctypes.WinError(ctypes.get_last_error())
    arch = {0x8664: "x64", 0xAA64: "arm64", 0x014C: "x86"}.get(native_machine.value, hex(native_machine.value))
    return {"platformVersion": list(version.platform_version), "productType": version.product_type,
            "editionFamily": "client" if version.product_type == 1 else "server", "nativeArchitecture": arch}


def is_windows11_x64(host):
    major, _, build = host["platformVersion"]
    return host["productType"] == 1 and major == 10 and build >= 22000 and host["nativeArchitecture"] == "x64"


def require_clean_install():
    import winreg

    key = r"Software\Microsoft\Windows\CurrentVersion\Uninstall"
    for root in (winreg.HKEY_CURRENT_USER, winreg.HKEY_LOCAL_MACHINE):
        for view in (winreg.KEY_WOW64_32KEY, winreg.KEY_WOW64_64KEY):
            try:
                with winreg.OpenKey(root, key, 0, winreg.KEY_READ | view) as parent:
                    for index in range(winreg.QueryInfoKey(parent)[0]):
                        name = winreg.EnumKey(parent, index)
                        try:
                            with winreg.OpenKey(parent, name) as product:
                                display = winreg.QueryValueEx(product, "DisplayName")[0]
                        except FileNotFoundError:
                            continue
                        if display == "Inkstone E2E":
                            raise RuntimeError("An existing Inkstone E2E installation was found. Use a clean test account.")
            except FileNotFoundError:
                continue


def smoke(installer, report):
    from playwright.sync_api import sync_playwright

    require_clean_install()
    with tempfile.TemporaryDirectory(prefix="inkstone-win-test-") as folder:
        scratch = Path(folder)
        data = scratch / IDENTIFIER
        install = scratch / "Installed"
        # NSIS requires the override to be the last, unquoted argument, including spaces.
        subprocess.run(f'"{installer}" /S /D={install}', check=True, timeout=240)
        uninstall = install / "uninstall.exe"
        if not uninstall.is_file():
            raise RuntimeError("Missing NSIS uninstaller in the selected destination")
        report["completed"].append("install")
        try:
            exe, = [path for path in install.glob("*.exe") if path != uninstall]
            with sync_playwright() as playwright:
                exercise(playwright, exe, data, scratch, create=True)
                report["completed"].append("create-save-close")
                exercise(playwright, exe, data, scratch, create=False)
                report["completed"].append("reopen-read-close")
        finally:
            subprocess.run([str(uninstall), "/S"], check=True, timeout=180)
        wait_until(lambda: not exe.exists(), "Uninstaller did not remove the executable")
        saved, = (data / "library" / "projects").rglob(FILENAME)
        assert saved.read_text(encoding="utf-8").strip() == CONTENT
        report["completed"].append("uninstall-with-data-retained")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--require-windows11-x64", action="store_true", help="Require native x64 Windows 11 client before installing.")
    parser.add_argument("--report", type=Path, help="Save host, installer SHA-256 and completed stages as JSON.")
    args = parser.parse_args()
    if sys.platform != "win32":
        raise SystemExit("Run on a disposable Windows account with WebView2.")
    report = {"host": host_details(), "completed": [], "passed": False}
    try:
        if args.require_windows11_x64 and not is_windows11_x64(report["host"]):
            raise RuntimeError("Native Windows 11 x64 client required. Host: " + str(report["host"]))
        if (Path(os.environ["APPDATA"]) / IDENTIFIER).exists():
            raise RuntimeError("Use a clean test account; existing E2E app data found.")
        output = REPO / "src-tauri" / "target" / "debug" / "bundle" / "nsis"
        installers = list(output.glob("*E2E*x64*setup.exe"))
        if len(installers) != 1:
            raise RuntimeError(f"Expected one isolated x64 installer in {output}")
        report["installer"] = installers[0].name
        report["installerSHA256"] = hashlib.sha256(installers[0].read_bytes()).hexdigest()
        smoke(installers[0], report)
        report["passed"] = True
    except Exception as error:
        report["error"] = str(error)
        raise
    finally:
        evidence = json.dumps(report, ensure_ascii=False, indent=2)
        print(evidence)
        if args.report:
            args.report.write_text(evidence + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
