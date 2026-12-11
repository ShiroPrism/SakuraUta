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
  StrCpy $R8 "1"
  ${IfNot} ${isUpdated}
    ${IfNot} ${Silent}
      ${If} ${Cmd} 'MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "是否同时删除用户数据（设置、索引数据库、词典与缓存）？$\r$\nDelete user data (settings, index DB, dictionaries, and cache)?" IDYES'
        StrCpy $R8 "0"
      ${EndIf}
    ${Else}
      ClearErrors
      ${GetParameters} $R0
      ${GetOptions} $R0 "--delete-app-data" $R1
      ${IfNot} ${Errors}
        StrCpy $R8 "0"
      ${EndIf}
    ${EndIf}
  ${EndIf}

  SetOutPath $TEMP
  ${If} $R8 == "1"
    FindFirst $R1 $R2 "$INSTDIR\*.*"
    ${DoWhile} $R2 != ""
      ${If} $R2 != "."
      ${AndIf} $R2 != ".."
      ${AndIf} $R2 != "data"
      ${AndIf} $R2 != "user-data"
        ${If} ${FileExists} "$INSTDIR\$R2\*.*"
          RMDir /r "$INSTDIR\$R2"
        ${Else}
          Delete "$INSTDIR\$R2"
        ${EndIf}
      ${EndIf}
      FindNext $R1 $R2
    ${Loop}
    FindClose $R1
    RMDir "$INSTDIR"
  ${Else}
    RMDir /r "$INSTDIR"
  ${EndIf}
!macroend
