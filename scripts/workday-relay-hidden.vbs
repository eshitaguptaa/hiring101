' Runs "npm run workday:relay" with no window (started every 15 min by the "Hiring101 Workday relay" scheduled task).
' Output is appended to storage\workday-relay.log.
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
sh.CurrentDirectory = fso.GetParentFolderName(fso.GetParentFolderName(WScript.ScriptFullName))
sh.Run "cmd /c npm run --silent workday:relay >> storage\workday-relay.log 2>&1", 0, True
