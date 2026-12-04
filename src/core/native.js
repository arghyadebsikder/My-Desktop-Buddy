// Optional Win32 helpers through koffi. Everything degrades gracefully if unavailable.
// Every function is bound on its own: one that cannot be bound is reported in status() and the others still work.
let api = null;
let loadError = '';
const bindErrors = [];
if (process.platform === 'win32') {
  try {
    const koffi = require('koffi');
    const user32 = koffi.load('user32.dll');
    const shell32 = koffi.load('shell32.dll');
    koffi.struct('RECT', { left: 'long', top: 'long', right: 'long', bottom: 'long' });
    koffi.struct('SK_POINT', { x: 'long', y: 'long' });
    koffi.pointer('HANDLE', koffi.opaque());
    const bind = (lib, name, proto) => {
      try { return lib.func(proto); }
      catch (e) { bindErrors.push(`${name}: ${e.message}`); return () => { throw new Error(`${name} is not available`); }; }
    };
    const u = (name, proto) => bind(user32, name, proto);
    api = {
      FindWindowW: u('FindWindowW', 'HANDLE __stdcall FindWindowW(const char16_t *cls, const char16_t *name)'),
      FindWindowI: u('FindWindowI', 'intptr_t __stdcall FindWindowW(const char16_t *cls, const char16_t *name)'),
      GetWindowRect: u('GetWindowRect', 'bool __stdcall GetWindowRect(HANDLE hwnd, _Out_ RECT *rect)'),
      GetAsyncKeyState: u('GetAsyncKeyState', 'short __stdcall GetAsyncKeyState(int vKey)'),
      GetSystemMetrics: u('GetSystemMetrics', 'int __stdcall GetSystemMetrics(int nIndex)'),
      SHQueryUserNotificationState: bind(shell32, 'SHQueryUserNotificationState', 'long __stdcall SHQueryUserNotificationState(_Out_ int *state)'),
      // Window handles as plain integers for the desktop-widget helpers below.
      GetForegroundWindow: u('GetForegroundWindow', 'intptr_t __stdcall GetForegroundWindow()'),
      GetClassNameW: u('GetClassNameW', 'int __stdcall GetClassNameW(intptr_t hwnd, void *buf, int max)'),
      GetWindowThreadProcessId: u('GetWindowThreadProcessId', 'uint32_t __stdcall GetWindowThreadProcessId(intptr_t hwnd, _Out_ uint32_t *pid)'),
      SetWindowPos: u('SetWindowPos', 'bool __stdcall SetWindowPos(intptr_t hwnd, intptr_t after, int x, int y, int cx, int cy, uint32_t flags)'),
      GetCursorPos: u('GetCursorPos', 'bool __stdcall GetCursorPos(_Out_ SK_POINT *pt)'),
      WindowFromPoint: u('WindowFromPoint', 'intptr_t __stdcall WindowFromPoint(SK_POINT pt)'),
      GetAncestor: u('GetAncestor', 'intptr_t __stdcall GetAncestor(intptr_t hwnd, uint32_t flags)'),
      FindWindowExW: u('FindWindowExW', 'intptr_t __stdcall FindWindowExW(intptr_t parent, intptr_t after, const char16_t *cls, const char16_t *title)'),
      GetWindow: u('GetWindow', 'intptr_t __stdcall GetWindow(intptr_t hwnd, uint32_t cmd)'),
      GetWindowLongW: u('GetWindowLongW', 'int32_t __stdcall GetWindowLongW(intptr_t hwnd, int idx)'),
      GetTopWindow: u('GetTopWindow', 'intptr_t __stdcall GetTopWindow(intptr_t hwnd)'),
      IsIconic: u('IsIconic', 'bool __stdcall IsIconic(intptr_t hwnd)'),
      IsWindowVisibleI: u('IsWindowVisibleI', 'bool __stdcall IsWindowVisible(intptr_t hwnd)'),
      GetWindowRectI: u('GetWindowRectI', 'bool __stdcall GetWindowRect(intptr_t hwnd, _Out_ RECT *rect)'),
      DwmCloaked: null,
    };
    // "Cloaked" windows (on another virtual desktop, or a suspended store app) are still "visible" to Win32.
    try {
      const dwm = koffi.load('dwmapi.dll');
      api.DwmCloaked = bind(dwm, 'DwmGetWindowAttribute', 'int32_t __stdcall DwmGetWindowAttribute(intptr_t hwnd, uint32_t attr, _Out_ int32_t *out, uint32_t size)');
    } catch (e) { bindErrors.push('dwmapi: ' + e.message); }
  } catch (e) {
    api = null;
    loadError = e && e.message ? e.message : String(e);
    console.warn('[native] koffi unavailable, using fallbacks:', loadError);
  }
}

const HWND_BOTTOM = 1;
const SWP_NOSIZE = 0x1, SWP_NOMOVE = 0x2, SWP_NOACTIVATE = 0x10, SWP_NOOWNERZORDER = 0x200;
const GA_ROOT = 2;
const classBuf = Buffer.alloc(512);

function className(hwnd) {
  if (!api || !hwnd) return '';
  try {
    classBuf.fill(0);
    const n = api.GetClassNameW(hwnd, classBuf, 255);
    return n > 0 ? classBuf.toString('utf16le', 0, n * 2) : '';
  } catch { return ''; }
}

// The top-level window that holds the desktop icons (Progman, or a WorkerW that took them over), or 0.
function desktopHost() {
  if (!api) return 0;
  try {
    const progman = Number(api.FindWindowI('Progman', null));
    if (progman && Number(api.FindWindowExW(progman, 0, 'SHELLDLL_DefView', null))) return progman;
    let w = 0;
    for (let i = 0; i < 30; i++) {
      w = Number(api.FindWindowExW(0, w, 'WorkerW', null));
      if (!w) break;
      if (Number(api.FindWindowExW(w, 0, 'SHELLDLL_DefView', null))) return w;
    }
    return progman;
  } catch { return 0; }
}

const GW_HWNDNEXT = 2, GWL_EXSTYLE = -20;
const WS_EX_TRANSPARENT = 0x20, WS_EX_TOOLWINDOW = 0x80, WS_EX_APPWINDOW = 0x40000, WS_EX_NOACTIVATE = 0x08000000;
// Windows of the shell itself: they are not "an app is open".
const SHELL_UI = new Set([
  'Shell_TrayWnd', 'Shell_SecondaryTrayWnd', 'NotifyIconOverflowWindow', 'TopLevelWindowForOverflowXamlIsland',
  'Windows.UI.Core.CoreWindow', 'XamlExplorerHostIslandWindow', 'MultitaskingViewFrame', 'ForegroundStaging',
  'TaskListThumbnailWnd', 'Xaml_WindowedPopupClass', 'SysShadow', 'tooltips_class32',
]);

const isDeskClass = cls => cls === 'Progman' || cls === 'WorkerW';
const hasDefView = h => !!Number(api.FindWindowExW(h, 0, 'SHELLDLL_DefView', null));
function cloaked(h) {
  if (!api.DwmCloaked) return false;
  try { const o = [0]; return api.DwmCloaked(h, 14, o, 4) === 0 && o[0] !== 0; } catch { return false; }
}
function rectOf(h) { const r = {}; return api.GetWindowRectI(h, r) ? r : null; }
// True when the window in front is an app window that covers the whole primary screen (a game, a full-screen video).
function foregroundFillsScreen() {
  const h = Number(api.GetForegroundWindow());
  if (!h) return false;
  const cls = className(h);
  if (isDeskClass(cls) || SHELL_UI.has(cls) || pidOf(h) === process.pid) return false;
  const r = rectOf(h);
  if (!r) return false;
  return r.left <= 0 && r.top <= 0 && r.right >= api.GetSystemMetrics(0) && r.bottom >= api.GetSystemMetrics(1);
}
function pidOf(h) { const p = [0]; api.GetWindowThreadProcessId(h, p); return p[0]; }

module.exports = {
  available: !!api,
  // A short report for Settings > General > Check Windows features.
  status() {
    const out = { available: !!api, error: loadError, bindErrors: bindErrors.slice() };
    if (api) {
      try { out.rawState = this.userStateRaw(); out.fullscreen = this.fullscreenForeground(); } catch { /* ignore */ }
      try { out.showing = this.desktopShowing(); const f = this.foreground(); out.front = f ? f.cls : null; out.host = desktopHost(); } catch (e) { out.testError = e.message; }
    }
    return out;
  },
  // true while the (logical) left mouse button is held down, null when unknown.
  leftButtonDown() {
    if (!api) return null;
    try {
      const swapped = api.GetSystemMetrics(23) !== 0; // SM_SWAPBUTTON
      return (api.GetAsyncKeyState(swapped ? 0x02 : 0x01) & 0x8000) !== 0;
    } catch { return null; }
  },
  // true while a Ctrl key is held down.
  ctrlDown() {
    if (!api) return false;
    try { return (api.GetAsyncKeyState(0x11) & 0x8000) !== 0; } catch { return false; }
  },
  // Physical-pixel rect of the primary taskbar, or null.
  taskbarRect() {
    if (!api) return null;
    try {
      const hwnd = api.FindWindowW('Shell_TrayWnd', null);
      if (!hwnd) return null;
      const r = {};
      if (!api.GetWindowRect(hwnd, r)) return null;
      return { x: r.left, y: r.top, width: r.right - r.left, height: r.bottom - r.top };
    } catch { return null; }
  },
  // 'busy' when a fullscreen app / game / presentation owns the screen, 'dnd' when Windows Do Not Disturb
  // (Focus assist) is on, 'locked', or 'normal'.
  userState() {
    if (!api) return 'normal';
    try {
      const out = [0];
      if (api.SHQueryUserNotificationState(out) !== 0) return 'normal';
      const s = out[0];
      // 2 = "busy" and 3 = Direct3D full screen are also reported for our own full-screen windows and for borderless
      // overlays; only believe them when an app window in front really fills the whole screen. 4 = presentation mode is exact.
      if (s === 4) return 'busy';
      if (s === 2 || s === 3) return foregroundFillsScreen() ? 'busy' : 'normal';
      if (s === 6) return 'dnd'; // QUNS_QUIET_TIME
      if (s === 1) return 'locked';
      return 'normal';
    } catch { return 'normal'; }
  },
  // The raw Windows value (1 not present, 2 busy, 3 D3D full screen, 4 presentation, 5 normal, 6 quiet time, 7 app), or null.
  userStateRaw() {
    if (!api) return null;
    try { const out = [0]; return api.SHQueryUserNotificationState(out) === 0 ? out[0] : null; } catch { return null; }
  },
  fullscreenForeground() { try { return api ? foregroundFillsScreen() : null; } catch { return null; } },

  // ---- desktop widgets ----

  // The HWND of an Electron BrowserWindow as a number.
  hwndOf(win) {
    try {
      const b = win.getNativeWindowHandle();
      return b.length >= 8 ? Number(b.readBigUInt64LE(0)) : b.readUInt32LE(0);
    } catch { return 0; }
  },
  // What has keyboard focus right now: { desktop, own } or null when unknown.
  // desktop = the wallpaper/desktop itself is in front (after Win+D / Show desktop, or a click on the desktop).
  // own = one of My Desktop Buddy's own windows (a popup, the settings window, the water break).
  foreground() {
    if (!api) return null;
    try {
      const h = Number(api.GetForegroundWindow());
      if (!h) return { desktop: false, own: false, cls: '' };
      const cls = className(h);
      const pid = [0];
      api.GetWindowThreadProcessId(h, pid);
      return { desktop: cls === 'WorkerW' || cls === 'Progman', own: pid[0] === process.pid, cls };
    } catch { return null; }
  },
  // Sends a window to the back of the normal (not always-on-top) windows, without activating it.
  sendToBottom(hwnd) {
    if (!api || !hwnd) return false;
    try { return api.SetWindowPos(hwnd, HWND_BOTTOM, 0, 0, 0, 0, SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE | SWP_NOOWNERZORDER); }
    catch { return false; }
  },
  // Puts a window just above the desktop (wallpaper and icons) and below every normal window, so a desktop
  // widget is visible whenever the desktop is, and never covers an app. HWND_BOTTOM alone would put it
  // under the desktop window itself, where it cannot be seen. Falls back to HWND_BOTTOM.
  sendAboveDesktop(hwnd) {
    if (!api || !hwnd) return false;
    try {
      const host = desktopHost();
      if (!host) return this.sendToBottom(hwnd);
      const above = Number(api.GetWindow(host, 3)); // GW_HWNDPREV: the window directly above the desktop
      if (above === hwnd) return true;
      let after = above;
      if (!above) after = 0;                        // HWND_TOP: nothing is above the desktop
      else if (api.GetWindowLongW(above, -20) & 0x8) after = -2; // that window is topmost: HWND_NOTOPMOST
      return api.SetWindowPos(hwnd, after, 0, 0, 0, 0, SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE | SWP_NOOWNERZORDER);
    } catch { return this.sendToBottom(hwnd); }
  },
  // true when the desktop itself is what you see: no ordinary window of another app is open on screen
  // (Win+D, the Show desktop button, or simply nothing open). null when unknown. Looks at the real window
  // stack instead of keyboard focus, which is not reliable after the Show desktop button.
  desktopShowing() {
    if (!api) return null;
    try {
      const me = process.pid;
      let h = Number(api.GetTopWindow(0));
      for (let i = 0; h && i < 400; i++, h = Number(api.GetWindow(h, GW_HWNDNEXT))) {
        const cls = className(h);
        if (isDeskClass(cls)) { if (hasDefView(h)) return true; continue; }
        if (!api.IsWindowVisibleI(h) || api.IsIconic(h)) continue;
        if (SHELL_UI.has(cls)) continue;
        const ex = api.GetWindowLongW(h, GWL_EXSTYLE);
        if (ex & (WS_EX_TRANSPARENT | WS_EX_NOACTIVATE)) continue;
        if ((ex & WS_EX_TOOLWINDOW) && !(ex & WS_EX_APPWINDOW)) continue;
        if (cloaked(h)) continue;
        if (pidOf(h) === me) continue;
        const r = rectOf(h);
        if (!r || r.right - r.left < 120 || r.bottom - r.top < 80) continue;
        return false;
      }
      return true;
    } catch { return null; }
  },
  // true when another window is on top of `hwnd` where the mouse pointer is (null when unknown).
  // Walks the real window order from the front down to our window.
  coveredAtCursor(hwnd) {
    if (!api || !hwnd) return null;
    try {
      const p = {};
      if (!api.GetCursorPos(p)) return null;
      let h = Number(api.GetTopWindow(0));
      for (let i = 0; h && i < 400; i++, h = Number(api.GetWindow(h, GW_HWNDNEXT))) {
        if (h === hwnd) return false;
        if (!api.IsWindowVisibleI(h) || api.IsIconic(h)) continue;
        if (api.GetWindowLongW(h, GWL_EXSTYLE) & WS_EX_TRANSPARENT) continue; // click-through overlays
        if (isDeskClass(className(h)) && !hasDefView(h)) continue;
        if (cloaked(h)) continue;
        const r = rectOf(h);
        if (r && p.x >= r.left && p.x < r.right && p.y >= r.top && p.y < r.bottom) return true;
      }
      return false;
    } catch { return null; }
  },
  // Position of a window in the front-to-back order of all top-level windows (0 = frontmost), -1 if not found.
  zIndex(hwnd) {
    if (!api || !hwnd) return -1;
    try {
      let h = Number(api.GetTopWindow(0));
      for (let i = 0; h && i < 600; i++, h = Number(api.GetWindow(h, GW_HWNDNEXT))) if (h === hwnd) return i;
    } catch { /* ignore */ }
    return -1;
  },
  taskbarZ() { return api ? this.zIndex(Number(api.FindWindowI('Shell_TrayWnd', null))) : -1; },
  // true when the window under the pointer belongs to another app (not the desktop, not us).
  foreignAppUnderCursor() {
    if (!api) return null;
    try {
      const h = this.windowUnderCursor();
      if (!h) return null;
      return pidOf(h) !== process.pid && !isDeskClass(className(h));
    } catch { return null; }
  },
  // true when `hwnd` already sits just above the desktop, with only our own windows between.
  isAboveDesktop(hwnd) {
    if (!api || !hwnd) return false;
    try {
      const host = desktopHost();
      if (!host) return false;
      let n = hwnd;
      for (let i = 0; i < 30; i++) {
        n = Number(api.GetWindow(n, GW_HWNDNEXT));
        if (!n) return false;
        if (n === host) return true;
        if (pidOf(n) !== process.pid) return false;
      }
      return false;
    } catch { return false; }
  },
  // The top-level window under the mouse pointer (0 when unknown). Lets us ignore the cursor
  // when another window is covering a desktop widget.
  windowUnderCursor() {
    if (!api) return 0;
    try {
      const p = {};
      if (!api.GetCursorPos(p)) return 0;
      const h = api.WindowFromPoint(p);
      return h ? Number(api.GetAncestor(h, GA_ROOT)) : 0;
    } catch { return 0; }
  },
};
