; Additions to electron-builder's Windows installer (nsis.include in
; electron-builder.yml).

; Install for the current user only, with no administrator prompt. The
; assisted installer otherwise opens with a "who should this be installed
; for" page whose all-users choice asks for elevation. An existing all-users
; install, from a version that still offered that page, keeps being updated
; where it is.
!macro customInstallMode
  !ifndef BUILD_UNINSTALLER
    ${if} $hasPerMachineInstallation != "1"
      StrCpy $isForceCurrentInstall "1"
    ${endIf}
  !endif
!macroend

; Register goldfelty:// so a link opens the app from the first launch on.
; The app also registers itself at startup (src/main/deepLinks.ts); both
; write the same per-user key. SHCTX is HKCU for a per-user install.
!macro customInstall
  WriteRegStr SHCTX "Software\Classes\goldfelty" "" "URL:Goldfelty"
  WriteRegStr SHCTX "Software\Classes\goldfelty" "URL Protocol" ""
  WriteRegStr SHCTX "Software\Classes\goldfelty\DefaultIcon" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr SHCTX "Software\Classes\goldfelty\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
!macroend

; Remove the link handler on a real uninstall, not when an update replaces
; the old version. User data (settings, wallets list, vault) is left alone
; either way: deleteAppDataOnUninstall is false.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    DeleteRegKey SHCTX "Software\Classes\goldfelty"
  ${endIf}
!macroend
