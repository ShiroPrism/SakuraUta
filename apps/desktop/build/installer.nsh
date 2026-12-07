!macro customInit
  ; Only pick a non-C default drive on fresh installs without /D= override.
  ${If} $perUserInstallationFolder == ""
    !insertmacro GetDParameter $R0
    ${If} $R0 == ""
      System::Call 'kernel32::GetDriveTypeW(w "D:\") i .r0'
      ${If} $0 == 3
        StrCpy $INSTDIR "D:\${APP_FILENAME}"
      ${Else}
        System::Call 'kernel32::GetDriveTypeW(w "E:\") i .r0'
        ${If} $0 == 3
          StrCpy $INSTDIR "E:\${APP_FILENAME}"
        ${Else}
          System::Call 'kernel32::GetDriveTypeW(w "F:\") i .r0'
          ${If} $0 == 3
            StrCpy $INSTDIR "F:\${APP_FILENAME}"
          ${EndIf}
        ${EndIf}
      ${EndIf}
    ${EndIf}
  ${EndIf}
!macroend

!macro customRemoveFiles
  StrCpy $R9 "1"
  ${IfNot} ${isUpdated}
    ${IfNot} ${Silent}
      ${If} ${Cmd} 'MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "是否同时删除用户数据（设置、索引数据库、词典与缓存）？" IDYES'
        StrCpy $R9 "0"
      ${EndIf}
    ${Else}
      ClearErrors
      ${GetParameters} $R0
      ${GetOptions} $R0 "--delete-app-data" $R1
      ${IfNot} ${Errors}
        StrCpy $R9 "0"
      ${EndIf}
    ${EndIf}
  ${EndIf}

  SetOutPath $TEMP
  ${If} $R9 == "1"
    FindFirst $R1 $R2 "$INSTDIR\*.*"
    ${DoWhile} $R2 != ""
      ${If} $R2 != "."
      ${AndIf} $R2 != ".."
      ${AndIf} $R2 != "data"
      ${AndIf} $R2 != "user-data"
        IfFileExists "$INSTDIR\$R2\*.*" 0 +3
          RMDir /r "$INSTDIR\$R2"
          Goto +2
          Delete "$INSTDIR\$R2"
      ${EndIf}
      FindNext $R1 $R2
    ${Loop}
    FindClose $R1
    RMDir "$INSTDIR"
  ${Else}
    RMDir /r "$INSTDIR"
  ${EndIf}
!macroend
