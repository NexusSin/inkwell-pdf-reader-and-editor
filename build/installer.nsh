; NSIS additions for the Morax installer (included by electron-builder; see electron-builder.yml, nsis.include).
;
; Windows does not let an installer make itself the default PDF app: the person has to pick it in Settings.
; So the installer registers Morax as a PDF handler (electron-builder writes the "PDF Document" ProgID and
; OpenWithProgids), lists it under Default apps (Capabilities + RegisteredApplications, below), and the finish
; page offers to open Settings > Default apps.
;
; File Explorer shows no picture of a PDF's first page unless a thumbnail handler is registered for it.
; resources\morax-thumbnails.dll (built from native/windows-thumbnails) is one. It is registered on Morax's own
; "PDF Document" ProgID only, so it is used while Morax is the PDF app and other apps' handlers are left alone.
; Explorer runs it in a separate COM Surrogate process (DisableProcessIsolation is deliberately not set).

!define MORAX_CAPABILITIES "Software\NexusSin\Morax\Capabilities"
!define MORAX_THUMBS_CLSID "{47477C1F-91E6-4AA7-88A2-EC6FBAC86CAC}"
!define MORAX_THUMBS_KEY "Software\Classes\CLSID\${MORAX_THUMBS_CLSID}"
!define MORAX_THUMBS_DLL "$INSTDIR\resources\morax-thumbnails.dll"
!define MORAX_THUMBS_SHELLEX "Software\Classes\PDF Document\ShellEx\{e357fccd-a995-4576-b01f-234630154e96}"   ; IThumbnailProvider

; The welcome page, with the tall picture (installerSidebar.bmp). An update skips it, as it skips the license.
!macro customWelcomePage
  !insertmacro skipPageIfUpdated
  !define MUI_WELCOMEPAGE_TITLE "Welcome to ${PRODUCT_NAME} Setup"
  !define MUI_WELCOMEPAGE_TEXT "This will install ${PRODUCT_NAME} ${VERSION} on your computer.$\r$\n$\r$\nClick Next to continue, or Cancel to exit Setup."
  !insertmacro MUI_PAGE_WELCOME
!macroend

; Morax was called Inkwell PDF up to 1.4.0, installed in a folder of that name. It keeps the appId, so electron-builder
; finds that install and updates it (its uninstaller runs first, with --updated), but would put Morax in the old
; folder, or in a Morax folder inside it (instFilesPre adds one to a folder whose name lacks it). Morax goes in a
; Morax folder beside the old one instead: here before the pages, and again after them (the install-mode page reads
; the old folder back from the registry).
!macro moraxFolder
  Push $R9
  StrCpy $R9 "$INSTDIR" "" -12
  ${if} $R9 == "\Inkwell PDF"
    StrCpy $R9 "$INSTDIR" -12
    StrCpy $INSTDIR "$R9\Morax"
  ${endIf}
  Pop $R9
!macroend

!macro customInit
  !insertmacro moraxFolder
!macroend

!macro customPageAfterChangeDir
  Page custom moraxFolderPage
  Function moraxFolderPage
    !insertmacro moraxFolder
    Abort   ; (nothing to show: the page only corrects the folder)
  FunctionEnd
!macroend

!macro customInstall
  ; What the Inkwell PDF install left under its old name goes: its Default apps entry and settings key, its shortcuts
  ; (its uninstaller removes them too), its thumbnail handler's old file, and its folder: whole where it still holds
  ; the old program, else only if empty (RMDir leaves a folder that is not). The thumbnail handler is registered again
  ; below, on the same class id, at this folder's DLL.
  DeleteRegValue SHELL_CONTEXT "Software\RegisteredApplications" "Inkwell PDF"
  DeleteRegKey SHELL_CONTEXT "Software\NexusSin\Inkwell PDF"
  Delete "$SMPROGRAMS\Inkwell PDF.lnk"
  Delete "$DESKTOP\Inkwell PDF.lnk"
  Delete /REBOOTOK "$INSTDIR\resources\inkwell-thumbnails.dll"
  ${if} ${FileExists} "$INSTDIR\..\Inkwell PDF\inkwell-pdf.exe"
  ${orIf} ${FileExists} "$INSTDIR\..\Inkwell PDF\Uninstall Inkwell PDF.exe"
    RMDir /r /REBOOTOK "$INSTDIR\..\Inkwell PDF"
  ${endIf}
  Delete /REBOOTOK "$INSTDIR\..\Inkwell PDF\resources\inkwell-thumbnails.dll"
  RMDir "$INSTDIR\..\Inkwell PDF\resources"
  RMDir "$INSTDIR\..\Inkwell PDF"
  WriteRegStr SHELL_CONTEXT "${MORAX_CAPABILITIES}" "ApplicationName" "Morax"
  WriteRegStr SHELL_CONTEXT "${MORAX_CAPABILITIES}" "ApplicationDescription" "Read, fill in, mark up and sign PDFs."
  WriteRegStr SHELL_CONTEXT "${MORAX_CAPABILITIES}" "ApplicationIcon" "$appExe,0"
  WriteRegStr SHELL_CONTEXT "${MORAX_CAPABILITIES}\FileAssociations" ".pdf" "PDF Document"
  WriteRegStr SHELL_CONTEXT "Software\RegisteredApplications" "Morax" "${MORAX_CAPABILITIES}"
  ; A build made without the DLL (a local npm run dist:win) simply has no previews.
  ${if} ${FileExists} "${MORAX_THUMBS_DLL}"
    WriteRegStr SHELL_CONTEXT "${MORAX_THUMBS_KEY}" "" "Morax thumbnails"
    WriteRegStr SHELL_CONTEXT "${MORAX_THUMBS_KEY}\InprocServer32" "" "${MORAX_THUMBS_DLL}"
    WriteRegStr SHELL_CONTEXT "${MORAX_THUMBS_KEY}\InprocServer32" "ThreadingModel" "Apartment"
    WriteRegStr SHELL_CONTEXT "${MORAX_THUMBS_SHELLEX}" "" "${MORAX_THUMBS_CLSID}"
  ${endIf}
  ; Tell Explorer the associations changed (SHCNE_ASSOCCHANGED).
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

!macro customUnInstall
  ; An update runs the old uninstaller first; the new version writes these keys again.
  ${ifNot} ${isUpdated}
    DeleteRegValue SHELL_CONTEXT "Software\RegisteredApplications" "Morax"
    DeleteRegKey SHELL_CONTEXT "Software\NexusSin\Morax"
    DeleteRegKey /ifempty SHELL_CONTEXT "Software\NexusSin"
    DeleteRegKey SHELL_CONTEXT "${MORAX_THUMBS_SHELLEX}"
    DeleteRegKey SHELL_CONTEXT "${MORAX_THUMBS_KEY}"
    ; The COM Surrogate may still have the DLL loaded for a while; then it is removed at the next restart.
    Delete "${MORAX_THUMBS_DLL}"
    ${if} ${FileExists} "${MORAX_THUMBS_DLL}"
      Delete /REBOOTOK "${MORAX_THUMBS_DLL}"
    ${endIf}
    System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
  ${endIf}
!macroend

; The finish page: electron-builder's "Run Morax" box, plus an unticked box that opens Default apps.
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
    ; Windows 11 can open Morax's own page in Default apps (HKCU or HKLM registration, by install mode);
    ; Windows 10 ignores the query and shows the list.
    ${if} $installMode == "all"
      StrCpy $1 "registeredAppMachine"
    ${else}
      StrCpy $1 "registeredAppUser"
    ${endif}
    ${StdUtils.ExecShellAsUser} $0 "ms-settings:defaultapps?$1=Morax%20PDF" "open" ""
  FunctionEnd

  !define MUI_FINISHPAGE_RUN
  !define MUI_FINISHPAGE_RUN_FUNCTION "StartApp"
  !define MUI_FINISHPAGE_SHOWREADME
  !define MUI_FINISHPAGE_SHOWREADME_TEXT "Make Morax my default PDF app (opens Settings)"
  !define MUI_FINISHPAGE_SHOWREADME_FUNCTION "OpenDefaultApps"
  !define MUI_FINISHPAGE_SHOWREADME_NOTCHECKED
  !insertmacro MUI_PAGE_FINISH
!macroend
