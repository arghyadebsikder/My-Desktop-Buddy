; My Desktop Buddy setup. Built by build/make-installer.sh from dist\win-unpacked
; (electron-builder's own NSIS target needs Wine on Linux, so this script is used instead).
Unicode true
!include "MUI2.nsh"
!include "FileFunc.nsh"
!include "LogicLib.nsh"

!define APP_NAME "My Desktop Buddy"
!define APP_EXE "My Desktop Buddy.exe"
!define APP_ID "com.arghya.mydesktopbuddy"
!define PUBLISHER "Arghya"
!ifndef VERSION
  !define VERSION "0.0.0"
!endif
!define UNINST_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APP_ID}"
!define RUN_KEY "Software\Microsoft\Windows\CurrentVersion\Run"
!define APPROVED_KEY "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run"


; Closes every running copy of My Desktop Buddy (and the old Sidekick), including its helper processes,
; and waits (up to ~15 s) until none is left, so the files can be replaced.
!macro KillApp ID
  StrCpy $R8 0
  ${Do}
    nsExec::Exec 'taskkill /F /T /IM "${APP_EXE}"'
    Pop $R9
    nsExec::Exec 'taskkill /F /T /IM "Sidekick.exe"'
    Pop $R9
    Sleep 500
    ; find.exe returns 0 while one is still listed.
    nsExec::Exec 'cmd /c tasklist /NH /FI "IMAGENAME eq ${APP_EXE}" | find /I "${APP_EXE}"'
    Pop $R9
    ${If} $R9 != 0
      ${Break}
    ${EndIf}
    IntOp $R8 $R8 + 1
    ${If} $R8 >= 30
      ${Break}
    ${EndIf}
  ${Loop}
  Sleep 500
!macroend

Name "${APP_NAME}"
OutFile "${OUTFILE}"
InstallDir "$LOCALAPPDATA\Programs\${APP_NAME}"
InstallDirRegKey HKCU "${UNINST_KEY}" "InstallLocation"
RequestExecutionLevel user
SetCompressor /SOLID lzma
SetCompressorDictSize 64
BrandingText "${APP_NAME} ${VERSION}"
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "${APP_NAME}"
VIAddVersionKey "FileDescription" "${APP_NAME} Setup"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "CompanyName" "${PUBLISHER}"
VIAddVersionKey "LegalCopyright" "${PUBLISHER}"

!define MUI_ICON "${ICON}"
!define MUI_UNICON "${ICON}"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TEXT "This installs ${APP_NAME} ${VERSION}, your all-in-one helper for the taskbar and desktop.$\r$\n$\r$\nIf the old Sidekick app is running, setup closes it. Your settings, water log and usage history carry over automatically.$\r$\n$\r$\nClick Next to continue."
!define MUI_FINISHPAGE_RUN
!define MUI_FINISHPAGE_RUN_TEXT "Start ${APP_NAME} now"
!define MUI_FINISHPAGE_RUN_FUNCTION StartApp

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Function StartApp
  Exec '"$INSTDIR\${APP_EXE}"'
FunctionEnd

Function .onInit
  ; Close running copies so their files can be replaced: the old portable Sidekick and an older My Desktop Buddy.
  !insertmacro KillApp onInit
FunctionEnd

Section "Install"
  ; Close it again right before copying: it may have been started while the setup pages were open.
  !insertmacro KillApp install
  SetOutPath "$INSTDIR"
  ; The exe can stay locked for a moment (antivirus scan, slow shutdown). Wait for it; as a last resort
  ; move it out of the way, which Windows allows even for a file that is still open.
  StrCpy $R8 0
  ${Do}
    ${IfNot} ${FileExists} "$INSTDIR\${APP_EXE}"
      ${Break}
    ${EndIf}
    ClearErrors
    Delete "$INSTDIR\${APP_EXE}"
    ${IfNot} ${FileExists} "$INSTDIR\${APP_EXE}"
      ${Break}
    ${EndIf}
    Sleep 500
    IntOp $R8 $R8 + 1
    ${If} $R8 >= 12
      Delete "$INSTDIR\old-app.bak"
      Rename "$INSTDIR\${APP_EXE}" "$INSTDIR\old-app.bak"
      Delete /REBOOTOK "$INSTDIR\old-app.bak"
      ${Break}
    ${EndIf}
  ${Loop}
  File /r "${SRCDIR}\*"
  WriteUninstaller "$INSTDIR\Uninstall ${APP_NAME}.exe"

  ; Start menu and desktop shortcuts. The app id on the shortcut lets Windows show its notifications.
  CreateShortCut "$SMPROGRAMS\${APP_NAME}.lnk" "$INSTDIR\${APP_EXE}" "" "$INSTDIR\${APP_EXE}" 0
  WinShell::SetLnkAUMI "$SMPROGRAMS\${APP_NAME}.lnk" "${APP_ID}"
  CreateShortCut "$DESKTOP\${APP_NAME}.lnk" "$INSTDIR\${APP_EXE}" "" "$INSTDIR\${APP_EXE}" 0
  WinShell::SetLnkAUMI "$DESKTOP\${APP_NAME}.lnk" "${APP_ID}"

  ; Start with Windows (the app keeps this up to date itself; Settings > General can turn it off).
  WriteRegStr HKCU "${RUN_KEY}" "${APP_NAME}" '"$INSTDIR\${APP_EXE}" --hidden'
  ; The old Sidekick auto-start entries.
  DeleteRegValue HKCU "${RUN_KEY}" "com.arghya.sidekick"
  DeleteRegValue HKCU "${RUN_KEY}" "Sidekick"
  DeleteRegValue HKCU "${APPROVED_KEY}" "com.arghya.sidekick"

  ; Settings > Apps > Installed apps
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayName" "${APP_NAME}"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINST_KEY}" "Publisher" "${PUBLISHER}"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayIcon" "$INSTDIR\${APP_EXE},0"
  WriteRegStr HKCU "${UNINST_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINST_KEY}" "UninstallString" '"$INSTDIR\Uninstall ${APP_NAME}.exe"'
  WriteRegStr HKCU "${UNINST_KEY}" "QuietUninstallString" '"$INSTDIR\Uninstall ${APP_NAME}.exe" /S'
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoRepair" 1
  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  IntFmt $0 "0x%08X" $0
  WriteRegDWORD HKCU "${UNINST_KEY}" "EstimatedSize" "$0"
SectionEnd

Section "Uninstall"
  !insertmacro KillApp uninstall
  Delete "$SMPROGRAMS\${APP_NAME}.lnk"
  Delete "$DESKTOP\${APP_NAME}.lnk"
  DeleteRegValue HKCU "${RUN_KEY}" "${APP_NAME}"
  DeleteRegValue HKCU "${APPROVED_KEY}" "${APP_NAME}"
  DeleteRegKey HKCU "${UNINST_KEY}"
  RMDir /r "$INSTDIR"
  ; Settings and history in %APPDATA%\My Desktop Buddy are kept in case you install it again.
SectionEnd
