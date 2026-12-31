// Windows Script Host. Only invoked by cscript with fixed arguments.
var args=WScript.Arguments;
var fs=new ActiveXObject('Scripting.FileSystemObject');
var link=new ActiveXObject('WScript.Shell').CreateShortcut(args(0));
if(fs.FileExists(args(0)) && (link.Description!=='agy-kimine' ||
   fs.GetFile(link.TargetPath).ShortPath.toLowerCase()!==fs.GetFile(args(1)).ShortPath.toLowerCase()))WScript.Quit(2);
if(args(3)==='add'){
  link.TargetPath=args(1);
  link.Arguments='"'+args(2)+'"';
  link.WorkingDirectory=args(2);
  link.Description='agy-kimine';
  link.Save();
}else if(fs.FileExists(args(0)))fs.DeleteFile(args(0));
