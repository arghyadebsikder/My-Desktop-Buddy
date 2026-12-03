// Optional Win32 helpers through koffi. Everything degrades gracefully if unavailable.
let api = null;
if (process.platform === 'win32') {
  try {
    const koffi = require('koffi');
    const user32 = koffi.load('user32.dll');
    const shell32 = koffi.load('shell32.dll');
    const HANDLE = koffi.pointer('HANDLE', koffi.opaque());
    const RECT = koffi.struct('RECT', { left: 'long', top: 'long', right: 'long', bottom: 'long' });
    const FindWindowW = user32.func('HANDLE __stdcall FindWindowW(const char16_t *cls, const char16_t *name)');
    const GetWindowRect = user32.func('bool __stdcall GetWindowRect(HANDLE hwnd, _Out_ RECT *rect)');
    const IsWindowVisible = user32.func('bool __stdcall IsWindowVisible(HANDLE hwnd)');
    const SHQueryUserNotificationState = shell32.func('long __stdcall SHQueryUserNotificationState(_Out_ int *state)');
    api = { FindWindowW, GetWindowRect, IsWindowVisible, SHQueryUserNotificationState };
  } catch (e) {
    console.warn('[native] koffi unavailable, using fallbacks:', e.message);
  }
}

module.exports = {
  available: !!api,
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
  // 'busy' when a fullscreen app / game / presentation owns the screen, 'locked', or 'normal'.
  userState() {
    if (!api) return 'normal';
    try {
      const out = [0];
      if (api.SHQueryUserNotificationState(out) !== 0) return 'normal';
      const s = out[0];
      if (s === 2 || s === 3 || s === 4) return 'busy';
      if (s === 1) return 'locked';
      return 'normal';
    } catch { return 'normal'; }
  },
};
