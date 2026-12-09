; NSIS hooks for the Studiolo installer (bundle.windows.nsis.installerHooks in tauri.conf.json).

!macro NSIS_HOOK_PREINSTALL
  ; An install or update copies the new sidecar over the old one without deleting anything, so
  ; files only the previous version had (hashed frontend assets, other library versions) stay
  ; behind, and the shell's manifest check then refuses the folder. The sidecar folder holds app
  ; files only (the vault and database sit beside it, never inside), so empty it first.
  ;
  ; This hook runs before Tauri's own "app is running" check. The updater starts the installer
  ; and then quits, and the server exits with the shell, so wait up to 15 s for the server exe to
  ; be released. If it is still running (someone installs over an open app), leave the folder:
  ; Tauri then closes the app and copies over it, as before this hook existed.
  Push $R8
  Push $R9
  StrCpy $R9 0
  studiolo_wait_for_server:
    IfFileExists "$INSTDIR\sidecar\studiolo.exe" 0 studiolo_clear_sidecar
    ClearErrors
    FileOpen $R8 "$INSTDIR\sidecar\studiolo.exe" a
    IfErrors studiolo_server_busy
    FileClose $R8
    Goto studiolo_clear_sidecar
  studiolo_server_busy:
    IntOp $R9 $R9 + 1
    IntCmp $R9 30 studiolo_hook_done 0 studiolo_hook_done
    Sleep 500
    Goto studiolo_wait_for_server
  studiolo_clear_sidecar:
    RMDir /r "$INSTDIR\sidecar"
  studiolo_hook_done:
  Pop $R9
  Pop $R8
!macroend
