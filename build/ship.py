#!/usr/bin/env python3
"""
ship.py — one command from "code changed" to "deployed".

    python3 build/ship.py "what changed"          # do everything appropriate
    python3 build/ship.py "msg" --no-app          # skip the local .app rebuild
    python3 build/ship.py "msg" --no-tag          # skip the v* release tag (no installer build)
    python3 build/ship.py "msg" --dry-run         # show the plan, do nothing
    python3 build/ship.py "msg" --beta            # UI bundle to beta players only (no announce)
    python3 build/ship.py --promote 2026.12.14.1  # that beta goes live for everyone + announce

Looks at what's actually modified and:
  web/ changed         -> deploy a UI bundle (auto release notes from commits)
  src/ or run_web.py   -> bump the shell patch version (+pyproject), rebuild .app,
                          and push a v* tag so release.yml builds the mac/win
                          installers and announces version.json to installed apps
  anything             -> commit + push

Shell version moves ONLY when shell code moves — UI-only changes ride the
bundle version and leave v0.x.y alone.

Beta channel: --beta ships a UI-only batch to the players who turned on
Settings › "Get updates early (beta)"; a later --promote <version> (or any normal
UI ship of a newer version) makes it live for everyone. Shell changes have no
beta channel — installers always go to everyone.
"""
from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SHELL_PATHS = ("src/", "run_web.py", "build/installer.iss")  # the installer only reaches players in a v* release
UI_PATHS = ("web/",)
CO_AUTHOR = ""  # never attribution trailers (Dustin's rule; .git/hooks/commit-msg also strips them, but hooks don't travel with a clone)
SECRETS = ROOT / "build" / "ship_secrets.json"


def discord_webhook() -> str | None:
    """The release-announce webhook, from the gitignored build/ship_secrets.json."""
    try:
        return json.loads(SECRETS.read_text()).get("discord_webhook") or None
    except (OSError, ValueError):
        return None


# git trailers (Co-Authored-By:, Signed-off-by: …) are commit metadata — they must
# NEVER reach the Discord announce or the in-app notes (it happened 2026-12-03)
TRAILER_RE = re.compile(r"^\s*[A-Za-z][\w-]*-[Bb]y:\s.*$")


def strip_trailers(message: str) -> str:
    return "\n".join(l for l in message.strip().splitlines() if not TRAILER_RE.match(l)).strip()


def notes_to_bullets(message: str) -> list[str]:
    """Split a release message into human bullet points. Our notes are one line
    of '; '-separated changes (sometimes with a 'vX.Y.Z — ' prefix); fall back to
    newlines / sentence splits so anything reads cleanly as a list."""
    msg = strip_trailers(message)
    msg = re.sub(r"^v[\d.]+\s*—\s*", "", msg)          # drop a leading version prefix
    msg = re.sub(r"^v[\d.]+\s*—\s*", "", msg)          # ...twice (ship double-prefixes shell msgs)
    parts = [msg] if "\n" not in msg else msg.splitlines()
    if len(parts) == 1:
        parts = re.split(r";\s+", parts[0])            # our usual separator
    return [p.strip().rstrip(".") for p in parts if p.strip()]


DISCORD_MAX = 1990  # Discord hard-caps message content at 2000 chars


def discord_messages(version_label: str, message: str) -> list[str]:
    """The announce as one or more Discord posts, each under DISCORD_MAX. Splits only
    between bullets (a long release used to be chopped mid-sentence at 1990 chars);
    follow-up posts are headed '(continued)'. A single over-long bullet is cut on a
    word boundary as a last resort."""
    head = f"**Desktop release {version_label}**"
    lines = [f"• {b}" for b in notes_to_bullets(message)]
    posts, cur = [], head
    for line in lines:
        if len(line) > DISCORD_MAX - 40:
            cut = line[:DISCORD_MAX - 41]
            line = cut[:cut.rfind(" ")].rstrip() + "…"
        if len(cur) + 1 + len(line) > DISCORD_MAX:
            posts.append(cur)
            cur = f"**Desktop release {version_label}** (continued)"
        cur += "\n" + line
    posts.append(cur)
    return posts


def announce_discord(version_label: str, message: str) -> None:
    """Post 'Desktop release <version>:' + bullet points to Discord. Best-effort:
    a webhook failure never fails the ship (the release already went out)."""
    hook = discord_webhook()
    if not hook:
        print("discord: no webhook configured (build/ship_secrets.json) — skipped")
        return
    posts = discord_messages(version_label, message)
    for i, body in enumerate(posts, 1):
        try:
            req = urllib.request.Request(
                hook, data=json.dumps({"content": body}).encode("utf-8"),
                # Discord's Cloudflare 403s the default Python urllib UA — send a real one
                headers={"Content-Type": "application/json", "User-Agent": "swgtracker-ship/1.0"},
                method="POST")
            with urllib.request.urlopen(req, timeout=15) as resp:
                ok = 200 <= resp.status < 300
            part = f" (part {i}/{len(posts)})" if len(posts) > 1 else ""
            print(f"discord: announced {version_label}{part}" if ok else f"discord: HTTP {resp.status}")
            if not ok:
                return
        except Exception as e:  # noqa: BLE001 — never let an announce break a ship
            print(f"discord: announce failed ({e}) — release still went out")
            return


def run(*cmd, check=True, capture=True):
    return subprocess.run(cmd, cwd=ROOT, check=check,
                          capture_output=capture, text=True)


def changed_files() -> list[str]:
    out = run("git", "status", "--porcelain").stdout
    return [line[3:].split(" -> ")[-1].strip('"') for line in out.splitlines() if line.strip()]


def stale_cache_tokens(files: list[str]) -> list[str]:
    """Changed web/ css/js files whose ?v= token in index.html is the same as in HEAD.
    The webview caches those files by URL, so a player who applies the bundle
    mid-session keeps running the OLD copy next to the new index.html — that broke
    the Signs page on 2026.12.04.1 (fresh signs.js, stale app.js/app.css)."""
    idx_now = (ROOT / "web" / "index.html").read_text()
    head = run("git", "show", "HEAD:web/index.html", check=False)
    idx_head = head.stdout if head.returncode == 0 else ""
    stale = []
    for f in files:
        if not f.startswith("web/") or not f.endswith((".js", ".css")):
            continue
        ref = re.escape(f[len("web/"):])
        now = re.search(ref + r"\?v=([^\"']+)", idx_now)
        was = re.search(ref + r"\?v=([^\"']+)", idx_head)
        if now and was and now.group(1) == was.group(1):
            stale.append(f"{f} (still ?v={now.group(1)})")
    return stale


def classify(files: list[str]) -> tuple[bool, bool]:
    ui = any(f.startswith(UI_PATHS) for f in files)
    shell = any(f.startswith(SHELL_PATHS) for f in files)
    return ui, shell


def current_version() -> str:
    m = re.search(r'APP_VERSION = "([^"]+)"', (ROOT / "run_web.py").read_text())
    return m.group(1)


def bump_patch(v: str) -> str:
    parts = v.split(".")
    parts[-1] = str(int(parts[-1]) + 1)
    return ".".join(parts)


def set_version(new: str):
    old = current_version()
    for path, pat in (("run_web.py", f'APP_VERSION = "{old}"'),
                      ("pyproject.toml", f'version = "{old}"')):
        p = ROOT / path
        s = p.read_text()
        rep = pat.replace(old, new)
        assert pat in s, f"{pat!r} not in {path}"
        p.write_text(s.replace(pat, rep, 1))


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("message", nargs="?", default="",
                    help="commit message (first line = summary)")
    ap.add_argument("--beta", action="store_true",
                    help="UI-only: deploy the bundle to beta players only; not announced")
    ap.add_argument("--promote", metavar="BUNDLE_VERSION",
                    help="make a beta bundle live for everyone and announce its notes "
                         "(no commit, nothing else shipped)")
    ap.add_argument("--no-app", action="store_true", help="skip the local .app rebuild")
    ap.add_argument("--no-tag", action="store_true",
                    help="skip pushing the v* release tag (no shell installer build)")
    ap.add_argument("--no-announce", action="store_true",
                    help="don't post the release notes to the Discord webhook")
    ap.add_argument("--version", metavar="X.Y.Z",
                    help="set the shell to this exact version instead of bumping the patch "
                         "(minor/major releases, e.g. 0.12.0)")
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()
    if args.version and not re.fullmatch(r"\d+\.\d+\.\d+", args.version):
        print(f"--version {args.version!r} isn't X.Y.Z")
        return 1
    if args.promote:
        return promote(args)
    if not args.message:
        ap.error("a message is required (or --promote <bundle version>)")
    if args.beta and args.version:
        print("--beta is for UI bundles only — a shell --version always goes to everyone")
        return 1

    files = changed_files()
    if not files:
        print("nothing to ship — working tree is clean")
        return 0
    ui, shell = classify(files)
    stale = stale_cache_tokens(files)
    if stale:
        print("these changed files still have their old ?v= token in web/index.html —")
        print("players who apply the bundle mid-session would keep the cached old copy:")
        for f in stale:
            print(f"  {f}")
        print("bump each token, then ship again")
        return 1
    if args.version:
        shell = True  # an explicit version IS a shell release, whatever changed
    if args.beta and (shell or not ui):
        print("--beta ships a UI bundle only: " + (
            "these changes include shell files (src/, run_web.py, installer), which "
            "always go to everyone — ship them without --beta" if shell
            else "nothing under web/ changed"))
        return 1
    version = current_version()
    new_version = (args.version or bump_patch(version)) if shell else version

    print(f"changes: {len(files)} files  (ui={ui} shell={shell})")
    print(f"shell:   v{version}" + (f" -> v{new_version}" if shell else "  (unchanged)"))
    print(f"plan:    commit, push" + ((", deploy UI bundle to BETA players only" if args.beta
                                           else ", deploy UI bundle") if ui else "")
          + (", tag + trigger installer build" if shell and not args.no_tag else "")
          + (", rebuild .app" if shell and not args.no_app else ""))
    if args.dry_run:
        # preview the notes exactly as they'll land — never touches the webhook
        if ui:
            sys.path.insert(0, str(ROOT / "build"))
            from publish_bundle import as_bullets, split_message  # noqa: E402
            notes = as_bullets(split_message(strip_trailers(args.message)))
            print(f"\nin-app notes ({len(notes)} chars):\n{notes}")
        if args.beta:
            print("\ndiscord: not announced — a beta announces when you --promote it")
            return 0
        label = f"v{new_version}" if shell else "<bundle version>"
        posts = discord_messages(label, args.message)
        for i, body in enumerate(posts, 1):
            print(f"\ndiscord post {i}/{len(posts)} ({len(body)} chars):\n{body}")
        return 0

    if shell:
        set_version(new_version)

    run("git", "add", "-A")
    msg = args.message if not shell else f"v{new_version} — {args.message}"
    run("git", "commit", "-m", msg + CO_AUTHOR)
    run("git", "push", "origin", "main")
    print(f"committed + pushed: {msg.splitlines()[0]}")

    if shell and not args.no_tag:
        tag = f"v{new_version}"
        existing = run("git", "tag", "--list", tag).stdout.strip()
        if existing:
            print(f"tag {tag} already exists — skipping (push it manually to rebuild)")
        else:
            run("git", "tag", tag)
            run("git", "push", "origin", tag)
            print(f"tagged + pushed {tag} — release.yml is building the mac .app + "
                  f"Windows installer and will announce version.json to installed apps")

    bundle_label = None
    if ui:
        # the uploader needs `requests`: use the project venv's python when it exists, so a
        # shell whose `python3` is some other interpreter (ServBay's) can't break the deploy
        venv_py = ROOT / "venv" / "bin" / "python"
        py = str(venv_py) if venv_py.exists() else sys.executable
        # this ship's own notes for the in-app update chip — the git-log fallback
        # mixed in earlier commits and never split on '; '
        cmd = [py, "build/publish_bundle.py", "--deploy", "--notes", args.message]
        if args.beta:
            cmd.append("--beta")
        r = run(*cmd, check=False)
        tail = [l for l in (r.stdout + r.stderr).splitlines() if "DEPLOYED" in l or "•" in l]
        print("\n".join(tail) if tail else "bundle deploy FAILED:\n" + r.stdout + r.stderr)
        if "DEPLOYED" not in r.stdout:
            return 1
        m = re.search(r"/bundles/([\d.]+)\.zip", r.stdout)  # 2026.07.13.1
        bundle_label = m.group(1) if m else None

    if shell and not args.no_app:
        print("rebuilding .app …")
        r = run("bash", "build/build_mac.sh", check=False)
        print(r.stdout.splitlines()[-1] if r.returncode == 0
              else "app build FAILED:\n" + r.stdout + r.stderr)
        if r.returncode != 0:
            return 1
        print("note: shell users need the new .app (version.json release "
              "once that channel is live)")

    # Announce to Discord — shell ship reads as the app version, a UI-only ship
    # as the bundle stamp. Best-effort; a failure here never fails the ship.
    if args.beta:
        print(f"beta: not announced — when it's ready for everyone: "
              f"build/ship.py --promote {bundle_label or '<bundle version>'}")
    elif not args.no_announce:
        label = f"v{new_version}" if shell else (bundle_label or f"v{version} (UI update)")
        announce_discord(label, args.message)
    return 0


def promote(args) -> int:
    """--promote: a beta bundle goes live for everyone, then its stored notes are
    announced exactly like a normal UI ship. Nothing is committed."""
    v = args.promote
    if not re.fullmatch(r"\d+(\.\d+){1,4}", v):
        print(f"--promote {v!r} isn't a bundle version (e.g. 2026.12.14.1)")
        return 1
    print(f"plan:    promote beta bundle {v} to everyone"
          + ("" if args.no_announce else ", announce its notes"))
    if args.dry_run:
        return 0
    venv_py = ROOT / "venv" / "bin" / "python"
    py = str(venv_py) if venv_py.exists() else sys.executable
    r = run(py, "build/publish_bundle.py", "--promote", v, check=False)
    out = r.stdout + r.stderr
    if "PROMOTED" not in r.stdout:
        print("promote FAILED:\n" + out)
        return 1
    print(next(l for l in r.stdout.splitlines() if "PROMOTED" in l))
    # the stored notes come back as '  • a' lines under 'notes:'
    lines = r.stdout.split("\nnotes:\n", 1)[1].splitlines() if "\nnotes:\n" in r.stdout else []
    notes = "\n".join(re.sub(r"^\s*•\s*", "", l).strip() for l in lines if l.strip())
    if args.no_announce:
        return 0
    if not notes:
        print("discord: the release had no notes — not announced")
        return 0
    announce_discord(v, args.message or notes)
    return 0


if __name__ == "__main__":
    sys.exit(main())
