; Only the Start Menu shortcut uses the larger artwork.
; Keep electron-builder's normal application, desktop, installer, and uninstall icons.
!macro customInstall
  WriteRegStr SHELL_CONTEXT "Software\Classes\Nocturne Notes Project\shell\open\command" "" '"$appExe" "%1"'
  SetOutPath "$INSTDIR\resources"
  File /oname=nocturne-start-menu.ico "${PROJECT_DIR}\assets\nocturne-start-menu.ico"
  SetOutPath "$INSTDIR"
  ${If} ${FileExists} "$newStartMenuLink"
    CreateShortCut "$newStartMenuLink" "$appExe" "" "$INSTDIR\resources\nocturne-start-menu.ico" 0 "" "" "${APP_DESCRIPTION}"
    WinShell::SetLnkAUMI "$newStartMenuLink" "${APP_ID}"
  ${EndIf}
!macroend
!macro customUnInstall
  Delete "$INSTDIR\resources\nocturne-start-menu.ico"
  ; The upstream macro removes the ProgID but leaves the extension default.
  Push $R0
  Push $R1
  ReadRegStr $R1 SHELL_CONTEXT "Software\Classes\Nocturne Notes Project\shell\open\command" ""
  ${If} $R1 == '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
    ReadRegStr $R0 SHELL_CONTEXT "Software\Classes\.ns" ""
    ${If} $R0 == "Nocturne Notes Project"
      DeleteRegValue SHELL_CONTEXT "Software\Classes\.ns" ""
    ${EndIf}
    DeleteRegValue SHELL_CONTEXT "Software\Classes\.ns\OpenWithProgids" "Nocturne Notes Project"
    DeleteRegKey /ifempty SHELL_CONTEXT "Software\Classes\.ns\OpenWithProgids"
    DeleteRegKey /ifempty SHELL_CONTEXT "Software\Classes\.ns"
  ${EndIf}
  Pop $R1
  Pop $R0
!macroend
