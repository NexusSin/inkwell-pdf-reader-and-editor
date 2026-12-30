; NSIS additions for the Inkwell PDF installer (included by electron-builder; see electron-builder.yml, nsis.include).
;
; Windows does not let an installer make itself the default PDF app: the person has to pick it in Settings.
; So the installer registers Inkwell as a PDF handler (electron-builder writes the "PDF Document" ProgID and
; OpenWithProgids), lists it under Default apps (Capabilities + RegisteredApplications, below), and the finish
; page offers to open Settings > Default apps.

!define INKWELL_CAPABILITIES "Software\NexusSin\Inkwell PDF\Capabilities"

; The welcome page, with the tall picture (installerSidebar.bmp). An update skips it, as it skips the license.
!macro customWelcomePage
  !insertmacro skipPageIfUpdated
  !define MUI_WELCOMEPAGE_TITLE "Welcome to ${PRODUCT_NAME} Setup"
  !define MUI_WELCOMEPAGE_TEXT "This will install ${PRODUCT_NAME} ${VERSION} on your computer.$\r$\n$\r$\nClick Next to continue, or Cancel to exit Setup."
  !insertmacro MUI_PAGE_WELCOME
!macroend

!macro customInstall
  WriteRegStr SHELL_CONTEXT "${INKWELL_CAPABILITIES}" "ApplicationName" "Inkwell PDF"
  WriteRegStr SHELL_CONTEXT "${INKWELL_CAPABILITIES}" "ApplicationDescription" "Read, fill in, mark up and sign PDFs."
  WriteRegStr SHELL_CONTEXT "${INKWELL_CAPABILITIES}" "ApplicationIcon" "$appExe,0"
  WriteRegStr SHELL_CONTEXT "${INKWELL_CAPABILITIES}\FileAssociations" ".pdf" "PDF Document"
  WriteRegStr SHELL_CONTEXT "Software\RegisteredApplications" "Inkwell PDF" "${INKWELL_CAPABILITIES}"
  ; Tell Explorer the associations changed (SHCNE_ASSOCCHANGED).
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

!macro customUnInstall
  ; An update runs the old uninstaller first; the new version writes these keys again.
  ${ifNot} ${isUpdated}
    DeleteRegValue SHELL_CONTEXT "Software\RegisteredApplications" "Inkwell PDF"
    DeleteRegKey SHELL_CONTEXT "Software\NexusSin\Inkwell PDF"
    DeleteRegKey /ifempty SHELL_CONTEXT "Software\NexusSin"
    System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
  ${endIf}
!macroend

; The finish page: electron-builder's "Run Inkwell PDF" box, plus an unticked box that opens Default apps.
!macro customFinishPage
  Function StartApp
    ${if} ${isUpdated}
      StrCpy $1 "--updated"
    ${else}
      StrCpy $1 ""
    ${endif}
    ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" "$1"
  FunctionEnd

  Function OpenDefaultApps
    ; Windows 11 can open Inkwell's own page in Default apps (HKCU or HKLM registration, by install mode);
    ; Windows 10 ignores the query and shows the list.
    ${if} $installMode == "all"
      StrCpy $1 "registeredAppMachine"
    ${else}
      StrCpy $1 "registeredAppUser"
    ${endif}
    ${StdUtils.ExecShellAsUser} $0 "ms-settings:defaultapps?$1=Inkwell%20PDF" "open" ""
  FunctionEnd

  !define MUI_FINISHPAGE_RUN
  !define MUI_FINISHPAGE_RUN_FUNCTION "StartApp"
  !define MUI_FINISHPAGE_SHOWREADME
  !define MUI_FINISHPAGE_SHOWREADME_TEXT "Make Inkwell PDF my default PDF app (opens Settings)"
  !define MUI_FINISHPAGE_SHOWREADME_FUNCTION "OpenDefaultApps"
  !define MUI_FINISHPAGE_SHOWREADME_NOTCHECKED
  !insertmacro MUI_PAGE_FINISH
!macroend
