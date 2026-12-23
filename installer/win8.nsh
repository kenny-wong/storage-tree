; The Windows 8.1 build (32-bit and 64-bit).
!include WinVer.nsh

!macro customInit
  ${IfNot} ${AtLeastWin8.1}
    MessageBox MB_OK|MB_ICONSTOP "This setup of Storage Tree needs Windows 8.1 or later." /SD IDOK
    Quit
  ${EndIf}
!macroend
