Set WshShell = CreateObject("WScript.Shell")
' 参数 0 表示隐藏窗口，False 表示不等待脚本执行完毕就退出
Set FSO = CreateObject("Scripting.FileSystemObject")
ScriptDir = FSO.GetParentFolderName(WScript.ScriptFullName)
RootDir = FSO.GetParentFolderName(ScriptDir)
ServerPath = FSO.BuildPath(FSO.BuildPath(RootDir, "native"), "server.pyw")
WshShell.Run "pythonw.exe """ & ServerPath & """", 0, False
