# Claude usage module

Taskbar widget (order 20, right of the water reminder) plus a hover popup.

## What it shows

**Widget**
- Ring with how much of the 5-hour limit you've used, colored green, then amber at 60%, then red at 85%.
- Countdown to the next reset.
- Small weekly bar.
- Orange dot while a Claude Code session is running.

**Popup** (hover to peek; click the widget or anything inside the popup to keep it open; Esc closes it)
- A dial with two rings. The outer ring is how much you've used. The inner ring is how much of the 5-hour window has passed, so you can see whether you're ahead of the clock.
- A pace line, such as "At this pace you'll hit the limit around 3:40 PM".
- Weekly limits for all models, Sonnet, and Opus, each with a tick showing how much of the week has passed.
- Extra usage spend, if it's turned on.
- Three charts:
  - Limit history for the last 24 hours (5-hour and weekly %).
  - Claude Code tokens per hour over the last 24 hours.
  - Claude Code tokens per day over the last 7 days.
- Claude Code sessions right now: the project, its latest prompt, the model, tokens used, and whether it's running, paused or idle. Double-click a session to open its folder.

**Reminders** (Windows notifications)
- When the 5-hour limit resets.
- When the weekly limit resets.
- At 80% and 95% of a limit. You can change these levels.

Right-click the widget to open its Settings tab.

## Where the numbers come from

Anthropic has no public API for plan limits. This module uses the same endpoints that Claude Code's `/usage` and claude.ai's Settings > Usage page use. They are undocumented and could change.

1. **Claude Code login** (automatic): reads the token from `%USERPROFILE%\.claude\.credentials.json` and calls `GET https://api.anthropic.com/api/oauth/usage`. It never refreshes or rewrites that token. If the token has expired, run Claude Code once and the module picks up the new one.
2. **claude.ai sign-in** (fallback): Settings > Sign in opens a private claude.ai window inside the app, with its own cookie partition. You can also paste a `sessionKey` cookie. The module then calls `/api/organizations` and `/api/organizations/{id}/usage`.
3. **Local Claude Code logs** (`~/.claude/projects/**/*.jsonl`): used for the token charts, the running sessions, and an estimated 5-hour block when no live source works. These logs only cover Claude Code. Chats on claude.ai or in the desktop app aren't stored locally.

It polls every 5 minutes by default (2 minutes minimum) and backs off on HTTP 429. Opening the popup refreshes the numbers if they're more than 90 seconds old.

## Files

- `index.js`: module entry. Polling, reminders, popup placement and hover logic, sign-in.
- `lib/usage-api.js`: live limit endpoints.
- `lib/credentials.js`: reads the Claude Code token (read-only).
- `lib/local-logs.js`: incremental JSONL reader. Builds hourly and daily token buckets and the session list.
- `lib/insights.js`: limit history samples and the burn-rate projection.
- `ui/widget.*`, `ui/popup.*`, `ui/common.js`: renderers (no Node access, shared preload only).
