'use strict';
// Friendly names for the programs people use most. Anything else gets a tidied-up version of its
// file name ("my-cool_app.exe" -> "My Cool App").

const KNOWN = {
  'chrome.exe': 'Google Chrome', 'msedge.exe': 'Microsoft Edge', 'firefox.exe': 'Firefox', 'brave.exe': 'Brave',
  'opera.exe': 'Opera', 'vivaldi.exe': 'Vivaldi', 'arc.exe': 'Arc',
  'code.exe': 'Visual Studio Code', 'code - insiders.exe': 'VS Code Insiders', 'cursor.exe': 'Cursor', 'windsurf.exe': 'Windsurf',
  'devenv.exe': 'Visual Studio', 'idea64.exe': 'IntelliJ IDEA', 'pycharm64.exe': 'PyCharm', 'webstorm64.exe': 'WebStorm',
  'studio64.exe': 'Android Studio', 'clion64.exe': 'CLion', 'rider64.exe': 'Rider', 'notepad++.exe': 'Notepad++',
  'explorer.exe': 'File Explorer', 'notepad.exe': 'Notepad', 'mspaint.exe': 'Paint', 'taskmgr.exe': 'Task Manager',
  'windowsterminal.exe': 'Windows Terminal', 'cmd.exe': 'Command Prompt', 'powershell.exe': 'PowerShell', 'pwsh.exe': 'PowerShell',
  'wt.exe': 'Windows Terminal', 'conhost.exe': 'Console', 'systemsettings.exe': 'Settings', 'applicationframehost.exe': 'Windows app',
  'searchhost.exe': 'Windows Search', 'startmenuexperiencehost.exe': 'Start menu', 'shellexperiencehost.exe': 'Windows shell',
  'winword.exe': 'Word', 'excel.exe': 'Excel', 'powerpnt.exe': 'PowerPoint', 'outlook.exe': 'Outlook', 'olk.exe': 'Outlook',
  'onenote.exe': 'OneNote', 'ms-teams.exe': 'Microsoft Teams', 'teams.exe': 'Microsoft Teams',
  'discord.exe': 'Discord', 'slack.exe': 'Slack', 'telegram.exe': 'Telegram', 'whatsapp.exe': 'WhatsApp', 'signal.exe': 'Signal',
  'zoom.exe': 'Zoom', 'skype.exe': 'Skype', 'spotify.exe': 'Spotify', 'vlc.exe': 'VLC', 'obs64.exe': 'OBS Studio',
  'steam.exe': 'Steam', 'steamwebhelper.exe': 'Steam', 'epicgameslauncher.exe': 'Epic Games', 'notion.exe': 'Notion',
  'figma.exe': 'Figma', 'postman.exe': 'Postman', 'claude.exe': 'Claude', 'chatgpt.exe': 'ChatGPT', 'obsidian.exe': 'Obsidian',
  'photoshop.exe': 'Photoshop', 'illustrator.exe': 'Illustrator', 'premiere pro.exe': 'Premiere Pro', 'afterfx.exe': 'After Effects',
  'resolve.exe': 'DaVinci Resolve', 'blender.exe': 'Blender', 'gimp-2.10.exe': 'GIMP', 'acrobat.exe': 'Acrobat', 'acrord32.exe': 'Acrobat Reader',
  'arduino ide.exe': 'Arduino IDE', 'putty.exe': 'PuTTY', 'winscp.exe': 'WinSCP', 'virtualbox.exe': 'VirtualBox', 'virtualboxvm.exe': 'VirtualBox VM',
  'my desktop buddy.exe': 'My Desktop Buddy', 'electron.exe': 'My Desktop Buddy',
  'calculatorapp.exe': 'Calculator', 'photos.exe': 'Photos', 'snippingtool.exe': 'Snipping Tool', 'lockapp.exe': 'Lock screen',
  'unknown': 'Unknown app',
};

function friendly(exe) {
  const key = String(exe || 'unknown').toLowerCase();
  if (KNOWN[key]) return KNOWN[key];
  const base = key.replace(/\.exe$/, '').replace(/[-_.]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!base) return 'Unknown app';
  return base.replace(/\b([a-z])([a-z0-9]*)/g, (_m, a, b) => a.toUpperCase() + b);
}

module.exports = { friendly, KNOWN };
