; The ordinary build runs on 64-bit Windows 10 and later only: say so instead
; of installing an app that can't start.
!include WinVer.nsh
!include x64.nsh

!macro customInit
  ${IfNot} ${AtLeastWin10}
  ${OrIfNot} ${RunningX64}
    MessageBox MB_OK|MB_ICONSTOP "This setup of Storage Tree needs 64-bit Windows 10 or later.$\r$\n$\r$\nFor Windows 8.1, use the setup file whose name ends in -win8." /SD IDOK
    Quit
  ${EndIf}
!macroend
