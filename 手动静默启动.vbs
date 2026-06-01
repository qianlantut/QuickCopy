Set WshShell = CreateObject("WScript.Shell")
' 参数 0 表示隐藏窗口，False 表示不等待脚本执行完毕就退出
WshShell.Run "pythonw.exe server.pyw", 0, False
