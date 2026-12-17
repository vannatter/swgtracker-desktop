#!/usr/bin/env bash
# Run the desktop app from any git branch, side by side with your normal dev client,
# without touching main or your own config.
#
#   build/run_branch.sh <branch> [--site prod|local|<website-branch>] [--fresh] [run_web args…]
#   build/run_branch.sh <branch> --stop        stop what this script started for <branch>
#   build/run_branch.sh --list                 branches with a test client set up
#
#   --site prod (default)   the real swgtracker.com
#   --site local            https://swgtracker.local (ServBay, your website checkout as it is)
#   --site <branch>         that branch of the WEBSITE repo, served from its own worktree
#                           at http://swgtracker.local:<port> (no ServBay changes needed)
#   --fresh                 wipe this branch's test data and start again from your config
#   anything else           passed to run_web.py (--page settings, --maximized, --control FILE…)
#
# What it sets up, all outside the main checkouts:
#   app code   ~/workspace/swgtrackerdesktop-<branch>   (git worktree; reused if the branch
#                                                        is already checked out somewhere)
#   site code  ~/workspace/swgtracker-wt-<branch>       (same, for --site <branch>; config.php,
#                                                        exports/, uploads/, wardrobe/ linked in)
#   test data  ~/.swgtracker-branches/<branch>/         (config.json copied from this checkout
#                                                        on first run — your API key comes along —
#                                                        then the branch's own DBs, logs, storage)
#   UI port    its own per branch (SWGT_UI_PORT), so its saved layout never mixes with yours;
#              a branch older than that support just uses the usual dev port.
#
# Example — the multi-server work against the multi-server website on Legends:
#   build/run_branch.sh multi-server --site multi-server --page settings
set -euo pipefail

# works from any checkout of this repo (main or a branch worktree): the venv, your
# config.json and the worktree list always come from the main checkout
HERE="$(cd "$(dirname "$0")" && pwd)"
DESK="$(cd "$(git -C "$HERE" rev-parse --path-format=absolute --git-common-dir)/.." && pwd)"
SITE_MAIN="${SWGT_SITE_REPO:-$HOME/workspace/swgtracker}"
WS="$(dirname "$DESK")"
ROOT_DATA="$HOME/.swgtracker-branches"
PY="$DESK/venv/bin/python"

die() { echo "run_branch: $*" >&2; exit 1; }
slugify() { printf '%s' "$1" | tr '/ ' '--' | tr -cd 'A-Za-z0-9._-'; }
alive() { [ -f "$1" ] && kill -0 "$(cat "$1")" 2>/dev/null; }
# the app restarts itself (switching game server, applying an update) as a new process
# running <worktree>/run_web.py, so it's found by that path rather than a pid file
app_pids() { [ -n "${1:-}" ] && pgrep -f "$1/run_web.py" || true; }
# php -S with workers forks children that outlive their parent, so the website is
# found by its port too
site_pids() { local port; port="$(cat "$1/site.port" 2>/dev/null)"; [ -n "$port" ] && pgrep -f "php -S 127.0.0.1:$port " || true; }

# where <branch> is checked out in <repo>, if anywhere
worktree_of() {
  git -C "$1" worktree list --porcelain | awk -v b="refs/heads/$2" '
    /^worktree /{w=substr($0,10)} $0=="branch " b {print w; exit}'
}

# check <branch> out of <repo> into <path> unless it already is somewhere; echo the path
ensure_worktree() {
  local repo="$1" branch="$2" path="$3" at
  at="$(worktree_of "$repo" "$branch")"
  if [ -n "$at" ]; then echo "$at"; return; fi
  if git -C "$repo" show-ref --verify --quiet "refs/heads/$branch"; then
    git -C "$repo" worktree add -q "$path" "$branch" >&2
  elif git -C "$repo" show-ref --verify --quiet "refs/remotes/origin/$branch"; then
    git -C "$repo" worktree add -q --track -b "$branch" "$path" "origin/$branch" >&2
  else
    die "no branch '$branch' in $repo (git fetch first if it's only on GitHub)"
  fi
  echo "$path"
}

if [ "${1:-}" = "--list" ]; then
  [ -d "$ROOT_DATA" ] || { echo "no branch clients yet"; exit 0; }
  for d in "$ROOT_DATA"/*/; do
    b="$(basename "$d")"; st="stopped"
    p="$(app_pids "$(cat "$d/app.dir" 2>/dev/null)" | tr '\n' ' ')"
    [ -n "$p" ] && st="running (pid $p)"
    site=""; [ -n "$(site_pids "$d")" ] && site=", website on :$(cat "$d/site.port")"
    echo "$b — $st$site"
  done
  exit 0
fi

BRANCH="${1:-}"; [ -n "$BRANCH" ] && [ "${BRANCH#-}" = "$BRANCH" ] || die "usage: build/run_branch.sh <branch> [--site prod|local|<website-branch>] [--fresh] [--stop]"
shift
SLUG="$(slugify "$BRANCH")"
DATA="$ROOT_DATA/$SLUG"

SITE="prod"; FRESH=0; STOP=0; PASS=()
while [ $# -gt 0 ]; do
  case "$1" in
    --site) SITE="${2:-}"; [ -n "$SITE" ] || die "--site needs prod, local or a website branch"; shift 2 ;;
    --site=*) SITE="${1#--site=}"; shift ;;
    --fresh) FRESH=1; shift ;;
    --stop) STOP=1; shift ;;
    *) PASS+=("$1"); shift ;;
  esac
done

[ "$(worktree_of "$DESK" "$BRANCH")" = "$DESK" ] && die "'$BRANCH' is what this checkout is on — run it the usual way (/client)"

stop_app() {
  local p; p="$(app_pids "$(cat "$DATA/app.dir" 2>/dev/null)")"
  [ -n "$p" ] || return 0
  kill $p && echo "stopped the $BRANCH app"; sleep 1
}
stop_site() {
  local p; p="$(site_pids "$DATA")"
  [ -n "$p" ] || return 0
  kill $p && echo "stopped the $BRANCH website"; sleep 1
}

if [ "$STOP" = 1 ]; then stop_app; stop_site; exit 0; fi
[ -x "$PY" ] || die "no venv at $DESK/venv"

stop_app   # one client per branch: a second launch replaces the first
[ "$FRESH" = 1 ] && { stop_site; rm -rf "$DATA"; }
mkdir -p "$DATA"

APP_DIR="$(ensure_worktree "$DESK" "$BRANCH" "$WS/swgtrackerdesktop-$SLUG")"
echo "$APP_DIR" > "$DATA/app.dir"
if [ ! -f "$DATA/config.json" ] && [ -f "$DESK/config.json" ]; then
  cp "$DESK/config.json" "$DATA/config.json"
fi

# steady UI port per branch: blocks of 1000 from 43000 leave room for a branch's
# per-game-server ports (base + up to ~900) and never meet the 42001/42011 clients
H="$(printf '%s' "$SLUG" | cksum | cut -d' ' -f1)"
export SWGT_UI_PORT=$((43000 + (H % 20) * 1000))
export SWGT_DATA_DIR="$DATA"
unset SWGT_SITE_BASE REQUESTS_CA_BUNDLE

case "$SITE" in
  prod) SITE_DESC="swgtracker.com (prod)" ;;
  local)
    # requests doesn't read the macOS keychain: trust ServBay's local CA explicitly
    cat "$("$PY" -c 'import certifi; print(certifi.where())')" \
        /Applications/ServBay/ssl/private/ServBay-Private-CA-ECC-Root.crt \
        /Applications/ServBay/ssl/private/ServBay-Private-CA-ECC-Intermediate.crt > "$DATA/ca_bundle.pem"
    export SWGT_SITE_BASE="https://swgtracker.local" REQUESTS_CA_BUNDLE="$DATA/ca_bundle.pem"
    SITE_DESC="https://swgtracker.local (your website checkout)" ;;
  *)
    SITE_DIR="$(ensure_worktree "$SITE_MAIN" "$SITE" "$WS/swgtracker-wt-$(slugify "$SITE")")"
    for f in config.php exports uploads wardrobe; do   # gitignored, so a worktree lacks them
      [ -e "$SITE_MAIN/$f" ] && [ ! -e "$SITE_DIR/$f" ] && ln -s "$SITE_MAIN/$f" "$SITE_DIR/$f"
    done
    mkdir -p "$SITE_DIR/cache"
    PORT=$((SWGT_UI_PORT - 35000))   # 8000–27000, steady per app branch
    SITE_KEY="$SITE_DIR $HERE"   # restart it if the site or this launcher (its router) moved
    if [ -z "$(site_pids "$DATA")" ] || [ "$(cat "$DATA/site.dir" 2>/dev/null)" != "$SITE_KEY" ]; then
      stop_site
      # the site only honours the app's server pick on a swgtracker.local host, so the
      # app calls http://swgtracker.local:PORT (run_web pins .local hosts to 127.0.0.1)
      PHP_CLI_SERVER_WORKERS=8 nohup php -S "127.0.0.1:$PORT" -t "$SITE_DIR" "$HERE/branch_router.php" \
        > "$DATA/site.log" 2>&1 &
      echo "$PORT" > "$DATA/site.port"; echo "$SITE_KEY" > "$DATA/site.dir"
      sleep 1
      [ -n "$(site_pids "$DATA")" ] || die "the website didn't start — see $DATA/site.log"
    fi
    export SWGT_SITE_BASE="http://swgtracker.local:$PORT"
    SITE_DESC="website branch '$SITE' at $SWGT_SITE_BASE ($SITE_DIR)" ;;
esac

cd "$APP_DIR"
nohup "$PY" "$APP_DIR/run_web.py" ${PASS[@]+"${PASS[@]}"} > "$DATA/launch.log" 2>&1 &
disown 2>/dev/null || true

echo "app      $BRANCH @ $(git -C "$APP_DIR" log --oneline -1 | cut -c1-70)"
echo "         $APP_DIR"
echo "site     $SITE_DESC"
echo "data     $DATA"
echo "log      $DATA/swg_tracker_desktop.log"
echo "stop     build/run_branch.sh $BRANCH --stop"
