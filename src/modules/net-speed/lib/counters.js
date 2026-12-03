'use strict';
// Reads the byte counters of every network adapter.
//
// Windows: GetIfTable2 from iphlpapi.dll through koffi (no process spawn, a few
// microseconds per read). If that is unavailable it falls back to a long-running
// PowerShell process that reads .NET NetworkInterface statistics on request.
// Linux (dev only): /proc/net/dev.
//
// Every backend returns the same row shape:
// { id, name, desc, ifType, kind, hw, up, linkSpeed (bits/s), rx, tx (bytes), mac }

const fs = require('fs');
const { spawn } = require('child_process');

const ROW_SIZE = 1352; // sizeof(MIB_IF_ROW2) on x64
const OFF = {
  index: 8, guid: 12, alias: 28, desc: 542, physLen: 1056, phys: 1060,
  type: 1128, flags: 1152, oper: 1156, txLink: 1192, rxLink: 1200, inOctets: 1208, outOctets: 1280,
};

// IANA ifType values we care about.
const T = { ETHERNET: 6, PPP: 23, LOOPBACK: 24, PROP_VIRTUAL: 53, WIFI: 71, TUNNEL: 131, WWAN: 243, WWAN4: 244 };

const VIRTUAL_RE = /virtual|vethernet|hyper-v|vmware|virtualbox|vbox|tap-|tap |wintun|wireguard|tailscale|zerotier|openvpn|nordlynx|proton|mullvad|fortinet|cisco anyconnect|vpn|loopback|kernel debug|teredo|isatap|6to4|ip-https|miniport|wi-fi direct|hosted network|npcap|docker|wsl/i;

function kindOf(ifType, desc) {
  if (ifType === T.WIFI) return 'wifi';
  if (ifType === T.WWAN || ifType === T.WWAN4) return 'cellular';
  if (ifType === T.LOOPBACK) return 'loopback';
  if (VIRTUAL_RE.test(desc || '')) return 'virtual';
  if (/bluetooth/i.test(desc || '')) return 'bluetooth';
  if (ifType === T.ETHERNET) return 'ethernet';
  if (ifType === T.PPP) return 'ppp';
  return 'virtual';
}

// ------------------------------------------------------------------ native

function hex(n, w) { return n.toString(16).padStart(w, '0'); }

function guidAt(dv, o) {
  const a = dv.getUint32(o, true), b = dv.getUint16(o + 4, true), c = dv.getUint16(o + 6, true);
  let d = '';
  for (let i = 0; i < 8; i++) d += hex(dv.getUint8(o + 8 + i), 2);
  return `{${hex(a, 8)}-${hex(b, 4)}-${hex(c, 4)}-${d.slice(0, 4)}-${d.slice(4)}}`.toUpperCase();
}

function wstrAt(dv, o, max = 257) {
  let s = '';
  for (let i = 0; i < max; i++) {
    const c = dv.getUint16(o + i * 2, true);
    if (!c) break;
    s += String.fromCharCode(c);
  }
  return s;
}

function macAt(dv, o, len) {
  const parts = [];
  for (let i = 0; i < Math.min(len, 8); i++) parts.push(hex(dv.getUint8(o + i), 2).toUpperCase());
  return parts.join('-');
}

function nativeBackend() {
  const koffi = require('koffi');
  const lib = koffi.load('iphlpapi.dll');
  const GetIfTable2 = lib.func('uint32 __stdcall GetIfTable2(_Out_ void **table)');
  const FreeMibTable = lib.func('void __stdcall FreeMibTable(void *mem)');

  function read() {
    const out = [null];
    const rc = GetIfTable2(out);
    if (rc !== 0 || !out[0]) throw new Error(`GetIfTable2 returned ${rc}`);
    const p = out[0];
    const rows = [];
    try {
      const n = new DataView(koffi.view(p, 8)).getUint32(0, true);
      if (n > 2048) throw new Error(`Unexpected interface count ${n}`);
      const dv = new DataView(koffi.view(p, 8 + n * ROW_SIZE));
      for (let i = 0; i < n; i++) {
        const o = 8 + i * ROW_SIZE;
        const flags = dv.getUint8(o + OFF.flags);
        const ifType = dv.getUint32(o + OFF.type, true);
        if (flags & 2) continue; // filter driver layer: duplicate counters
        if (ifType === T.LOOPBACK) continue;
        const desc = wstrAt(dv, o + OFF.desc);
        const physLen = dv.getUint32(o + OFF.physLen, true);
        const hwFlag = !!(flags & 1);
        const kind = kindOf(ifType, desc);
        rows.push({
          id: guidAt(dv, o + OFF.guid),
          name: wstrAt(dv, o + OFF.alias),
          desc,
          ifType,
          kind,
          hw: hwFlag && kind !== 'virtual',
          up: dv.getInt32(o + OFF.oper, true) === 1,
          linkSpeed: Number(dv.getBigUint64(o + OFF.rxLink, true)),
          linkSpeedUp: Number(dv.getBigUint64(o + OFF.txLink, true)),
          rx: Number(dv.getBigUint64(o + OFF.inOctets, true)),
          tx: Number(dv.getBigUint64(o + OFF.outOctets, true)),
          mac: physLen ? macAt(dv, o + OFF.phys, physLen) : '',
        });
      }
    } finally {
      FreeMibTable(p);
    }
    return dedupe(rows);
  }
  // Prove it works before we commit to it.
  const first = read();
  if (!Array.isArray(first)) throw new Error('native read failed');
  return { name: 'native', read: async () => read(), stop() {} };
}

// --------------------------------------------------------------- powershell

const PS_SCRIPT = [
  "$ErrorActionPreference = 'SilentlyContinue'",
  '[Console]::OutputEncoding = [Text.Encoding]::UTF8',
  'while ($null -ne ($line = [Console]::In.ReadLine())) {',
  '  $sb = New-Object Text.StringBuilder',
  '  foreach ($n in [Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces()) {',
  '    try { $s = $n.GetIPStatistics() } catch { continue }',
  '    $f = @($n.Id, $n.Name, $n.Description, [int]$n.NetworkInterfaceType, [int]$n.OperationalStatus, $n.Speed, $s.BytesReceived, $s.BytesSent, $n.GetPhysicalAddress().ToString())',
  '    [void]$sb.Append(($f -join "`t")).Append("`n")',
  '  }',
  '  [void]$sb.Append("END`n")',
  '  [Console]::Out.Write($sb.ToString())',
  '  [Console]::Out.Flush()',
  '}',
].join('\n');

function psBackend() {
  let child = null;
  let buf = '';
  let waiters = [];
  let dead = false;

  function start() {
    const enc = Buffer.from(PS_SCRIPT, 'utf16le').toString('base64');
    child = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', enc], { windowsHide: true });
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('END\n')) >= 0 || (i = buf.indexOf('END\r\n')) >= 0) {
        const block = buf.slice(0, i);
        buf = buf.slice(buf.indexOf('\n', i) + 1);
        const w = waiters.shift();
        if (w) w.resolve(parse(block));
      }
    });
    child.on('exit', () => {
      child = null;
      for (const w of waiters) w.reject(new Error('PowerShell exited'));
      waiters = [];
    });
    child.on('error', (e) => { dead = true; for (const w of waiters) w.reject(e); waiters = []; });
  }

  function parse(block) {
    const rows = [];
    for (const line of block.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const [id, name, desc, type, oper, speed, rx, tx, mac] = line.split('\t');
      const ifType = Number(type);
      if (ifType === T.LOOPBACK) continue;
      const kind = kindOf(ifType, desc);
      rows.push({
        id: String(id || name).toUpperCase(), name, desc, ifType, kind,
        hw: kind === 'wifi' || kind === 'ethernet' || kind === 'cellular' || kind === 'bluetooth',
        up: Number(oper) === 1,
        linkSpeed: Number(speed) > 0 ? Number(speed) : 0,
        linkSpeedUp: Number(speed) > 0 ? Number(speed) : 0,
        rx: Number(rx) || 0, tx: Number(tx) || 0,
        mac: mac && mac.length === 12 ? mac.match(/../g).join('-') : '',
      });
    }
    return dedupe(rows);
  }

  start();
  return {
    name: 'powershell',
    read() {
      if (dead) return Promise.reject(new Error('PowerShell is not available'));
      if (!child) start();
      if (waiters.length > 2) return Promise.reject(new Error('busy'));
      return new Promise((resolve, reject) => {
        const w = { resolve, reject };
        waiters.push(w);
        setTimeout(() => { const i = waiters.indexOf(w); if (i >= 0) { waiters.splice(i, 1); reject(new Error('timeout')); } }, 8000);
        try { child.stdin.write('\n'); } catch (e) { reject(e); }
      });
    },
    stop() { try { child && child.kill(); } catch { /* ignore */ } child = null; },
  };
}

// -------------------------------------------------------------------- linux

function procBackend() {
  function read() {
    const txt = fs.readFileSync('/proc/net/dev', 'utf8');
    const rows = [];
    for (const line of txt.split('\n').slice(2)) {
      const m = /^\s*([^:]+):\s*(.*)$/.exec(line);
      if (!m) continue;
      const name = m[1].trim();
      if (name === 'lo') continue;
      const f = m[2].trim().split(/\s+/).map(Number);
      const isWifi = /^wl/.test(name);
      const virt = /^(docker|veth|br-|virbr|tun|tap|wg)/.test(name);
      let up = true;
      try { up = fs.readFileSync(`/sys/class/net/${name}/operstate`, 'utf8').trim() !== 'down'; } catch { /* ignore */ }
      rows.push({
        id: name, name, desc: name, ifType: isWifi ? T.WIFI : T.ETHERNET,
        kind: virt ? 'virtual' : isWifi ? 'wifi' : 'ethernet', hw: !virt, up,
        linkSpeed: 0, linkSpeedUp: 0, rx: f[0] || 0, tx: f[8] || 0, mac: '',
      });
    }
    return rows;
  }
  read();
  return { name: 'proc', read: async () => read(), stop() {} };
}

function dedupe(rows) {
  const map = new Map();
  for (const r of rows) {
    const prev = map.get(r.id);
    if (!prev || r.rx + r.tx > prev.rx + prev.tx) map.set(r.id, r);
  }
  return [...map.values()];
}

function createBackend(log = () => {}, prefer = 'native') {
  if (process.platform === 'win32') {
    if (prefer !== 'powershell') try { return nativeBackend(); } catch (e) { log('native counters unavailable, using PowerShell:', e.message); }
    return psBackend();
  }
  if (process.platform === 'linux') {
    try { return procBackend(); } catch (e) { log('/proc/net/dev unavailable', e.message); }
  }
  return { name: 'none', read: async () => [], stop() {} };
}

module.exports = { createBackend, kindOf };
