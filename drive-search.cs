using System;
using System.IO;
using System.Text;
using System.Collections.Generic;
using System.Diagnostics;
using System.Text.RegularExpressions;

// Read directory metadata only. User-supplied search terms are never compiled as expressions.
public sealed class DriveLookup {
  static readonly FileAttributes Banned = FileAttributes.ReparsePoint | FileAttributes.System |
    FileAttributes.Hidden | FileAttributes.Offline | FileAttributes.Encrypted | FileAttributes.Device;
  static readonly Regex Excluded = new Regex(
    @"^(Windows|Windows\.old|Program Files(?: \(x86\))?|ProgramData|AppData|Local Settings|Application Data|Recovery|Documents and Settings|System Volume Information|PerfLogs|MSOCache|WindowsApps|WpSystem|Config\.Msi|Boot|EFI|Drivers|WinSxS|Temp|tmp|cache|caches|node_modules|site-packages|venv|vendor|private|WeChatSelf|03-运行记录|99-临时文件|User Data|profiles?|wxid_.*|xwechat_files|WeChat Files|WeChat|Weixin|Tencent Files|QQ Files|Firefox|Chrome|Chromium|MicrosoftEdge|Edge|BraveSoftware|Opera Software|Mozilla|360Chrome|Bitwarden|KeePass|1Password|钥匙串|微信|微信文件|微信备份|聊天记录|浏览器数据)$",RegexOptions.IgnoreCase|RegexOptions.CultureInvariant);
  static readonly Regex Secret = new Regex(
    @"密码|口令|秘钥|密钥|私钥|助记词|验证码|凭据|令牌|敏感|身份证|银行卡|password|passwd|passphrase|secret|token|cookie|login data|credential|keystore|wallet|mnemonic|api[-_ ]?key|private[-_ ]?key|recovery[-_ ]?key|id_rsa|id_ed25519|auth\.json|masterkey|vault|(?:^|[._ -])(auth|keys?|otp|session|seed|ssh|gpg|pem|pfx|env)(?:$|[._ -])",RegexOptions.IgnoreCase|RegexOptions.CultureInvariant);
  static readonly Regex Unsafe = new Regex(@"[\p{Cc}\p{Cf}~]|^[.$]|[. ]$|^\s|^(?:AGENTS|CLAUDE|GEMINI)\.md$",
    RegexOptions.IgnoreCase|RegexOptions.CultureInvariant);
  static readonly Regex Format = new Regex(@"\.(?:pdf|docx|pptx|xlsx|csv|txt|md|png|jpe?g|webp|zip)$",
    RegexOptions.IgnoreCase|RegexOptions.CultureInvariant);
  static readonly string Home=Environment.GetEnvironmentVariable("USERPROFILE");
  static readonly string Profiles=String.IsNullOrEmpty(Home)?null:Path.GetDirectoryName(Home);
  readonly List<FileInfo> best=new List<FileInfo>();
  readonly Stopwatch timer=Stopwatch.StartNew();
  bool partial=false;
  int total=0;
  string[] terms;
  string exact;
  string[] extensions;
  long from,to;
  int limit=40, skipped=0;
  string mode;
  readonly List<DirectoryInfo> folders=new List<DirectoryInfo>();
  void AddFolder(DirectoryInfo dir){
    foreach(string term in terms)if(dir.Name.IndexOf(term,StringComparison.OrdinalIgnoreCase)<0)return;
    if(dir.Name.Length>150||dir.FullName.Length>550)return;
    total++;
    folders.Add(dir);
    if(folders.Count>limit){folders.Sort((a,b)=>b.LastWriteTimeUtc.CompareTo(a.LastWriteTimeUtc));folders.RemoveAt(limit);}
  }
  static bool Same(string l,string r){return String.Equals(l,r,StringComparison.OrdinalIgnoreCase);}
  static bool Permit(FileSystemInfo v){
    if((v.Attributes&Banned)!=0||Unsafe.IsMatch(v.Name)||Secret.IsMatch(v.Name)||Excluded.IsMatch(v.Name))return false;
    if(v is DirectoryInfo){
      var parent=((DirectoryInfo)v).Parent;
      if(parent!=null&&(Same(parent.FullName,Profiles)||Same(parent.Name,"Users"))&&!Same(v.FullName,Home))return false;
    }
    return true;
  }
  static bool Ancestry(FileInfo f){
    for(var dir=f.Directory;dir!=null&&dir.Parent!=null;dir=dir.Parent)if(!Permit(dir))return false;
    return true;
  }
  void Add(FileInfo file,bool external){
    string n=file.Name;
    if(n.Length>150||!Format.IsMatch(n)|| (exact.Length>0&&!Same(n,exact)))return;
    if(extensions!=null&&extensions.Length>0&&!Array.Exists(extensions,x=>Same(x,Path.GetExtension(n))))return;
    if(mode=="checklist"){
      if(!Array.Exists(terms,x=>n.IndexOf(x,StringComparison.OrdinalIgnoreCase)>=0))return;
    }else foreach(string term in terms)if(n.IndexOf(term,StringComparison.OrdinalIgnoreCase)<0)return;
    if(!Permit(file)||(external&&!Ancestry(file))||!file.Exists||file.Length<1||file.Length>52428800)return;
    long m=(file.LastWriteTimeUtc.Ticks-621355968000000000L)/10000L;
    if(m<from||m>=to)return;
    total++;best.Add(file);
    if(best.Count>limit){best.Sort((a,b)=>b.LastWriteTimeUtc.CompareTo(a.LastWriteTimeUtc));best.RemoveAt(limit);}
  }
  void Walk(DirectoryInfo root){
    var todo=new Stack<DirectoryInfo>();
    todo.Push(root);
    while(todo.Count>0){
      if(timer.ElapsedMilliseconds>45000){partial=true;return;}
      DirectoryInfo dir=todo.Pop();
      try{
        if(dir.Parent!=null&&!Permit(dir))continue;
        foreach(var entry in dir.EnumerateFileSystemInfos()){
          if(timer.ElapsedMilliseconds>45000){partial=true;return;}
          try{
            if(entry is DirectoryInfo){
              if(Permit(entry)){
                if(mode=="folders")AddFolder((DirectoryInfo)entry);
                todo.Push((DirectoryInfo)entry);
              }else skipped++;
            }else if(entry is FileInfo&&mode!="folders"){
              int before=total;
              Add((FileInfo)entry,false);
              if(mode=="collect"&&total==before)skipped++;
              if(mode=="collect"&&total>limit)return;
            }
          }catch(UnauthorizedAccessException){partial=true;}catch(IOException){partial=true;}
        }
      }catch(UnauthorizedAccessException){partial=true;}catch(IOException){partial=true;}
    }
  }
  public static void Run(string[] roots,string[] terms,string exact,long from,long to,string[] paths,bool limited,string[] extensions,string mode){
    var look=new DriveLookup{mode=mode,limit=mode=="collect"?100:40,extensions=extensions,terms=terms,exact=exact??"",from=from,to=to};
    var allowed=new List<string>();
    foreach(string val in roots){
      var root=new DirectoryInfo(val);
      var drive=new DriveInfo(root.Root.FullName);
      if(drive.DriveType!=DriveType.Fixed||!drive.IsReady)continue;
      if(!Same(root.FullName,root.Root.FullName)){
        var test=new FileInfo(Path.Combine(root.FullName,"probe.txt"));
        if(!Ancestry(test))continue;
      }
      allowed.Add(root.FullName.TrimEnd('\\')+"\\");
      if(!limited)look.Walk(root);
    }
    if(limited)foreach(string candidate in paths){
      try{
        if(String.IsNullOrEmpty(candidate)||!Regex.IsMatch(candidate,@"^[a-zA-Z]:\\")||candidate.IndexOf(':',2)>=0)continue;
        var file=new FileInfo(candidate);
        if(!Same(file.FullName,candidate)||!allowed.Exists(x=>candidate.StartsWith(x,StringComparison.OrdinalIgnoreCase)))continue;
        look.Add(file,true);
      }catch(UnauthorizedAccessException){}catch(IOException){}catch(ArgumentException){}
    }
    look.folders.Sort((a,b)=>b.LastWriteTimeUtc.CompareTo(a.LastWriteTimeUtc));
    foreach(var d in look.folders){
      Console.WriteLine("D "+Convert.ToBase64String(Encoding.UTF8.GetBytes(d.FullName))+" 0 "+((d.LastWriteTimeUtc.Ticks-621355968000000000L)/10000L));
    }
    look.best.Sort((a,b)=>b.LastWriteTimeUtc.CompareTo(a.LastWriteTimeUtc));
    foreach(var f in look.best){
      Console.WriteLine("F "+Convert.ToBase64String(Encoding.UTF8.GetBytes(f.FullName))+" "+f.Length+" "+((f.LastWriteTimeUtc.Ticks-621355968000000000L)/10000L));
    }
    Console.WriteLine("END "+look.total+" "+(look.partial?1:0)+" "+allowed.Count+" "+look.skipped);
  }
}
