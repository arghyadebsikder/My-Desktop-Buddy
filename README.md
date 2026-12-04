# My Desktop Buddy

A personal all-in-one helper for Windows 11. It lives on the taskbar (or on the desktop, as desktop widgets), starts with Windows and grows one module at a time.

| Module | Folder | What it does |
| --- | --- | --- |
| Water | `src/modules/water` | A drop on the taskbar that drains until your next glass, a Dynamic-Island-style reminder, a frozen and blurred focus break while you drink, a daily goal and a 7-day history. |
| Claude usage | `src/modules/claude-usage` | Your Claude plan usage and reset times on the taskbar, with a detailed hover popup, charts and reset reminders. |
| Screen time | `src/modules/screen-time` | How long you really use the PC today (idle, locked and sleeping time never counts), which apps take the time, hour-by-hour, week, month and year charts, break and eye-rest reminders, an optional daily limit and a late-night nudge. |
| Planner | `src/modules/planner` | A to-do list and calendar in one: quizzes, presentations, assignments, exams and tasks with a deadline and as many reminders as you want for each (pop-up, Windows notification or both, before the deadline, on a day at a time, or at an exact moment, asking again until you answer), repeats, subtasks, a month and week calendar and a taskbar ring that counts down to the next deadline. |
| Internet speed | `src/modules/net-speed` | Live download and upload speed on the taskbar, a live chart, data usage by day, month and year (kept for up to 10 years), a monthly data plan tracker, alerts and a speed test. |

## Folder layout

```
My Desktop Buddy\
├─ src\                 the source code
│  ├─ main.js           app entry: single instance, auto-start, core settings, moving data over from Sidekick
│  ├─ core\             tray, settings window, taskbar and desktop widgets, JSON storage
│  └─ modules\          one folder per feature (water, claude-usage, net-speed, screen-time, planner)
├─ build\               the installer script (installer.nsi) and make-installer.sh
├─ dist\                build output, including My-Desktop-Buddy-Setup-<version>.exe. Not in git.
├─ package.json         dependencies and build config
└─ README.md            this file
```

## Install

1. Run **`dist\My-Desktop-Buddy-Setup-<version>.exe`**.
2. Windows may show a blue **"Windows protected your PC"** (SmartScreen) box, because the app isn't code-signed. Click **More info**, then **Run anyway**.
3. Click through the setup. It installs for your Windows account only (no admin needed) into `%LOCALAPPDATA%\Programs\My Desktop Buddy`, unless you pick another folder. It adds a Start menu entry and a desktop shortcut, sets the app to start with Windows, and lists it in **Settings > Apps > Installed apps** with an uninstaller.
4. Leave **Start My Desktop Buddy now** ticked on the last page. The widgets appear on the left side of the taskbar, and the app's icon appears in the tray (the `^` area by the clock).

To update, run a newer setup file. It closes the running app, replaces it and keeps your settings.

**Coming from Sidekick** (the app's old name): setup closes the old Sidekick if it's running and removes its startup entry. The first time My Desktop Buddy starts, it copies your settings, water log, usage history and claude.ai sign-in from `%APPDATA%\Sidekick` to `%APPDATA%\My Desktop Buddy`. The old folder stays as a backup; delete it once you're happy. The old portable `app\` folder isn't used anymore and can be deleted.

## Auto-start

My Desktop Buddy starts by itself when you sign in to Windows (hidden, straight to the taskbar). It's on by default.

- Turn it on or off in **Settings > General > Start My Desktop Buddy when I sign in to Windows**. You can also turn it off in **Task Manager > Startup apps**.
- Uninstalling removes the startup entry.

## Choose your features and where they live

Every module (Water reminder, Claude usage, Internet speed, Screen time) is a *feature*. In **Settings > General > Features** each one has:

- **An on/off switch.** A feature that's off doesn't run at all: no widget, no reminders, no notifications, no tray items, and its settings tab is hidden. Turning it back on starts it straight away, no restart needed. Your settings and history are kept while it's off.
- **Taskbar, Desktop or Both.** *Taskbar* puts the widget on the left of the taskbar, like before. *Desktop* turns it into a desktop widget: a small card that sits on your wallpaper. *Both* shows a small version on the taskbar (just the round icon, to save room) and the full widget on the desktop at the same time. Hovering or clicking either one opens the same details popup.
- **Round icons.** Every widget has a ring icon that fills clockwise from the top. Claude usage has two: the outer ring is the weekly limit and the inner ring the 5-hour limit, each with a small dot showing how far through its window the clock is. Water: a ring round the drop fills until the next reminder, and the drop itself shows today's progress toward your goal. Screen time: outer ring is today against your daily limit, inner ring is time since your last break. Internet speed: a ring that fills as the connection gets busy, plus an outer ring for your monthly data limit when you track one.

**Desktop widgets**
- They sit **behind** your normal windows, like a desktop gadget, so they never cover your work.
- They **stay visible when you show the desktop** (Win+D, or the corner of the taskbar). While the desktop itself is in front they come forward, and they drop back behind your windows as soon as you switch to an app.
- **Drag** one to move it. Its spot is saved and kept across restarts. New ones start in the top-right corner of the main screen. **Settings > General > Desktop widgets** can lock them in place or put them all back in the corner.
- Hover and click work the same as on the taskbar: hover to peek at the popup, click to keep it open. The popup opens below the widget (or above it, near the bottom of the screen).
- The water reminder's Dynamic Island still appears at the top-left of the taskbar, and the blurred focus break still covers every screen, wherever the drop lives.

**Resize and customize widgets**
- **Size**: in **Settings > General > Features**, press *Customize size and look* under a feature. The *Size* slider scales its widget from 50% to 125% on the taskbar (so many widgets fit in little space) and from 50% to 160% on the desktop. Everything inside scales with it, in every feature.
- **Ctrl + drag**: hold Ctrl and drag a widget sideways to resize it live, on the taskbar or the desktop. It snaps to steps of 5%, and the size is saved.
- **Icon only** (taskbar): hides the text and keeps just the icon or ring (Water reminder, Claude usage and Screen time), so the widget takes very little room.
- **Desktop look**: card or no background, light or dark text, your own card color, card opacity, rounded corners, thin outline, and a lock for just that widget. Four buttons move a widget to a screen corner.
- *Reset this widget's look* puts one feature back to the standard size and look. What each widget shows (for example the Claude usage line, the speed layout or the screen-time bar) is still set on that feature's own settings tab.

## Everyday use

**Tray icon** (right-click): drink now, log a glass, pause water reminders, show or refresh Claude usage, show screen time, pause screen time, show internet speed, run a speed test, Settings, Restart, Quit.

**Water**
- **Taskbar drop**: shows minutes until the next reminder and glasses today. Click it for today's panel (log a glass, remind me now, week chart, settings).
- **Reminder**: grows out of the drop. *I'll drink, like a good boy* starts the focus break. *In 5 min* and *In 10 min* snooze.
- **Focus break**: the screen freezes and blurs, the glass empties over 10 seconds, then *I have drunk water* unlocks. The next reminder comes 1 hour after that.
- **Secret pause menu**: tap empty space in the reminder or the panel 10 times in a row to pause for 30 min, 1 hour, 2 hours or a custom time.

**Claude usage**
- **Widget**: a ring for the 5-hour limit (green, then amber at 60%, red at 85%), a countdown to the next reset, a small weekly bar, and an orange dot while a Claude Code session is running.
- **Popup**: hover the widget to peek, click to keep it open, Esc to close. It shows a two-ring dial (used vs. time passed in the window), a pace line ("you'll hit the limit around 3:40 PM"), weekly limits for all models, Sonnet and Opus, extra usage spend, three charts (limit history, Claude Code tokens per hour and per day), and the Claude Code sessions running right now. Double-click a session to open its folder.
- **Reminders**: Windows notifications when the 5-hour or weekly limit resets, and at 80% and 95% of a limit.
- Right-click the widget to jump to its settings.

**Screen time**
- **Widget**: today's screen time (turns red once you pass your daily limit, if you set one) with a small bar underneath for the time since your last break, or for progress toward the daily limit. The dot on the monitor icon is green while you're being counted and grey when you're away, locked or asleep.
- **Popup**: hover the widget to peek, click to keep it open, Esc to close. Day, Week, Month and Year tabs with arrows to go back in time:
  - **Day**: the big total, how it compares with yesterday at the same time and your 7-day average, meters for the daily limit and the time since your last break, your longest stretch, how many stretches you had and when you started, an hour-by-hour chart, the apps that took the time (with their icons) and a few plain-language tips and trends.
  - **Week / Month / Year**: a bar chart per day (per month for the year) with your average line and daily limit line (days over the limit turn red), total, daily average with the change against the previous period, busiest and quietest day, how many days stayed within the limit, and the apps for the period. Click a bar to open that day.
- **Counting**: time counts only while you use the PC. After 5 minutes (adjustable) without a key press or mouse move you count as away, a locked or sleeping PC never counts, and a video or fullscreen app keeps counting for up to 90 minutes without input. Only the program name (like `chrome.exe`) is saved, never window titles, sites or what you type.
- **Reminders** (Windows notifications): a break reminder after 60 minutes without a 5-minute break (then again every 15 minutes), an optional 20-20-20 eye rest every 20 minutes, an optional daily limit with a warning at 80% and again at 100%, and an optional "still up late" nudge after a time you choose.
- **Pause**: the pause button in the popup, or the tray menu (30 minutes, 1 hour, 2 hours or until you resume).

**Planner**
- **Widget**: the outer ring fills clockwise from the top as the next deadline gets closer (full = it is due; amber under 24 hours, red under 1 hour), the inner ring shows how much of today's list is done, and the number in the middle is what is still open today. Text: the next deadline and how long is left, or "N overdue" in red. A small dot appears while a reminder waits for your answer. Icon only (taskbar) keeps just the ring.
- **Hover** the widget for today's agenda (overdue, today, tomorrow, next 7 days, later) with check circles, and a quick add box. **Click** it to open the planner window. **Ctrl + Alt + P** adds from anywhere.
- **Quick add** understands plain sentences: "Physics quiz friday 3pm !!", "submit report in 3 days #uni", "gym every monday 6:30pm", "presentation dec 12", "call mom tomorrow at 9am". Words like quiz, exam, presentation, assignment and meeting set the type; `!`, `!!`, `!!!` (or `!high`) set the priority; `#word` adds a tag. What it understood is shown as chips before you press Enter. *Details* (or Ctrl + Enter) opens the full form with it filled in.
- **Planner window**: Today, Upcoming, Calendar (month and week, drag an item to another day), Done and Trash, with filters by type and tag and a search box. Keys: N new item, / search, T today, Esc closes the editor.
- **Items**: type (task, quiz, exam, presentation, assignment, project, meeting, event, other), a deadline date and optional time (all day = due at the end of the day), optional length, repeat (daily, weekly on chosen days, monthly, yearly, every N, until a date), priority, notes, subtasks and tags. Ticking off a repeating item moves it to its next date by itself. Tick-offs have an Undo.
- **Reminders** (as many as you like per item, each with its own style): *Before the deadline* (0 to 999 minutes, hours, days or weeks), *Day + time* ("1 day before at 9:00 AM", "on the day at 8:00"), or an *Exact time*. Each one is a **pop-up** (a card with Done, Snooze, Open), a **Windows notification**, or **both**, and can **ask again every N minutes until you answer**. Snooze offers 5 min to 3 hours, this evening and tomorrow 9 AM. New items start from a set you choose in settings (None, Basic, Standard, Thorough), and you can apply any set to an item with one click. A reminder that was missed while the app or PC was off shows once when it is back. During a fullscreen app, a presentation or a locked screen you get a notification instead of a pop-up; optional quiet hours turn pop-ups into silent notifications.
- **Export**: a calendar file (.ics, with reminders and repeats) for Google Calendar or Outlook, or a CSV spreadsheet.
- **Safe**: saved in `planner.json` with the same safe saving and backups as everything else. *Delete* only moves an item to the Trash; nothing is erased until you choose Delete forever. Finished items stay in Done.

**Internet speed**
- **Widget**: download (↓) and upload (↑) speed, updated every second, with a faint mini graph of the last 40 readings behind the numbers. Speeds below 1 KB/s are dimmed so you can tell at a glance when nothing is moving.
- **Popup**: hover the widget to peek, click to keep it open, Esc to close. It has three views:
  - **Live**: the current speed and the peak since My Desktop Buddy started, a speed chart for the last 1 minute, 5 minutes or 1 hour (hover it to read any moment), data used today and since My Desktop Buddy started, and your connection (adapter, Wi-Fi or Ethernet, link speed, IP address, MAC).
  - **Usage**: bar charts of data used per hour (Day), per day (Month), per month (Year) and per year (10 years), with arrows to go back in time. Hover a bar for exact numbers, click a month or year bar to zoom in. Below it: your data plan (if you set one), and totals for today, yesterday, this week, this month, last month and this year, plus your daily average, busiest day and all-time total.
  - **Speed test**: measures download, upload, ping and jitter against Cloudflare's speed servers (20 to 35 seconds) and keeps your past results. Stop cancels it.
- **Alerts** (Windows notifications): when you reach your warning level and 100% of a monthly data limit, when today's usage passes an amount you choose, and, if you turn it on, when the internet disconnects and comes back.
- Usage is counted only while My Desktop Buddy is running. Hour-by-hour detail is kept for 7 days, daily totals for up to 10 years.

## Settings

Open Settings from the tray icon, or by starting My Desktop Buddy again (Start menu or desktop shortcut) while it's already running. There's one tab per module.

- **General**: which features are on and whether each one lives on the taskbar or the desktop, auto-start, locking and resetting desktop widget positions, widget colors (match the taskbar, dark or light), distance from the left edge, space between widgets, taskbar position (auto, top or bottom) and height, keep widgets above the taskbar, hide widgets in fullscreen apps and games.
- **Water reminder**: reminder interval, snooze lengths, button text, nudges, drip sound, focus break (on/off, wait time, blur, dim), daily goal and glass size, active hours, hold reminders while you're away or in a fullscreen app, secret tap count, a test button and "undo last glass".
- **Claude usage**: data source, claude.ai sign-in or session key, Claude Code folder, refresh interval, what the widget shows, reset reminders and warning levels, and a link to the official usage page.
- **Screen time**: how long of being away stops the count, fullscreen counting, when the day starts (midnight, or later if you work past midnight), recording and ignoring apps, what the widget's small bar shows, break and eye-rest reminders, the daily limit, the late-night nudge, week start, how long to keep history (1 to 10 years), pause, export to CSV and delete history.
- **Planner**: the reminders a new item starts with, where pop-ups appear, notification sound, the Snooze button length, quiet hours, the Ctrl + Alt + P shortcut, what the widget text shows, how long the outer ring takes to fill, week start, export (.ics or CSV), open the data folder, move finished items to the trash and delete everything.
- **Internet speed**: which network adapter to measure (Automatic, all adapters including VPN, or one adapter you pick), units (bytes or bits, 1000 or 1024, automatic or fixed KB/MB/GB, decimal places), how often it updates (every 0.5 to 5 seconds) and how much it smooths the numbers, the widget's layout (download above upload, side by side, download only, upload only or combined), labels, colors for download and upload, mini graph, text size and dim level, a monthly data limit with billing day and warning level, usage alerts, the first day of the week, how many years of history to keep (1 to 10), export to CSV, delete history, and a speed test button.

Your settings and history are saved in `%APPDATA%\My Desktop Buddy\settings.json` and `state.json`, and internet usage in `net-usage.json` (with a daily backup, `net-usage.json.bak`), and screen time in `screen-time.json` and `planner.json` (each with a daily backup too). None of it is in this folder, so updating or moving the app keeps them.

## How the internet speed is measured

My Desktop Buddy reads the byte counters Windows keeps for every network adapter (the `GetIfTable2` API, the same numbers Task Manager uses) and works out the speed from how much they grew since the last reading. Nothing is sent anywhere, and it doesn't slow your connection. If that API can't be used, it falls back to a small background PowerShell process that reads the same counters.

"Automatic" adds up your physical adapters (Wi-Fi, Ethernet, mobile broadband) and leaves out VPN and virtual adapters, because a VPN carries the same traffic a second time. If you want to measure only one adapter, pick it in Settings > Internet speed.

The speed test is the only part that uses the internet, and only when you press the button. It downloads and uploads test data from `speed.cloudflare.com`, which can be 100 to 600 MB on a fast line.

How the test keeps its numbers honest:
- It opens several separate connections at once (6 for download, 4 for upload), because a single connection often can't fill a fast line.
- It ignores the first 2 seconds of each direction, while the connection is still speeding up, and then averages the steady part. It runs longer (up to 15 seconds each way) if the speed hasn't settled.
- It looks at the steady part second by second. If the line drops out or the server stalls, it tells you the test failed instead of showing a number that doesn't mean anything.
- If the adapter you're measuring carried the test, the result can't be higher than what that adapter's own counters recorded.
- A request that goes quiet for 4 seconds is dropped and retried, and if Cloudflare refuses (it rate-limits after many tests in a row) you get a clear message.

## Where the Claude usage numbers come from

Anthropic has no public API for plan limits. My Desktop Buddy uses the same endpoints that Claude Code's `/usage` command and claude.ai's Settings > Usage page use. They're undocumented, so they could change.

1. **Claude Code login** (automatic): reads the token in `%USERPROFILE%\.claude\.credentials.json` and asks `api.anthropic.com/api/oauth/usage`. My Desktop Buddy only reads that token and never refreshes or rewrites it. If it has expired, run Claude Code once and My Desktop Buddy picks up the new one.
2. **claude.ai sign-in** (fallback, if you don't use Claude Code on this PC): Settings > Claude usage > Sign in opens a private claude.ai window inside the app. You can paste your `sessionKey` cookie instead. It's stored only on this PC.
3. **Local Claude Code logs** (`%USERPROFILE%\.claude\projects\**\*.jsonl`): used for the token charts, the running sessions list, and an estimate when no live source works. These logs only cover Claude Code, not chats on claude.ai or in the Claude desktop app.

It refreshes every 5 minutes by default (2 minutes at the fastest) and slows down if Anthropic rate-limits it. Opening the popup refreshes the numbers if they're more than 90 seconds old.

## Build from source

You need [Node.js](https://nodejs.org) (LTS) on Windows.

```
cd "My Desktop Buddy"
npm install
npm start          # run from source
npm run dev        # same, and logs renderer console output to the terminal
```

Auto-start is never registered while running from source, only from the built app.

To build the installer:

- **On Windows:** `npm run dist`. electron-builder makes `dist\My-Desktop-Buddy-Setup-<version>.exe` with its own NSIS setup.
- **On Linux or macOS** (no Wine needed): `npm run dist:linux`. It runs `build/make-installer.sh`, which builds the app with electron-builder and wraps it with `build/installer.nsi` using the NSIS compiler electron-builder downloads. Before the first run, also do `npm install --no-save --force @koromix/koffi-win32-x64@3.4.0` so the Windows part of koffi is included.

Bump `version` in `package.json` for each release so the installed version shows correctly in Installed apps.

## Adding a module

Create `src/modules/<id>/index.js`:

```js
module.exports = {
  id: 'my-thing', name: 'My thing', order: 30,      // order = left-to-right position on the taskbar
  defaults: { enabled: true },
  settingsSchema: [ { type: 'section', label: 'Basics' }, { key: 'enabled', type: 'boolean', label: 'Turn it on' } ],
  init(ctx) {
    const w = ctx.createWidget({ width: 80, html: require('path').join(__dirname, 'widget.html') });
    ctx.ipc.handle('hello', () => 'hi');           // renderer: window.app.invoke('my-thing:hello')
  },
};
```

`ctx` (see `src/core/modules.js`): `settings`, `state`, `createWidget`, `createWindow`, `ipc.handle/on`, `send`, `broadcast`, `tray.addItems`, `taskbar.getRect`, `taskbar.startX`, `openSettings`, `theme`, `onTheme`, `log`.

The widget handle from `createWidget` has `setWidth`, `show`, `hide`, `bounds`, `onHover`, `onClick` (use these instead of DOM mouse events: the taskbar can swallow them), and for desktop widgets `place()` (`'taskbar'` or `'desktop'`), `onPlace(fn)`, `onDrag(fn)` (close your popups on `'start'`) and `popupBounds(width, height)`, which tells you where to put a popup for either placement. Give the module a one-line `description` for the Features list.

Clean up in `dispose()`: clear your timers and remove listeners you added to Electron objects yourself (like `powerMonitor`). Core removes everything registered through `ctx` (IPC handlers, settings and theme listeners, tray items, windows), so a feature can be turned off and on again without a restart.
Settings field types: `boolean`, `number`, `text`, `password`, `time`, `select`, `color`, `section`, `action`. A `select` can add `optionsFrom: '<handler>'` to fill its list when Settings opens, from `ctx.ipc.handle('<handler>', ...)` returning `[{ value, label }]`.

The module is picked up automatically: it shows up in Settings > General > Features (on, on the taskbar, by default), its widget goes on the taskbar and its tab appears in Settings.

## Your data and how it stays safe

Everything the app remembers lives in `%APPDATA%\My Desktop Buddy`, never in the install folder: `settings.json`, `state.json` (water log, Claude usage state), `net-usage.json`, `screen-time.json`, `planner.json` and `claude-usage-history.json`. Nothing is ever deleted unless you delete it: histories are kept **forever** by default (Settings has a "Keep history for" choice per feature), and the water log is never trimmed.

- **Saved to disk safely.** Every file is written to a `.tmp` file, flushed to the disk, then moved into place, so a power cut can never leave a half-written file. The previous good copy is kept as `<file>.bak` (refreshed every 10 minutes) and as a daily snapshot in `backups\auto\<day>\` (30 days).
- **Self-healing.** If a file is missing or unreadable at start-up, the newest good copy is restored automatically, and the broken file is kept as `<file>.corrupt-<time>` instead of being overwritten. What happened is logged in `data-safety.log`.
- **Saved at the right moments.** Every few seconds while running, and straight away when Windows shuts down, restarts or signs out, when the PC locks or goes to sleep, when you quit or restart from the tray, and when the installer asks the app to close (`"My Desktop Buddy.exe" --quit`).
- **Updates never touch it.** Setup copies your `.json` files to `backups\pre-install-<date>-v<version>\` first (the last 20 are kept). Uninstalling keeps your data unless you answer Yes to the question at the end (a silent uninstall always keeps it).
- **Settings > General > Your data** opens the folder and makes an extra copy (`backups\manual-<time>\`) on demand. Deleting a history from its own settings page also deletes that history's backup copies.

To restore by hand: close the app, copy a file from `backups\...` over the one in `%APPDATA%\My Desktop Buddy`, and start the app again.

## Uninstall

1. Open **Settings > Apps > Installed apps**, find **My Desktop Buddy**, and choose **Uninstall**. This closes the app and removes it, its shortcuts and its startup entry.
2. Your settings and history stay in `%APPDATA%\My Desktop Buddy` in case you reinstall (the uninstaller asks whether to delete them too; the default is No). Delete that folder (and `%APPDATA%\Sidekick`, if it's still there) to remove them too.
