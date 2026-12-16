Unicode True
Name "HELYS"
Caption "HELYS — Mise à jour 1.1.0"
OutFile "release/HELYS-Setup-1.1.0.exe"
InstallDir "$LOCALAPPDATA\Diyafa"
RequestExecutionLevel user
SetCompressor /SOLID lzma

!include "MUI2.nsh"

!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TITLE "Mettre à jour HELYS"
!define MUI_WELCOMEPAGE_TEXT "Cette mise à jour installe HELYS 1.1.0. Si le logiciel est déjà sur ce PC, il est remplacé. Vos chambres, clients, caisse et réservations restent. Fermez HELYS avant de continuer."
!define MUI_FINISHPAGE_RUN "$INSTDIR\HELYS.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Ouvrir HELYS"
!define MUI_FINISHPAGE_TITLE "Mise à jour terminée"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "French"

VIProductVersion "1.1.0.0"
VIAddVersionKey "ProductName" "HELYS"
VIAddVersionKey "FileDescription" "HELYS — Mise à jour"
VIAddVersionKey "FileVersion" "1.1.0"
VIAddVersionKey "ProductVersion" "1.1.0"
VIAddVersionKey "LegalCopyright" "HELYS"

Function .onInit
  IfFileExists "$LOCALAPPDATA\Diyafa\Diyafa.exe" useOld
  IfFileExists "$LOCALAPPDATA\Diyafa\ILVANCE.exe" useOld
  IfFileExists "$LOCALAPPDATA\Diyafa\HELYS.exe" useOld
  IfFileExists "$LOCALAPPDATA\ILVANCE\ILVANCE.exe" useMid
  IfFileExists "$LOCALAPPDATA\HELYS\HELYS.exe" useNew
  Goto done
  useOld:
    StrCpy $INSTDIR "$LOCALAPPDATA\Diyafa"
    Goto done
  useMid:
    StrCpy $INSTDIR "$LOCALAPPDATA\ILVANCE"
    Goto done
  useNew:
    StrCpy $INSTDIR "$LOCALAPPDATA\HELYS"
  done:
FunctionEnd

Section "Install"
  SetOutPath "$INSTDIR"
  File /r "release/win-unpacked/*.*"
  Delete "$INSTDIR\Diyafa.exe"
  Delete "$DESKTOP\Diyafa.lnk"
  RMDir /r "$SMPROGRAMS\Diyafa"
  CreateDirectory "$SMPROGRAMS\HELYS"
  CreateShortCut "$SMPROGRAMS\HELYS\HELYS.lnk" "$INSTDIR\HELYS.exe"
  CreateShortCut "$DESKTOP\HELYS.lnk" "$INSTDIR\HELYS.exe"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\HELYS" "DisplayName" "HELYS"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\HELYS" "UninstallString" "$INSTDIR\Uninstall.exe"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\HELYS" "DisplayIcon" "$INSTDIR\HELYS.exe"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\HELYS" "Publisher" "HELYS"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\HELYS" "DisplayVersion" "1.1.0"
SectionEnd

Section "Uninstall"
  Delete "$DESKTOP\HELYS.lnk"
  Delete "$DESKTOP\Diyafa.lnk"
  RMDir /r "$SMPROGRAMS\HELYS"
  RMDir /r "$SMPROGRAMS\Diyafa"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir /r "$INSTDIR"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\HELYS"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Diyafa"
SectionEnd
