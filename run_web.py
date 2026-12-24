"""
SWG Tracker Desktop — pywebview entry point (web UI).

Runs the same src/core/* backend behind a native webview window. The legacy
CustomTkinter app (src/main.py) is left untouched for side-by-side comparison.
"""
from __future__ import annotations

import logging
import sys
from pathlib import Path

import webview

FROZEN = bool(getattr(sys, "frozen", False))
# frozen: bundled read-only assets live in the PyInstaller extraction/Resources
# dir; mutable data (config/db/log) moves to ~/.swgtracker
ROOT = Path(getattr(sys, "_MEIPASS", Path(__file__).parent))
DATA_DIR = Path.home() / ".swgtracker" if FROZEN else Path(__file__).parent
if not FROZEN:
    import os as _os
    # dev: SWGT_DATA_DIR runs a source checkout on its own config/DBs (a test client
    # beside the one Dustin has open, without the two fighting over config.json)
    if _os.environ.get("SWGT_DATA_DIR"):
        DATA_DIR = Path(_os.environ["SWGT_DATA_DIR"]).expanduser()
DATA_DIR.mkdir(parents=True, exist_ok=True)


def _pick_http_port(server: str = "") -> int:
    """pywebview pins its local file server to one port (42001) once private
    mode is off, so localStorage keeps a stable origin across launches. Fine —
    until a second process wants it: the bind fails in a thread and the new
    window silently loads the OTHER process's files (a dev client beside the
    installed app showed the installed UI; a relaunch racing its parent likewise).
    Source checkouts get their own port, and anyone finding theirs busy moves
    up to a free one rather than borrow a stranger's interface."""
    import socket
    import zlib
    preferred = 42001 if FROZEN else 42011
    if not FROZEN:
        # dev: build/run_branch.sh gives each branch's test client its own port range, so
        # its localStorage (saved layout, caches) never mixes with your everyday dev client
        import os
        if os.environ.get("SWGT_UI_PORT", "").isdigit():
            preferred = int(os.environ["SWGT_UI_PORT"])
    if server:
        # multi-server: localStorage is per origin (WKWebView ignores storage_path),
        # so each game server gets its own steady port and with it its own storage;
        # Restoration keeps 42001. Blocks of 20 from +100 never meet Restoration's walk.
        preferred += 100 + (zlib.crc32(server.encode()) % 40) * 20
    for port in range(preferred, preferred + 20):
        try:
            with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
                probe.bind(("127.0.0.1", port))
            if port != preferred:
                logger.warning("port %s busy — serving the UI on %s (localStorage starts fresh this session)", preferred, port)
            return port
        except OSError:
            continue
    return preferred  # let pywebview fail loudly rather than hang here


def _dev_control(window, path: Path) -> None:
    """Source checkouts only: `--control FILE` turns the app into something a
    script can drive without touching the mouse — append lines to FILE:
        page <key>          showPage(key)
        click <selector>    document.querySelector(selector).click()
        js <code>           evaluate_js(code)
        shot <png>          capture THIS window (macOS screencapture -l)
        quit
    Each line runs once; the file is truncated after reading. Used to take the
    download-page screenshots (Dustin: "click through the app on your own")."""
    import os
    import subprocess
    import threading
    import time

    def _window_id():
        try:
            import Quartz  # type: ignore
            pid = os.getpid()
            for w in Quartz.CGWindowListCopyWindowInfo(Quartz.kCGWindowListOptionOnScreenOnly, Quartz.kCGNullWindowID):
                if w.get("kCGWindowOwnerPID") == pid and w.get("kCGWindowName") == "SWG Tracker Desktop":
                    return w["kCGWindowNumber"]
        except Exception:  # noqa: BLE001
            pass
        return None

    def run(line: str) -> None:
        cmd, _, arg = line.strip().partition(" ")
        if cmd == "page":
            window.evaluate_js(f"showPage({arg.strip()!r})")
        elif cmd == "click":
            window.evaluate_js(f"(function(){{const el=document.querySelector({arg.strip()!r}); if(el) el.click(); return !!el;}})()")
        elif cmd == "js":
            window.evaluate_js(arg)
        elif cmd == "shot":
            wid = _window_id()
            if wid:
                subprocess.run(["screencapture", "-x", "-o", "-l", str(wid), arg.strip()], check=False)
            logger.info("dev shot %s (window %s)", arg.strip(), wid)
        elif cmd == "quit":
            os._exit(0)

    def loop():
        while True:
            try:
                if path.is_file() and path.stat().st_size:
                    lines = path.read_text().splitlines()
                    path.write_text("")
                    for ln in lines:
                        if ln.strip():
                            try:
                                run(ln)
                            except Exception:  # noqa: BLE001
                                logger.error("dev control %r failed", ln, exc_info=True)
            except Exception:  # noqa: BLE001
                logger.error("dev control loop", exc_info=True)
            time.sleep(0.25)

    threading.Thread(target=loop, daemon=True, name="dev-control").start()


def _purge_webview_cache(storage: Path) -> None:
    """Drop the webview's HTTP/file cache (never its LocalStorage) before it starts.

    With private mode off the data store persists between launches — that's what
    keeps localStorage prefs alive — but WebKit/WebView2 would then happily serve
    a PREVIOUS install's index.html and scripts from disk cache after a shell
    update (the bundle path changes per version, the built-in UI's path doesn't).
    macOS keeps the cache under ~/Library/Caches/<bundle id>/WebKit; WebView2
    under <storage_path>/EBWebView/<profile>/. Local storage lives elsewhere
    (~/Library/WebKit/<bundle id>/WebsiteData, EBWebView/<profile>/Local Storage)
    and is left untouched.
    """
    import shutil
    targets = []
    if sys.platform == "darwin":
        ids = ["com.swgtracker.desktop", "org.python.python"]
        try:  # the real id when frozen (python's own when run from source)
            from Foundation import NSBundle  # type: ignore
            bid = NSBundle.mainBundle().bundleIdentifier()
            if bid:
                ids.insert(0, str(bid))
        except Exception:  # noqa: BLE001 — PyObjC missing/odd: the known ids cover it
            pass
        for bid in dict.fromkeys(ids):
            base = Path.home() / "Library" / "Caches" / bid / "WebKit"
            targets += [base / "NetworkCache", base / "CacheStorage"]
    else:
        for prof in (storage / "EBWebView").glob("*"):
            targets += [prof / "Cache", prof / "Code Cache", prof / "GPUCache", prof / "Service Worker"]
    for t in targets:
        if t.is_dir():
            shutil.rmtree(t, ignore_errors=True)
            logger.info("webview cache purged: %s", t)
sys.path.insert(0, str(ROOT))

from src.core.config_manager import ConfigManager
from src.core.api_client import SWGTrackerAPI
from src.core.dataset_sync import DatasetSync
from src.core.local_db import LocalDB
from src.core.mail_monitor import MailMonitor
from src.core.alert_poller import AlertPoller
from src.core.bundle_manager import BundleManager
from src.web_api import WebApi

APP_VERSION = "0.16.1"  # keep in sync with pyproject.toml — bump with every change batch

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s - %(name)s - %(levelname)s - %(message)s",
    handlers=[logging.FileHandler(str(DATA_DIR / "swg_tracker_desktop.log")),
              logging.StreamHandler()],
)
logger = logging.getLogger(__name__)



def _set_mac_dock_icon():
    """Dev runs launch through the bare interpreter, so the Dock shows Python's
    rocket and the app answers to 'Python'. Point NSApplication at our icon and
    rewrite the bundle name (the packaged .app doesn't need this — its bundle
    carries both)."""
    if sys.platform != "darwin":
        return
    try:
        from AppKit import NSApplication, NSImage
        from Foundation import NSBundle
        img = NSImage.alloc().initWithContentsOfFile_(str(ROOT / "src" / "resources" / "icon.png"))
        if img:
            NSApplication.sharedApplication().setApplicationIconImage_(img)
        info = NSBundle.mainBundle().localizedInfoDictionary() or NSBundle.mainBundle().infoDictionary()
        if info is not None:
            info["CFBundleName"] = "SWG Tracker Desktop"
            # the About panel reads these too — otherwise it shows Python 3.12.x/PSF
            info["CFBundleShortVersionString"] = APP_VERSION
            info["CFBundleVersion"] = APP_VERSION
            info["NSHumanReadableCopyright"] = "swgtracker.com companion"
    except Exception:  # noqa: BLE001 — cosmetic only, never block launch
        logger.debug("couldn't set Dock identity", exc_info=True)


RELAUNCH_ENV = "SWGT_RELAUNCH_PARENT"
# how the window was when a UI-bundle relaunch began: "tray", "minimized",
# "maximized" or "" — the new copy opens the same way, so an update applied while
# the app sat in the tray no longer pops a window up (Oogie, Devi)
RELAUNCH_STATE_ENV = "SWGT_RELAUNCH_STATE"


def _window_state_win32() -> str:
    """Windows: the main window's current state, for the relaunch to restore."""
    try:
        import ctypes
        user32 = ctypes.windll.user32
        hwnd = user32.FindWindowW(None, "SWG Tracker Desktop")  # finds hidden windows too
        if not hwnd:
            return ""
        if not user32.IsWindowVisible(hwnd):
            return "tray"
        if user32.IsIconic(hwnd):
            return "minimized"
        return "maximized" if user32.IsZoomed(hwnd) else ""
    except Exception:  # noqa: BLE001 — unknown state just opens normally, as before
        logger.error("window state check failed", exc_info=True)
        return ""


def _wait_for_relaunch_parent():
    """A UI-bundle relaunch on Windows (see _reload_ui) starts the new process
    while the old one is still tearing down. The old one still holds the
    single-instance mutex and the WebView2 profile for a moment, so the child
    used to 'wake' a dying window and exit — the app quit instead of coming
    back (Dustin, v0.14.1). Wait until the parent is really gone first."""
    import os
    pid = os.environ.pop(RELAUNCH_ENV, "")
    if not pid.isdigit():
        return
    if sys.platform != "win32":
        # macOS/Linux (a game-server switch): same race — the parent still holds the
        # UI port, and a busy port means a different origin with empty localStorage
        import time
        deadline = time.time() + 20
        while time.time() < deadline:
            try:
                os.kill(int(pid), 0)
            except OSError:
                break
            time.sleep(0.1)
        time.sleep(0.3)   # the listening socket closes a beat after the process
        return
    try:
        import ctypes
        import time
        kernel32 = ctypes.windll.kernel32
        SYNCHRONIZE = 0x00100000
        h = kernel32.OpenProcess(SYNCHRONIZE, False, int(pid))
        if h:
            kernel32.WaitForSingleObject(h, 20000)  # ms; 0 = exited, 258 = timeout
            kernel32.CloseHandle(h)
        time.sleep(1.5)  # WebView2's browser processes release the profile a beat later
        logger.info("relaunched after UI bundle apply — parent %s is gone", pid)
    except Exception:  # noqa: BLE001 — worst case we race like before
        logger.error("relaunch wait failed", exc_info=True)


def _ensure_single_instance():
    """Windows only: refuse to run twice. The tray feature hides the window on
    X-close, so users naturally relaunch from the Start menu — without this
    guard that spawns a second process, which means a second tray icon and a
    stale copy of config.json fighting the first (the 'minimize to tray stays
    on no matter what I set' report). Instead, wake the existing window and
    exit. Returns the mutex handle to keep it alive for the process lifetime."""
    if sys.platform != "win32":
        return None
    try:
        import ctypes
        kernel32 = ctypes.windll.kernel32
        mutex = kernel32.CreateMutexW(None, False, "SWGTrackerDesktop.single")
        if kernel32.GetLastError() != 183:  # ERROR_ALREADY_EXISTS
            return mutex
        user32 = ctypes.windll.user32
        hwnd = user32.FindWindowW(None, "SWG Tracker Desktop")  # finds hidden windows too
        if hwnd:
            user32.ShowWindow(hwnd, 9)  # SW_RESTORE — un-hides a tray-tucked window
            user32.SetForegroundWindow(hwnd)
        logger.info("another instance is already running — woke it and exiting")
        sys.exit(0)
    except SystemExit:
        raise
    except Exception:  # noqa: BLE001 — a broken guard must never block launch
        logger.error("single-instance guard failed", exc_info=True)
        return None


GEOM_KEY = "window_geom"  # {x, y, w, h, max} — the normal (un-maximized) frame


def _saved_geometry(config) -> dict:
    """create_window kwargs for the size/position the window last had (Danvar:
    every launch came back at 1200×800 in the default spot). The position only
    applies while some monitor still shows the window's title-bar area — an
    unplugged second screen must not open it off-screen."""
    g = config.get(GEOM_KEY) or {}
    # maximized stands on its own: a window maximized straight from the default size
    # never saved a normal frame (resizes while maximized aren't kept), and dropping
    # the flag with the missing size reopened it small (Dustin: the Maximize button
    # wasn't remembered, dragging it full size was)
    maxed = {"maximized": True} if g.get("max") else {}
    try:
        w, h = int(g["w"]), int(g["h"])
    except (KeyError, TypeError, ValueError):
        return maxed
    if w < 960 or h < 650:
        return maxed
    out = {"width": w, "height": h, "maximized": bool(g.get("max"))}
    if "x" in g and "y" in g:
        try:
            x, y = int(g["x"]), int(g["y"])
            if _title_bar_visible(x, y, w):
                out.update(x=x, y=y)
        except Exception:  # noqa: BLE001 — unknown monitors just centre it, as before
            logger.debug("saved position check failed", exc_info=True)
    return out


def _mac_top_left(frame) -> tuple[int, int]:
    """A Cocoa frame (bottom-left origin, global) as pywebview's x/y: left edge,
    and top edge measured down from the top of the main screen — what its
    create_window/move place the window by. (Its own moved event measures y
    against the window's current screen, which drifts on a second monitor.)"""
    import AppKit
    main = AppKit.NSScreen.screens()[0].frame()
    top = main.origin.y + main.size.height
    return int(frame.origin.x), int(top - (frame.origin.y + frame.size.height))


def _title_bar_visible(x: int, y: int, w: int) -> bool:
    """Does any connected monitor show the strip a window at x/y would put its
    title bar in?"""
    if sys.platform == "win32":
        import ctypes
        from ctypes import wintypes
        rect = wintypes.RECT(x, y, x + w, y + 40)
        return bool(ctypes.windll.user32.MonitorFromRect(ctypes.byref(rect), 0))  # 0 = MONITOR_DEFAULTTONULL
    if sys.platform == "darwin":
        import AppKit
        for scr in AppKit.NSScreen.screens():
            sx, sy = _mac_top_left(scr.frame())
            sw, sh = scr.frame().size.width, scr.frame().size.height
            if x < sx + sw and x + w > sx and y < sy + sh and y + 40 > sy:
                return True
        return False
    return False


def _track_geometry(window, config):
    """Remember the window's normal frame as it moves/resizes, saved a moment
    after the last change. Minimized/maximized frames aren't kept — Windows parks
    a minimized window at -32000 and a maximized one fills the screen — only the
    maximized flag is, so the next launch reopens maximized over the right frame."""
    import threading
    g = dict(config.get(GEOM_KEY) or {})
    st = {"timer": None, "max": bool(g.get("max")), "min": False}

    def _save_soon():
        if st["timer"]:
            st["timer"].cancel()

        def _save():
            g["max"] = st["max"]
            config.set(GEOM_KEY, dict(g))
            config.save()
        st["timer"] = threading.Timer(2.0, _save)
        st["timer"].daemon = True
        st["timer"].start()

    def _resized(width, height):
        if st["max"] or st["min"] or width < 960 or height < 650:
            return
        g.update(w=int(width), h=int(height))
        _save_soon()

    def _moved(x, y):
        if st["max"] or st["min"] or x <= -10000 or y <= -10000:
            return
        if sys.platform == "darwin" and getattr(window, "native", None) is not None:
            try:
                x, y = _mac_top_left(window.native.frame())
            except Exception:  # noqa: BLE001 — keep pywebview's numbers
                pass
        g.update(x=int(x), y=int(y))
        _save_soon()

    def _maximized():
        st["max"], st["min"] = True, False
        _save_soon()

    def _minimized():
        st["min"] = True

    def _restored():
        # restore covers un-maximize and un-minimize; a restore from minimized
        # back to a maximized window comes through as maximized again
        if st["min"]:
            st["min"] = False
            return
        st["max"] = False
        _save_soon()

    window.events.resized += _resized
    window.events.moved += _moved
    window.events.maximized += _maximized
    window.events.minimized += _minimized
    window.events.restored += _restored


def _setup_tray(window, config):
    """Windows only: make the Settings 'Minimize to system tray' toggle real —
    minimizing or closing the window tucks the app into the tray (mail
    monitoring and alert polling keep running); the tray icon reopens it or
    quits for good. macOS keeps its normal window/Dock behavior. Returns the
    pystray icon so main() can stop it on exit, or None."""
    if sys.platform != "win32":
        return None
    try:
        import pystray
        from PIL import Image
        img = Image.open(str(ROOT / "src" / "resources" / "icon.png"))
    except Exception:  # noqa: BLE001 — no tray beats no app
        logger.info("tray unavailable", exc_info=True)
        return None

    quitting = {"flag": False}

    def _show(icon=None, item=None):
        # show() BEFORE restore(): restoring a hidden window no-ops on the
        # WinForms backend, which left people stuck in the tray until they
        # killed the process (Devi/Jel). Then a raw Win32 fallback for the
        # cases pywebview's own calls silently drop when invoked from the
        # pystray thread — same technique the single-instance wake uses.
        try:
            window.show()
            window.restore()
        except Exception:  # noqa: BLE001
            logger.error("tray show failed", exc_info=True)
        try:
            import ctypes
            user32 = ctypes.windll.user32
            hwnd = user32.FindWindowW(None, "SWG Tracker Desktop")
            if hwnd:
                user32.ShowWindow(hwnd, 9)  # SW_RESTORE — also un-hides
                user32.SetForegroundWindow(hwnd)
        except Exception:  # noqa: BLE001
            logger.error("tray win32 fallback failed", exc_info=True)

    def _quit(icon=None, item=None):
        quitting["flag"] = True
        try:
            window.destroy()
        except Exception:  # noqa: BLE001 — the window may already be gone
            import os
            os._exit(0)

    icon = pystray.Icon(
        "swgtracker", img, "SWG Tracker Desktop",
        menu=pystray.Menu(
            pystray.MenuItem("Open SWG Tracker", _show, default=True),  # double-click
            pystray.MenuItem("Quit", _quit),
        ),
    )
    icon.run_detached()

    def _on_minimized():
        if config.get("minimize_to_tray", True):
            try:
                window.hide()
            except Exception:  # noqa: BLE001
                pass

    def _on_closing():
        # X button: hide to tray instead of quitting — unless the user is
        # quitting from the tray menu or has the setting off. The live
        # config read means a Settings change applies without a restart.
        if quitting["flag"] or not config.get("minimize_to_tray", True):
            return True
        try:
            window.hide()
        except Exception:  # noqa: BLE001 — if hiding fails, let the close happen
            return True
        return False  # cancels the close

    window.events.minimized += _on_minimized
    window.events.closing += _on_closing
    return icon


def _dev_site_base():
    """Dev only (running from source): SWGT_SITE_BASE=https://swgtracker.local points
    the API, mail upload and offline mirror at a local copy of the site — how the
    multi-server work is tested without prod. A packaged app ignores it. A .local host
    is pinned to 127.0.0.1 (the system's .local lookup stalls ~5s per request); trust
    its certificate with REQUESTS_CA_BUNDLE."""
    import os
    base = os.environ.get("SWGT_SITE_BASE", "").rstrip("/")
    if FROZEN or not base:
        return "https://swgtracker.com"
    from urllib.parse import urlparse
    host = urlparse(base).hostname or ""
    if host.endswith(".local"):
        import socket
        _gai = socket.getaddrinfo

        def _pinned(h, *a, **k):
            return _gai("127.0.0.1" if h == host else h, *a, **k)
        socket.getaddrinfo = _pinned
    from src.core import api_client as _ac, mail_monitor as _mm
    _ac.BASE_URL = base
    _mm.IMPORT_URL = f"{base}/import_mailcontent.php"
    logger.warning("DEV: talking to %s instead of swgtracker.com", base)
    return base


def main():
    _wait_for_relaunch_parent()  # no-op unless we ARE the relaunch
    _instance_mutex = _ensure_single_instance()  # noqa: F841 — held for process lifetime
    _set_mac_dock_icon()
    config = ConfigManager(str(DATA_DIR / "config.json"))
    # dev version mimicry (Settings → Developer) survives restarts on purpose —
    # gate testing needs the fake version announced from the very first call
    fake_ver = str(config.get("dev_fake_version") or "").strip()
    # multi-server: "" = SWG Restoration (swgtracker.com, swgtracker_local.db as always);
    # any other game server gets the X-SWGT-Server header and its own local DB
    server = config.server
    site_base = _dev_site_base()
    api_client = SWGTrackerAPI(config.get("api_key", "") or "", app_version=fake_ver or APP_VERSION,
                               server=server)
    local_db = LocalDB(str(DATA_DIR / (f"swgtracker_local_{server}.db" if server else "swgtracker_local.db")))
    if server:
        logging.getLogger(__name__).info("game server: %s", server)

    # thin client: the web UI can ship as a server-hosted bundle; the packaged
    # web/ dir is the always-works fallback (and the whole story when running
    # from source, unless bundles_enabled is forced on in config)
    bundles = BundleManager(config, APP_VERSION, ROOT / "web")
    index = bundles.resolve_index()
    bundles.start_background()

    dataset_sync = DatasetSync(local_db, base_url=site_base, server=server, api_key=config.get("api_key", "") or "")
    dataset_sync.start_background()  # offline mirror of exports/* (resources, schematics)

    bridge = WebApi(config_manager=config, api_client=api_client, local_db=local_db,
                    app_version=APP_VERSION, dataset_sync=dataset_sync)
    bridge.bundles = bundles

    monitor = MailMonitor(config, api_client, local_db,
                          notifier=lambda t, m: bridge.notify(t, m))
    bridge.controller = monitor

    # In-game scanner: global hotkey → screen region → native OCR → review
    # queue. Import is guarded — a machine without pynput/OCR just runs
    # without the feature (scan_get_config reports available: false).
    try:
        from src.core.scanner import Scanner
        bridge.scanner = Scanner(config, notify=lambda t, m: bridge.notify(t, m))
        if config.get("scan_enabled", False):
            bridge.scanner.start_hotkey()
    except Exception:  # noqa: BLE001
        logging.getLogger(__name__).info("scanner unavailable", exc_info=True)
    if config.get("auto_start_monitoring", False):
        monitor.start_monitoring()

    # server-side cron evaluates alert rules into alert_hits; this polls that
    # feed on the "check for new spawns every N minutes" setting and notifies
    alert_poller = AlertPoller(config, api_client,
                               notifier=lambda t, m: bridge.notify(t, m))
    alert_poller.start()

    logger.info("SWG Tracker Desktop v%s starting — ui: %s (%s)",
                APP_VERSION, bundles.active_version or "builtin", bundles.active_source)
    # a UI-bundle relaunch comes back the way the window was (tray stays in the tray)
    import os
    relaunch_state = os.environ.pop(RELAUNCH_STATE_ENV, "")
    if relaunch_state:
        logger.info("relaunch restores window state: %s", relaunch_state)
    geom = _saved_geometry(config)
    window = webview.create_window(
        "SWG Tracker Desktop",
        url=str(index),
        js_api=bridge,
        width=geom.get("width", 1200),
        height=geom.get("height", 800),
        x=geom.get("x"),
        y=geom.get("y"),
        min_size=(960, 650),
        background_color="#14161d",
        maximized="--maximized" in sys.argv or relaunch_state == "maximized"
                  or (geom.get("maximized", False) and not relaunch_state),
        minimized=relaunch_state == "minimized",
        hidden=relaunch_state == "tray",
    )
    if not FROZEN:  # dev harness: --page KEY opens there; --control FILE takes commands
        argv = sys.argv
        start_page = argv[argv.index("--page") + 1] if "--page" in argv and argv.index("--page") + 1 < len(argv) else ""
        control = argv[argv.index("--control") + 1] if "--control" in argv and argv.index("--control") + 1 < len(argv) else ""
        if start_page:
            window.events.loaded += lambda: window.evaluate_js(f"setTimeout(() => showPage({start_page!r}), 800)")
        if control:
            _dev_control(window, Path(control))
    # hot-apply: bundle_apply() re-resolves and reloads the webview in place.
    # Windows relaunches instead — WebView2 silently refuses the in-place
    # navigation that WKWebView accepts, and a boot picks the bundle anyway.
    state = {"tray": None}  # filled once the tray exists; _reload_ui stops it

    def _relaunch(why: str):
        """Start a fresh copy of the app and exit this one."""
        import os
        import subprocess
        logger.info("relaunching: %s", why)
        args = [sys.executable] if getattr(sys, "frozen", False) \
            else [sys.executable, str(Path(__file__).resolve()), *sys.argv[1:]]
        env = dict(os.environ, **{RELAUNCH_ENV: str(os.getpid()),
                                  RELAUNCH_STATE_ENV: _window_state_win32() if sys.platform == "win32" else ""})
        subprocess.Popen(args, close_fds=True, env=env)
        try:  # a ghost tray icon lingers otherwise until the mouse passes it
            if state.get("tray"):
                state["tray"].stop()
        except Exception:  # noqa: BLE001
            pass
        os._exit(0)

    def _reload_ui():
        try:
            if sys.platform == "win32":
                _relaunch("applying UI bundle")
            idx = bundles.resolve_index()
            logger.info("applying UI bundle in place: %s", idx)
            window.load_url(str(idx))
        except Exception:  # noqa: BLE001 — never die silently in the timer thread
            logger.error("bundle apply failed", exc_info=True)
    bridge.reload_ui = _reload_ui

    def _switch_server():
        # a game-server switch rebuilds everything (API header, local DB, offline
        # mirror), so it's a full restart on every platform
        try:
            _relaunch("game server switch")
        except Exception:  # noqa: BLE001
            logger.error("server switch relaunch failed", exc_info=True)
    bridge.relaunch = _switch_server

    _track_geometry(window, config)
    tray_icon = _setup_tray(window, config)
    state["tray"] = tray_icon

    # --debug enables the webview inspector (right-click → Inspect Element)
    # private_mode (pywebview's default) hands the webview a throwaway storage
    # every launch, so localStorage prefs (Home layout, grid columns, folds…)
    # vanished on restart (Twoie). A persistent store beside config.json fixes
    # that for every pref at once.
    # multi-server: another game server gets its own web storage — localStorage holds
    # per-server data keyed by database ids (inventory alert state, shortlist, seen
    # top spawns…) that mustn't cross between servers; Restoration keeps "webstorage"
    storage = DATA_DIR / (f"webstorage_{server}" if server else "webstorage")
    try:
        storage.mkdir(parents=True, exist_ok=True)
    except OSError:
        logger.error("webstorage dir failed", exc_info=True)
    _purge_webview_cache(storage)
    webview.start(debug="--debug" in sys.argv, private_mode=False,
                  storage_path=str(storage),
                  http_port=_pick_http_port(server))  # blocks until the window closes
    if tray_icon:
        tray_icon.stop()
    bundles.stop()


if __name__ == "__main__":
    main()
