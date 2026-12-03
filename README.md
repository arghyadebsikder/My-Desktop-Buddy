# Sidekick (My Desktop Buddy)

A personal all-in-one helper for Windows 11. It lives on the taskbar, starts with Windows and grows one module at a time.

| Module | Folder | What it does |
| --- | --- | --- |
| Water | `src/modules/water` | A drop on the taskbar that drains until your next glass, a Dynamic-Island-style reminder, a frozen and blurred focus break while you drink, a daily goal and a 7-day history. |
| Claude usage | `src/modules/claude-usage` | Your Claude plan usage and reset times on the taskbar, with a detailed hover popup, charts and reset reminders. |

## Folder layout

```
My Desktop Buddy\
├─ app\                 the built app, ready to run (Sidekick.exe). Not in git (about 360 MB).
├─ src\                 the source code
│  ├─ main.js           app entry: single instance, auto-start, core settings
│  ├─ core\             tray, settings window, taskbar widget layout, JSON storage
│  └─ modules\          one folder per feature (water, claude-usage)
├─ package.json         dependencies and build config
└─ README.md            this file
```

## Install and first run

You don't need an installer. The app runs straight from the `app` folder.

1. Open `My Desktop Buddy\app` and double-click **Sidekick.exe**.
2. The first time, Windows may show a blue **"Windows protected your PC"** (SmartScreen) box. That's because the app isn't code-signed, not because something is wrong. Click **More info**, then **Run anyway**. Windows remembers this for this exe.
3. The widgets appear on the left side of the taskbar, and a Sidekick icon appears in the tray (the `^` area by the clock).

Optional: right-click `Sidekick.exe` and choose **Pin to Start**, or **Show more options > Send to > Desktop (create shortcut)**, if you want a shortcut.

Don't move or rename the `app` folder while Sidekick is running. If you do move it, see "Auto-start" below.

## Auto-start

Sidekick starts by itself when you sign in to Windows (hidden, straight to the taskbar). It's on by default.

- Turn it on or off in **Settings > General > Start Sidekick when I sign in to Windows**. You can also turn it off in **Task Manager > Startup apps**.
- Every time Sidekick starts, it saves its own exe path to the Windows startup list. So if you ever move the folder, quit Sidekick, start the exe from its new place once, and auto-start follows it.

## Everyday use

**Tray icon** (right-click): drink now, log a glass, pause water reminders, show or refresh Claude usage, Settings, Restart, Quit.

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

## Settings

Open Settings from the tray icon, or by starting `Sidekick.exe` again while it's already running. There's one tab per module.

- **General**: auto-start, widget colors (match the taskbar, dark or light), distance from the left edge, space between widgets, taskbar position (auto, top or bottom) and height, keep widgets above the taskbar, hide widgets in fullscreen apps and games.
- **Water**: reminder interval, snooze lengths, button text, nudges, drip sound, focus break (on/off, wait time, blur, dim), daily goal and glass size, active hours, hold reminders while you're away or in a fullscreen app, secret tap count, a test button and "undo last glass".
- **Claude usage**: data source, claude.ai sign-in or session key, Claude Code folder, refresh interval, what the widget shows, reset reminders and warning levels, and a link to the official usage page.

Your settings and history are saved in `%APPDATA%\Sidekick\settings.json` and `state.json`, not in this folder, so updating or moving the app keeps them.

## Where the Claude usage numbers come from

Anthropic has no public API for plan limits. Sidekick uses the same endpoints that Claude Code's `/usage` command and claude.ai's Settings > Usage page use. They're undocumented, so they could change.

1. **Claude Code login** (automatic): reads the token in `%USERPROFILE%\.claude\.credentials.json` and asks `api.anthropic.com/api/oauth/usage`. Sidekick only reads that token and never refreshes or rewrites it. If it has expired, run Claude Code once and Sidekick picks up the new one.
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

To rebuild the `app` folder after changing the code:

1. Quit Sidekick from the tray icon.
2. Run `npx electron-builder --win dir --x64`. The result is in `dist\win-unpacked\`.
3. Replace the contents of `app\` with the contents of `dist\win-unpacked\`.
4. Start `app\Sidekick.exe` again.

`npm run dist` builds a one-click installer in `dist\` instead, if you'd rather install it like a normal app.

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

`ctx` (see `src/core/modules.js`): `settings`, `state`, `createWidget`, `createWindow`, `ipc.handle/on`, `send`, `broadcast`, `tray.addItems`, `taskbar.getRect`, `openSettings`, `theme`, `log`.
Settings field types: `boolean`, `number`, `text`, `password`, `time`, `select`, `section`, `action`.

The module is picked up automatically: its widget goes on the taskbar and its tab appears in Settings.

## Uninstall

1. In Settings > General, turn off auto-start. Then quit Sidekick from the tray icon.
2. Delete the `app` folder (or the whole `My Desktop Buddy` folder).
3. To also remove your settings and water history, delete `%APPDATA%\Sidekick`.
