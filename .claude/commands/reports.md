---
description: Triage the in-app problem reports (Help › Report a problem) — check each against the code, say what's fixed, and close the fixed ones with Dustin's OK
allowed-tools: Bash(venv/bin/python build/bug_reports.py *)
---

Work the desktop app's problem reports (admin page: https://swgtracker.com/admin/bug_reports.php)
with Dustin. Everything goes through `build/bug_reports.py` (admin key from
config.json, never printed) — always invoke it in exactly that form, one command
per call.

Optional argument: `$ARGUMENTS` — a report number to focus on (e.g. `/reports 3`).
With no argument, triage every open report.

## Triage

1. **Pull the list:** `venv/bin/python build/bug_reports.py --list`
2. **Read each one in full:** `venv/bin/python build/bug_reports.py --show N`
   (`--log 20000` for more of the log tail). The app-errors and failed-requests
   sections are usually the lead; plain connection errors/timeouts in the log are noise.
   Note the bundle version — anything fixed in a later bundle may already be resolved.
3. **Check it against the code and history before judging.**
   `git log -i --grep=<reporter>` and the release notes show what's shipped (fixes
   credit the reporter). Reproduce on the live site or in the dev client where you can.
   The local DB is an older prod copy — don't conclude "can't reproduce" from it alone.
4. **Report back as a table:** #, who, one-line problem, status — **Fixed** (which
   ship), **Not fixed** (the cause if found), or **Needs info** (what to ask the
   player). Then recommend which to fix next.
5. **Ask before closing anything.** Closing notifies nobody, but get Dustin's OK:
   `venv/bin/python build/bug_reports.py --close N` (`--reopen N` to undo).

## When shipping

A ship that fixes a report credits the reporter in the release notes
("(reported by Name)"). After the ship lands, offer to close those reports.
