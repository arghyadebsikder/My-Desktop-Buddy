// Optional Win32 helpers through koffi. Everything degrades gracefully if unavailable.
let api = null;
if (process.platform === 'win32') {
  try {
    const koffi = require('koffi');
    const user32 = koffi.load('user32.dll');
    const shell32 = koffi.load('shell32.dll');
    const HANDLE = koffi.pointer('HANDLE', koffi.opaque());
    const RECT = koffi.struct('RECT', { left: 'long', top: 'long', right: 'long', bottom: 'long' });
    const SK_POINT = koffi.struct('SK_POINT', { x: 'long', y: 'long' });
    const FindWindowW = user32.func('HANDLE __stdcall FindWindowW(const char16_t *cls, const char16_t *name)');
    const GetWindowRect = user32.func('bool __stdcall GetWindowRect(HANDLE hwnd, _Out_ RECT *rect)');
    const IsWindowVisible = user32.func('bool __stdcall IsWindowVisible(HANDLE hwnd)');
    const SHQueryUserNotificationState = shell32.func('long __stdcall SHQueryUserNotificationState(_Out_ int *state)');
    const GetAsyncKeyState = user32.func('short __stdcall GetAsyncKeyState(int vKey)');
    const GetSystemMetrics = user32.func('int __stdcall GetSystemMetrics(int nIndex)');
    // Window handles as plain integers for the desktop-widget helpers below.
    const GetForegroundWindow = user32.func('intptr_t __stdcall GetForegroundWindow()');
    const GetClassNameW = user32.func('int __stdcall GetClassNameW(intptr_t hwnd, void *buf, int max)');
    const GetWindowThreadProcessId = user32.func('uint32_t __stdcall GetWindowThreadProcessId(intptr_t hwnd, _Out_ uint32_t *pid)');
    const SetWindowPos = user32.func('bool __stdcall SetWindowPos(intptr_t hwnd, intptr_t after, int x, int y, int cx, int cy, uint32_t flags)');
    const GetCursorPos = user32.func('bool __stdcall GetCursorPos(_Out_ SK_POINT *pt)');
    const WindowFromPoint = user32.func('intptr_t __stdcall WindowFromPoint(SK_POINT pt)');
    const GetAncestor = user32.func('intptr_t __stdcall GetAncestor(intptr_t hwnd, uint32_t flags)');
    api = {
      FindWindowW, GetWindowRect, IsWindowVisible, SHQueryUserNotificationState, GetAsyncKeyState, GetSystemMetrics,
      GetForegroundWindow, GetClassNameW, GetWindowThreadProcessId, SetWindowPos, GetCursorPos, WindowFromPoint, GetAncestor,
    };
  } catch (e) {
    console.warn('[native] koffi unavailable, using fallbacks:', e.message);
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

module.exports = {
  available: !!api,
  // true while the (logical) left mouse button is held down, null when unknown.
  leftButtonDown() {
    if (!api) return null;
    try {
      const swapped = api.GetSystemMetrics(23) !== 0; // SM_SWAPBUTTON
      return (api.GetAsyncKeyState(swapped ? 0x02 : 0x01) & 0x8000) !== 0;
    } catch { return null; }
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
      if (s === 2 || s === 3 || s === 4) return 'busy';
      if (s === 6) return 'dnd'; // QUNS_QUIET_TIME
      if (s === 1) return 'locked';
      return 'normal';
    } catch { return 'normal'; }
  },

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
