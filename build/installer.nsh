!macro customCheckAppRunning
  ; Ask a running copy to close before its files are replaced.
  nsExec::Exec 'taskkill /im "${APP_EXECUTABLE_FILENAME}"'
  Pop $0
  ; Its name before it was called EasyToAnimate.
  nsExec::Exec 'taskkill /im "Drive Recorder.exe"'
  Pop $0
  Sleep 800
!macroend
