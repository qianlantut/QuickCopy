Set WshShell = CreateObject("WScript.Shell")

ScriptPath = WScript.ScriptFullName
ScriptDir = Left(ScriptPath, InStrRev(ScriptPath, "\") - 1)
StarterPath = ScriptDir & "\start_server_task.ps1"

Command = "powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -Command " & _
  """Start-Process -FilePath 'powershell.exe' -ArgumentList '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File """"" & Replace(StarterPath, "'", "''") & """""' -WindowStyle Hidden"""

WshShell.Run Command, 0, False
