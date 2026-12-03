'use strict';
// Which program is in front right now: its exe name and path. Uses koffi like core/native.js; if that
// is unavailable (or on another OS) get() returns null and screen time is still counted, just not
// split by app. Only the program's file name is read, never window titles or contents.

let api = null;
if (process.platform === 'win32') {
  try {
    const koffi = require('koffi');
    const user32 = koffi.load('user32.dll');
    const kernel32 = koffi.load('kernel32.dll');
    api = {
      GetForegroundWindow: user32.func('intptr_t __stdcall GetForegroundWindow()'),
      GetWindowThreadProcessId: user32.func('uint32_t __stdcall GetWindowThreadProcessId(intptr_t hwnd, _Out_ uint32_t *pid)'),
      FindWindowExW: user32.func('intptr_t __stdcall FindWindowExW(intptr_t parent, intptr_t after, const char16_t *cls, const char16_t *title)'),
      GetClassNameW: user32.func('int __stdcall GetClassNameW(intptr_t hwnd, void *buf, int max)'),
      OpenProcess: kernel32.func('intptr_t __stdcall OpenProcess(uint32_t access, bool inherit, uint32_t pid)'),
      QueryFullProcessImageNameW: kernel32.func('bool __stdcall QueryFullProcessImageNameW(intptr_t proc, uint32_t flags, void *buf, _Inout_ uint32_t *size)'),
      CloseHandle: kernel32.func('bool __stdcall CloseHandle(intptr_t h)'),
    };
  } catch (e) {
    console.warn('[screen-time] koffi unavailable, app names will not be tracked:', e.message);
    api = null;
  }
}

const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
const pathCache = new Map(); // pid -> path
const nameBuf = Buffer.alloc(1024);
const clsBuf = Buffer.alloc(256);

function pathOf(pid) {
  if (pathCache.has(pid)) return pathCache.get(pid);
  let p = '';
  try {
    const h = api.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
    if (h) {
      try {
        nameBuf.fill(0);
        const size = [nameBuf.length / 2 - 1];
        if (api.QueryFullProcessImageNameW(h, 0, nameBuf, size) && size[0] > 0) p = nameBuf.toString('utf16le', 0, size[0] * 2);
      } finally { api.CloseHandle(h); }
    }
  } catch { p = ''; }
  if (pathCache.size > 200) pathCache.clear();
  pathCache.set(pid, p);
  return p;
}

function className(hwnd) {
  try {
    clsBuf.fill(0);
    const n = api.GetClassNameW(hwnd, clsBuf, 255);
    return n > 0 ? clsBuf.toString('utf16le', 0, n * 2) : '';
  } catch { return ''; }
}

// { exe: 'chrome.exe', path: 'C:\\...\\chrome.exe', pid } or null.
function get() {
  if (!api) return null;
  try {
    const hwnd = Number(api.GetForegroundWindow());
    if (!hwnd) return null;
    const pidOut = [0];
    api.GetWindowThreadProcessId(hwnd, pidOut);
    let pid = pidOut[0];
    // Store apps live inside a shared frame window; the real app is its CoreWindow child.
    if (className(hwnd) === 'ApplicationFrameWindow') {
      const child = Number(api.FindWindowExW(hwnd, 0, 'Windows.UI.Core.CoreWindow', null));
      if (child) { const p2 = [0]; api.GetWindowThreadProcessId(child, p2); if (p2[0]) pid = p2[0]; }
    }
    if (!pid) return null;
    const full = pathOf(pid);
    if (!full) return { exe: 'unknown', path: '', pid };
    const exe = full.slice(full.lastIndexOf('\\') + 1).toLowerCase();
    return { exe: exe || 'unknown', path: full, pid };
  } catch { return null; }
}

module.exports = { get, available: !!api };
