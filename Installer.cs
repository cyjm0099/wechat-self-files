using System;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Text;
using System.Drawing;
using System.Security.Cryptography;
using System.Threading;
using System.Windows.Forms;
using System.Diagnostics;
using System.Collections.Generic;
using System.Threading.Tasks;
[assembly:AssemblyTitle("微信个人工作助手安装向导")]
[assembly:AssemblyVersion("1.9.0.1")]
class Install : Form {
#if PERSONAL
  const bool PrivateEdition=true;
  const string FolderName="WeChatSelfPersonal";
  const string Edition="自用版 · 沿用原工作区与查找范围";
#else
  const bool PrivateEdition=false;
  const string FolderName="WeChatSelf";
  const string Edition="公开测试版 · 默认仅搜索工作区";
#endif
  static string App="微信取件.exe";
  TextBox dir=new TextBox();
  Button start=new Button(),browse=new Button();
  Label msg=new Label();
  CheckBox shortcut=new CheckBox();
  ProgressBar progress=new ProgressBar();
  bool busy;
  static string Digest(byte[] b){using(var sha=SHA256.Create())return BitConverter.ToString(sha.ComputeHash(b)).Replace("-","");}
  static void Require(bool ok,string note){if(!ok)throw new InvalidDataException(note);}
  static void ValidatePath(string dest){
    Require(Path.IsPathRooted(dest)&&!dest.StartsWith("\\")&&dest.Length<=175&&dest.Length>3&&dest.IndexOf(':',2)<0&&Path.GetFullPath(dest)==dest,"请选择较短的本机文件夹，不能选择磁盘根目录。");
    Require(new DriveInfo(Path.GetPathRoot(dest)).DriveType==DriveType.Fixed,"请安装在本机固定磁盘。");
    for(var d=new DirectoryInfo(dest);d!=null;d=d.Parent){
      if(d.Exists)Require((d.Attributes&FileAttributes.ReparsePoint)==0,"不能安装到链接目录。");
      Require(d.Name.Trim()==d.Name&&!d.Name.EndsWith("."),"路径末尾不能有空格或点。");
    }
  }
  static string Resolve(string dest,string entry){
    Require(!String.IsNullOrEmpty(entry)&&!entry.Contains(":")&&!entry.Contains("\\")&&!entry.StartsWith("/")&&!entry.Contains("..")&&!entry.EndsWith("/")&&!entry.StartsWith("private/",StringComparison.OrdinalIgnoreCase)&&!entry.StartsWith("待发送/"),"安装包路径无效。");
    var file=Path.GetFullPath(Path.Combine(dest,entry));
    Require(file.StartsWith(dest+"\\",StringComparison.OrdinalIgnoreCase)&&file.Length<255,"安装路径过长或无效，请缩短目录名。");
    return file;
  }
  static void NoLinks(string file){
    for(var dir=new DirectoryInfo(Path.GetDirectoryName(file));dir!=null;dir=dir.Parent)
      if(dir.Exists)Require((dir.Attributes&FileAttributes.ReparsePoint)==0,"安装目录包含链接，请选择其他目录。");
    if(File.Exists(file))Require((File.GetAttributes(file)&FileAttributes.ReparsePoint)==0,"现有文件为链接，停止升级。");
  }
  static bool SameFile(string a,string b){
    return File.Exists(a)&&File.Exists(b)&&Digest(File.ReadAllBytes(a))==Digest(File.ReadAllBytes(b));
  }
  static void Apply(string dest,Action<int> update,bool simulate=false){
    ValidatePath(dest);
    var suffix=Guid.NewGuid().ToString("N").Substring(0,8);
    var staging=dest+".install-"+suffix;
    var backup=dest+".backup-"+suffix;
    var id=Digest(Encoding.UTF8.GetBytes((dest+"\\").ToUpperInvariant())).Substring(0,16);
    bool own;
    using(var guard=new Mutex(true,@"Local\WeChatSelfTray-"+id,out own)){
      Require(own,"请先右击托盘图标，选择退出微信取件，再升级。");
      var existing=Directory.Exists(dest)&&Directory.GetFileSystemEntries(dest).Length>0;
      var guardPath=Path.Combine(dest,@"private\listener.guard.sqlite");
      if(File.Exists(guardPath)){
        NoLinks(guardPath);
        try{using(File.Open(guardPath,FileMode.Open,FileAccess.Read,FileShare.None)){}}
        catch(IOException){throw new InvalidDataException("原监听仍在运行，请退出旧版后再升级。");}
      }
      Require(!existing||(File.Exists(Path.Combine(dest,"wechat.cjs"))&&File.Exists(Path.Combine(dest,"tray-agent.cjs"))&&File.Exists(Path.Combine(dest,"workspace-rules.md"))),"目录非空且未识别为此助手。请新建空文件夹，或选择原安装目录。");
      Require(!Directory.Exists(staging)&&!Directory.Exists(backup),"临时目录冲突，请重试。");
      var moves=new List<string>();var entries=new List<string>();
      try{
        Directory.CreateDirectory(staging);
        using(var stream=Assembly.GetExecutingAssembly().GetManifestResourceStream("app.zip"))
        using(var zip=new ZipArchive(stream,ZipArchiveMode.Read)){
          int n=0;var seen=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
          foreach(var item in zip.Entries){
            Require(seen.Add(item.FullName),"安装包包含同名文件。");
            var file=Resolve(staging,item.FullName);var to=Resolve(dest,item.FullName);
            NoLinks(to);Require(!Directory.Exists(to),"存在与程序文件同名的目录，未更新。");
            Directory.CreateDirectory(Path.GetDirectoryName(file));
            using(var source=item.Open())using(var sink=File.Open(file,FileMode.CreateNew,FileAccess.Write))source.CopyTo(sink);
            Require(new FileInfo(file).Length==item.Length,"安装包解压失败。");
            entries.Add(item.FullName);update(5+60*(++n)/zip.Entries.Count);
          }
        }
        foreach(string f in new[]{App,"runtime/node.exe","onboard.cjs","tray-agent.cjs","workspace-rules.md","node_modules/qrcode-terminal/package.json"})
          Require(File.Exists(Resolve(staging,f)),"安装包不完整。");
        if(existing){
          Require(SameFile(Resolve(staging,"workspace-rules.md"),Resolve(dest,"workspace-rules.md")),"原工作区规则或版本不匹配，已取消。请核对个人版和公开版。");
          var meta=Resolve(dest,"edition.txt");
          Require(!File.Exists(meta)||SameFile(meta,Resolve(staging,"edition.txt")),"不能跨版本类型覆盖安装。");
          var original=Path.Combine(dest,App);
          if(File.Exists(original)){
            var info=FileVersionInfo.GetVersionInfo(original);
            Require(new Version(info.FileMajorPart,info.FileMinorPart,info.FileBuildPart,info.FilePrivatePart)<=Assembly.GetExecutingAssembly().GetName().Version,"检测到更高版本，已阻止降级。");
          }
        }
        var ps=new ProcessStartInfo(Resolve(staging,"runtime/node.exe"),"\""+Resolve(staging,"onboard.cjs")+"\" --preflight");
        ps.UseShellExecute=false;ps.CreateNoWindow=true;ps.WorkingDirectory=staging;
        foreach(var k in new[]{"NODE_OPTIONS","NODE_PATH","WECHAT_SELF_SECRET"})ps.EnvironmentVariables.Remove(k);
        using(var child=Process.Start(ps)){Require(child.WaitForExit(20000)&&child.ExitCode==0,"内置运行环境自检失败，原程序未更新。");}
        int i=0;
        foreach(var name in entries){
          var file=Resolve(dest,name);var temp=Resolve(staging,name);var old=Resolve(backup,name);
          NoLinks(file);Directory.CreateDirectory(Path.GetDirectoryName(file));
          if(File.Exists(file)){
            Directory.CreateDirectory(Path.GetDirectoryName(old));File.Replace(temp,file,old,true);
          }else File.Move(temp,file);
          moves.Add(name);
          if(simulate&&moves.Count==4)throw new InvalidDataException("ROLLBACK_TEST");
          update(65+35*(++i)/entries.Count);
        }
      }catch{
        moves.Reverse();bool complete=true;
        foreach(var name in moves)try{
          var file=Resolve(dest,name);var old=Resolve(backup,name);
          if(File.Exists(old))File.Replace(old,file,null,true);
          else File.Delete(file);
        }catch{complete=false;}
        if(!complete)throw new InvalidDataException("未能完整回滚，请保留同级目录 "+Path.GetFileName(backup)+" 并退出旧程序。");
        throw;
      }finally{
        if(Path.GetDirectoryName(staging)==Path.GetDirectoryName(dest)&&staging==dest+".install-"+suffix&&Directory.Exists(staging))
          try{Directory.Delete(staging,true);}catch{}
      }
    }
  }
  static Color teal=Color.FromArgb(0,117,84);
  Label LabelAt(string text,int y,int size,bool bold){
    var l=new Label{Text=text,Font=new Font("Microsoft YaHei UI",size,bold?FontStyle.Bold:FontStyle.Regular),ForeColor=Color.FromArgb(21,51,47)};
    l.SetBounds(32,y,525,size>=18?49:48);Controls.Add(l);return l;
  }
  void ButtonAt(Button b,string text,int x,int y,int w){
    b.Text=text;b.FlatStyle=FlatStyle.Flat;b.BackColor=teal;b.ForeColor=Color.White;b.FlatAppearance.BorderSize=0;
    b.SetBounds(x,y,w,43);Controls.Add(b);
  }
  public Install(){
    Text="微信个人工作助手 · 安装与升级";StartPosition=FormStartPosition.CenterScreen;Font=new Font("Microsoft YaHei UI",10);
    FormBorderStyle=FormBorderStyle.FixedDialog;MaximizeBox=false;ClientSize=new Size(598,455);BackColor=Color.White;
    LabelAt("1.9 Beta 1     /     "+Edition,23,10,true).ForeColor=teal;
    LabelAt("微信个人工作助手",61,20,true);
    LabelAt("首次安装请选空目录。升级请先退出旧程序，再选原目录。",130,10,false);
    dir.SetBounds(35,184,405,38);Controls.Add(dir);dir.Text=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"Programs",FolderName);
    ButtonAt(browse,"浏览…",453,176,104);
#if PERSONAL
    dir.Text=String.Empty;
    var legacy=Path.GetFullPath(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,@"..\work\WeChatSelf"));
    if(File.Exists(Path.Combine(legacy,"workspace-rules.md"))&&File.Exists(Path.Combine(legacy,"tray-agent.cjs")))dir.Text=legacy;
#endif
    browse.Click+=(s,e)=>{using(var f=new FolderBrowserDialog())if(f.ShowDialog(this)==DialogResult.OK)dir.Text=f.SelectedPath;};
    shortcut.Text="创建桌面快捷方式";shortcut.Checked=true;shortcut.SetBounds(35,234,475,30);Controls.Add(shortcut);
    msg=LabelAt(PrivateEdition?"请先选择原 WeChatSelf 文件夹，保留绑定和自启。":"内置运行环境。安装保留原有的绑定、授权目录和文件。",279,10,false);
    progress.SetBounds(35,334,520,7);Controls.Add(progress);
    ButtonAt(start,"安装并打开",325,374,231);
    start.Click+=(s,e)=>Run();FormClosing+=(s,e)=>{if(busy)e.Cancel=true;};
  }
  async void Run(){
    if(busy)return;
    string path=dir.Text.Trim().TrimEnd('\\');
    try{
      ValidatePath(path);
      if(Directory.Exists(path)&&Directory.GetFileSystemEntries(path).Length>0&&MessageBox.Show(this,"将更新此目录的程序文件并保留旧版备份。请确认已退出所有监听窗口。继续吗？","升级确认",MessageBoxButtons.OKCancel)!=DialogResult.OK)return;
      busy=true;dir.Enabled=shortcut.Enabled=start.Enabled=browse.Enabled=false;msg.Text="正在解压和检查本机运行环境…";
      await Task.Run(()=>Apply(path,v=>BeginInvoke((Action)(()=>{progress.Value=v;if(v>65)msg.Text="正在安装程序…";}))));
      var app=Path.Combine(path,App);
      if(shortcut.Checked)try{
        var desktop=Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
        string linkName=PrivateEdition?"微信个人工作助手（自用版）.lnk":"微信个人工作助手.lnk";
        var linkFile=Path.Combine(desktop,linkName);
        if(!File.Exists(linkFile)){
          dynamic shell=Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
          dynamic link=shell.CreateShortcut(linkFile);link.TargetPath=app;link.WorkingDirectory=path;link.Save();
        }
      }catch{MessageBox.Show(this,"已安装，但无法创建桌面快捷方式。可在安装目录打开微信取件.exe。");}
      Process.Start(new ProcessStartInfo(app){UseShellExecute=false,WorkingDirectory=path});
      busy=false;Close();
    }catch(Exception e){
      msg.Text=e is InvalidDataException?e.Message:"安装或启动未完成。请确认目录可写，旧版已退出，且磁盘空间充足。";
      busy=false;dir.Enabled=shortcut.Enabled=start.Enabled=browse.Enabled=true;
    }
  }
  [STAThread]static int Main(string[] args){
#if TEST_INSTALL
    if(args.Length==2){
      try{Apply(Path.GetFullPath(args[1]),v=>{},args[0]=="rollback");return 0;}
      catch(Exception ex){Console.Error.WriteLine(ex.Message);return 3;}
    }
#endif
    Application.EnableVisualStyles();Application.SetCompatibleTextRenderingDefault(false);Application.Run(new Install());return 0;
  }
}
