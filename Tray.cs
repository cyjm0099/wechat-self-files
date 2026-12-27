using System;
using System.Text;
using System.IO;
using System.Windows.Forms;
using System.Diagnostics;
using System.Security.Cryptography;
using System.Threading;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;
using System.Reflection;

[assembly:AssemblyTitle("微信取件")]
[assembly:AssemblyVersion("1.9.0.2")]
namespace SelfFile {
static class Paths {
  internal static readonly string Root=Path.GetFullPath(AppDomain.CurrentDomain.BaseDirectory);
  internal static readonly string Id=BitConverter.ToString(SHA256.Create().ComputeHash(Encoding.UTF8.GetBytes(Root.ToUpperInvariant()))).Replace("-","").Substring(0,16);
  internal static string InApp(string name){return Path.Combine(Root,name);}
  internal static string Node(){
    var runtime=InApp(@"runtime\node.exe");
    if(File.Exists(runtime))return runtime;
    if(Directory.Exists(InApp("runtime")))throw new FileNotFoundException();
    foreach(string n in new[]{Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),@"nodejs\node.exe")})
      if(File.Exists(n))return n;
    foreach(var dir in (Environment.GetEnvironmentVariable("PATH")??"").Split(';')){
      if(!System.Text.RegularExpressions.Regex.IsMatch(dir,@"^[A-Za-z]:\\"))continue;
      var exe=Path.Combine(dir,"node.exe");
      if(File.Exists(exe))return exe;
    }
    throw new FileNotFoundException();
  }
}
// Only access the application-specific generic credential saved from this form.
static class Login {
  [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)]
  struct Credential {
    public uint Flags,Type;
    public string Target,Comment;
    public System.Runtime.InteropServices.ComTypes.FILETIME LastWrite;
    public uint Size;
    public IntPtr Blob;
    public uint Persist,Count;
    public IntPtr Attributes;
    public string Alias,User;
  }
  [DllImport("advapi32.dll",CharSet=CharSet.Unicode,ExactSpelling=true,SetLastError=true)]
  static extern bool CredWriteW(ref Credential value,uint flags);
  [DllImport("advapi32.dll",CharSet=CharSet.Unicode,ExactSpelling=true,SetLastError=true)]
  static extern bool CredReadW(string name,uint type,uint flags,out IntPtr cred);
  [DllImport("advapi32.dll",CharSet=CharSet.Unicode,ExactSpelling=true,SetLastError=true)]
  static extern bool CredDeleteW(string name,uint type,uint flags);
  [DllImport("advapi32.dll")]static extern void CredFree(IntPtr p);
  const uint Generic=1,LocalUserOnThisPC=2;
  static string Key {get{return "WeChatSelf/Tray/"+Paths.Id;}}
  internal static byte[] Get(){
    IntPtr ptr;
    if(!CredReadW(Key,Generic,0,out ptr))return null;
    try{
      var c=(Credential)Marshal.PtrToStructure(ptr,typeof(Credential));
      if(c.Size<1||c.Size>2560||c.Blob==IntPtr.Zero)return null;
      var value=new byte[c.Size];Marshal.Copy(c.Blob,value,0,value.Length);
      return value;
    }finally{CredFree(ptr);}
  }
  internal static bool Save(byte[] value){
    if(value==null||value.Length==0||value.Length>2560)return false;
    var pin=GCHandle.Alloc(value,GCHandleType.Pinned);
    try{
      var c=new Credential{Type=Generic,Target=Key,Comment="微信取件 · 当前 Windows 用户",Size=(uint)value.Length,Blob=pin.AddrOfPinnedObject(),Persist=LocalUserOnThisPC,User="WeChatSelf"};
      if(!CredWriteW(ref c,0))return false;
      byte[] again=Get();
      try{
        if(again==null||again.Length!=value.Length)return false;
        for(int i=0;i<value.Length;i++)if(again[i]!=value[i])return false;
        return true;
      }finally{Wipe(again);}
    }finally{pin.Free();}
  }
  internal static bool Forget(){return CredDeleteW(Key,Generic,0)||Marshal.GetLastWin32Error()==1168;}
  internal static void Wipe(byte[] b){if(b!=null)Array.Clear(b,0,b.Length);}
}
static class Startup {
  internal static string Link {
    get{
      var folder=Environment.GetFolderPath(Environment.SpecialFolder.Startup);
      if(String.IsNullOrEmpty(folder))throw new DirectoryNotFoundException();
      return Path.Combine(folder,"微信取件-"+Paths.Id+".lnk");
    }
  }
  internal static bool Exists(){try{return File.Exists(Link);}catch{return false;}}
  internal static bool Set(bool enabled){
    try{
      if(!enabled){if(File.Exists(Link))File.Delete(Link);return !File.Exists(Link);}
      dynamic shell=Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
      dynamic link=shell.CreateShortcut(Link);
      link.TargetPath=Application.ExecutablePath;
      link.Arguments="--login";
      link.Description="微信取件 · 当前用户登录时显示托盘";
      link.WorkingDirectory=Paths.Root;
      link.Save();
      dynamic check=shell.CreateShortcut(Link);
      return File.Exists(Link)&&String.Equals((string)check.TargetPath,Application.ExecutablePath,StringComparison.OrdinalIgnoreCase)&&(string)check.Arguments=="--login";
    }catch{return false;}
  }
}
class Window : Form {
  [DllImport("user32.dll")]static extern bool DestroyIcon(IntPtr h);
  static readonly Color green=Color.FromArgb(0,121,90),dark=Color.FromArgb(28,45,53),muted=Color.FromArgb(79,98,105);
  public static Icon DrawIcon(Color color){
    using(var b=new Bitmap(48,48))using(var g=Graphics.FromImage(b))using(var brush=new SolidBrush(color))using(var p=new Pen(Color.White,3.8f)){
      g.SmoothingMode=SmoothingMode.AntiAlias;
      g.FillEllipse(brush,1,1,46,46);
      p.StartCap=p.EndCap=LineCap.Round;p.LineJoin=LineJoin.Round;
      g.DrawLine(p,24,11,24,27);
      g.DrawLines(p,new[]{new Point(16,21),new Point(24,29),new Point(32,21)});
      g.DrawLines(p,new[]{new Point(13,30),new Point(13,35),new Point(35,35),new Point(35,30)});
      var h=b.GetHicon();try{return (Icon)Icon.FromHandle(h).Clone();}finally{DestroyIcon(h);}
    }
  }
  readonly NotifyIcon tray=new NotifyIcon();
  readonly Icon good=DrawIcon(green),idle=DrawIcon(Color.FromArgb(105,120,130)),alert=DrawIcon(Color.FromArgb(190,99,15));
  readonly ToolStripMenuItem indicator=new ToolStripMenuItem("等待解锁"),toggle=new ToolStripMenuItem("开始监听");
  readonly TextBox password=new TextBox();
  readonly CheckBox remember=new CheckBox(),auto=new CheckBox();
  readonly Button action=new Button(),forget=new Button(),setup=new Button(),update=new Button();
  readonly Label title=new Label(),note=new Label(),status=new Label(),help=new Label(),summary=new Label(),tag=new Label();
  readonly EventWaitHandle activate;
  readonly System.Windows.Forms.Timer timer=new System.Windows.Forms.Timer();
  Process child;
  byte[] pending;
  bool usingStored,closing,live,working,automatic,initial,waiting,hasSaved,writing;
  string notice="",recent="";
  bool setting;
  DateTime started;
  Font Face(float n,bool bold=false){return new Font("Microsoft YaHei UI",n,bold?FontStyle.Bold:FontStyle.Regular,GraphicsUnit.Point);}
  void LabelAt(Label l,string t,int x,int y,int w,int h,float size,Color color,bool bold=false){
    l.Text=t;l.SetBounds(x,y,w,h);l.TextAlign=ContentAlignment.MiddleLeft;l.Font=Face(size,bold);l.ForeColor=color;Controls.Add(l);
  }
  void Btn(Button b,string text,int x,int y,int w,bool main=false){
    b.Text=text;b.SetBounds(x,y,w,43);b.Font=Face(10,true);b.FlatStyle=FlatStyle.Flat;b.FlatAppearance.BorderSize=0;
    b.ForeColor=main?Color.White:green;b.BackColor=main?green:Color.FromArgb(230,243,237);b.Cursor=Cursors.Hand;Controls.Add(b);
  }
  void Box(CheckBox b,string text,int y){
    b.SetBounds(30,y,470,30);b.Text=text;b.ForeColor=dark;b.Font=Face(10);Controls.Add(b);
  }
  internal Window(EventWaitHandle evt,bool autoLogin,bool test){
    activate=evt;automatic=autoLogin;
    AutoScaleDimensions=new SizeF(96,96);AutoScaleMode=AutoScaleMode.Dpi;
    Text="微信取件 1.9 Beta 2";Icon=good;StartPosition=FormStartPosition.CenterScreen;
    FormBorderStyle=FormBorderStyle.FixedDialog;MaximizeBox=false;BackColor=Color.White;
    ClientSize=new Size(516,548);
    LabelAt(tag,"仅本人微信  /  ClawBot",30,17,448,26,10,green,true);
    LabelAt(title,"微信取件",28,46,450,49,21,dark,true);
    LabelAt(note,"首次使用请点「绑定与查找范围」。已绑定请输入原密码。",30,100,456,48,10,muted);
    password.SetBounds(32,157,452,35);password.Font=Face(13);password.UseSystemPasswordChar=true;password.MaxLength=512;Controls.Add(password);
    Box(remember,"用 Windows 凭据管理器记住密码（仅限本机当前用户）",206);
    Box(auto,"登录 Windows 后自动启动到托盘",238);
    var scopeLabel="见「绑定与查找范围」";
    LabelAt(help,"查找范围 · "+scopeLabel+"。仅接受本人绑定的微信私聊，回复编号会直接发送文件。",30,278,452,52,9.5f,muted);
    Btn(action,"启动监听",32,346,258,true);Btn(forget,"清除记忆和自启",302,346,182);
    LabelAt(status,"等待解锁",30,401,458,55,9.5f,green,true);
    LabelAt(summary,"",30,150,455,49,10,dark,true);summary.Visible=false;
    Btn(setup,"绑定与查找范围",32,467,258);Btn(update,"检查更新",302,467,182);
    setup.Click+=(s,e)=>Configure();update.Click+=(s,e)=>CheckUpdate();
    AcceptButton=action;remember.Checked=true;auto.Checked=true;
    action.Click+=(s,e)=>Toggle();forget.Click+=(s,e)=>Forget();
    remember.CheckedChanged+=(s,e)=>{if(writing)return;
      if(live&&!remember.Checked){writing=true;remember.Checked=true;writing=false;Forget();return;}
      auto.Enabled=remember.Checked;if(!remember.Checked)auto.Checked=false;
    };
    auto.CheckedChanged+=(s,e)=>{
      if(writing||!live||!hasSaved)return;
      if(!Startup.Set(auto.Checked)){writing=true;auto.Checked=Startup.Exists();writing=false;Warn("无法修改登录启动项，请检查 Windows 的启动文件夹权限。");}
      Summary();
    };
    if(test)return;
    remember.Checked=auto.Checked=Startup.Exists();
    if(automatic){Opacity=0;ShowInTaskbar=false;}
    var menu=new ContextMenuStrip();
    indicator.Enabled=false;menu.Items.Add(indicator);menu.Items.Add("显示设置",null,(s,e)=>ShowPanel());
    menu.Items.Add(toggle);toggle.Click+=(s,e)=>Toggle();
    menu.Items.Add("绑定与查找范围",null,(s,e)=>{ShowPanel();Configure();});
    menu.Items.Add("打开待发送目录",null,(s,e)=>OpenFolder("02-待发送文件"));
    menu.Items.Add("打开运行记录",null,(s,e)=>OpenFolder("03-运行记录"));
    menu.Items.Add(new ToolStripSeparator());menu.Items.Add("退出微信取件",null,(s,e)=>Quit());
    tray.ContextMenuStrip=menu;tray.Text=Text;tray.Icon=idle;tray.DoubleClick+=(s,e)=>ShowPanel();tray.Visible=true;
    Shown+=(s,e)=>{if(initial)return;initial=true;
      if(automatic){Hide();Opacity=1;ShowInTaskbar=true;}
      if(automatic&&!Startup.Exists()){Quit();return;}
      byte[] stored=Login.Get();hasSaved=stored!=null;forget.Enabled=hasSaved||Startup.Exists();
      if(hasSaved){remember.Checked=true;auto.Checked=Startup.Exists();Begin(stored,true);}
      else{ShowPanel();password.Focus();if(!automatic&&!File.Exists(Paths.InApp(@"private\private.sqlite")))Configure();else if(automatic)Warn("未找到可用的本机凭据。请重新输入原密码。");}
    };
    FormClosing+=(s,e)=>{
      if(e.CloseReason==CloseReason.WindowsShutDown||e.CloseReason==CloseReason.TaskManagerClosing){closing=true;Shutdown();return;}
      if(closing)return;
      if(live||waiting){e.Cancel=true;Hide();}else{closing=true;Shutdown();}
    };
    Resize+=(s,e)=>{if(WindowState==FormWindowState.Minimized)Hide();};
    timer.Interval=400;
    timer.Tick+=(s,e)=>{
      if(activate.WaitOne(0))ShowPanel();
      if(waiting&&!live&&(DateTime.Now-started).TotalSeconds>30)Fail("启动超时。请核对 Node.js 和绑定目录。");
    };
    timer.Start();
  }
  void Configure(){
    if(setting||waiting)return;
    if(live){
      if(MessageBox.Show(this,"调整授权前需停止监听，未完成的取件可能中断。保存后请重新启动监听。","绑定与查找范围",MessageBoxButtons.OKCancel,MessageBoxIcon.Question)!=DialogResult.OK)return;
      var p=child;
      child=null;live=working=waiting=false;recent="";Summary();Notify("已停止",idle);
      if(p!=null)try{p.StandardInput.Close();p.WaitForExit(1800);}catch{}finally{p.Dispose();}
    }
    setting=true;
    try{
      using(var w=new SetupWindow(false,remember.Checked,auto.Checked)){
        if(w.ShowDialog(this)==DialogResult.OK){
          var buf=w.Take();if(buf!=null){password.Clear();writing=true;remember.Checked=w.Remember;auto.Checked=w.Auto;writing=false;Begin(buf);}
        }
      }
    }finally{setting=false;}
  }
  async void CheckUpdate(){
    update.Enabled=false;update.Text="正在检查…";
    try{
      var found=await System.Threading.Tasks.Task.Run(()=>{
        var req=(System.Net.HttpWebRequest)System.Net.WebRequest.Create("https://api.github.com/repos/cyjm0099/wechat-self-files/contents/dsh-wechat/package.json?ref=main");
        req.UserAgent="WeChatSelf-Update";req.Accept="application/vnd.github.raw+json";req.AllowAutoRedirect=false;req.Timeout=10000;req.ReadWriteTimeout=10000;
        using(var r=req.GetResponse())using(var reader=new StreamReader(r.GetResponseStream())){
          var data=new char[8192];int n=reader.ReadBlock(data,0,data.Length);
          return System.Text.RegularExpressions.Regex.Match(new string(data,0,n),@"""version""\s*:\s*""(\d+\.\d+\.\d+)(?:-beta\.(\d+))?""");
        }
      });
      if(!found.Success)throw new InvalidDataException();
      var remote=new Version(found.Groups[1].Value+"."+(found.Groups[2].Success?found.Groups[2].Value:"65535"));
      if(remote>Assembly.GetExecutingAssembly().GetName().Version){
        if(MessageBox.Show(this,"发现新版源码。打开项目说明查看升级方式？","检查更新",MessageBoxButtons.YesNo)==DialogResult.Yes)
          Process.Start(new ProcessStartInfo("https://github.com/cyjm0099/wechat-self-files"){UseShellExecute=true});
      }else MessageBox.Show(this,"当前没有更高版本的公开源码。","检查更新");
    }catch{if(!closing)Warn("未能读取 GitHub 版本，请检查网络。未更改程序。");}
    finally{if(!closing){update.Enabled=true;update.Text="检查更新";}}
  }
  void OpenFolder(string name){
    var root=Environment.GetEnvironmentVariable("WECHAT_SELF_WORKSPACE");
    if(String.IsNullOrEmpty(root))root=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),"WeChatFiles");
    var dir=Path.Combine(root,"微信远程助手",name);
    try{if(Directory.Exists(dir))Process.Start(new ProcessStartInfo(dir){UseShellExecute=true});}
    catch{Warn("无法打开目录。");}
  }
  void ShowPanel(){Show();WindowState=FormWindowState.Normal;Activate();BringToFront();}
  void Notify(string label,Icon icon){
    indicator.Text=label;tray.Text="微信取件 · "+label;tray.Icon=icon;
    status.ForeColor=icon==alert?Color.FromArgb(163,69,0):green;status.Text=notice.Length>0?notice:label;
  }
  void Warn(string reason){status.ForeColor=Color.FromArgb(163,69,0);status.Text=reason;ShowPanel();}
  void Summary(){
    summary.Visible=live;password.Visible=!live;
    summary.Text=hasSaved?"已验证本机凭据  ·  仅向绑定账号回复":"本次已解锁  ·  未保存密码";
    note.Text=live?"关闭窗口会保留托盘监听。右击托盘图标可暂停、恢复或退出。":"首次使用请点「绑定与查找范围」。已绑定请输入原密码。";
    title.Text=live?"微信取件已就绪":"微信取件";
    auto.Enabled=!waiting&&remember.Checked&&(!live||hasSaved);
    remember.Enabled=!waiting&&(!live||hasSaved);
    forget.Enabled=!waiting&&(hasSaved||Startup.Exists());
    setup.Enabled=action.Enabled=toggle.Enabled=!waiting;
    action.Text=toggle.Text=waiting?"处理中…":!live?"启动监听":working?"暂停监听":"恢复监听";
    password.Enabled=!waiting;
  }
  void Toggle(){
    if(waiting)return;
    if(live){
      waiting=true;Summary();Send(working?"PAUSE":"RUN");return;
    }
    if(!Visible){ShowPanel();return;}
    if(!File.Exists(Paths.InApp(@"private\private.sqlite"))){Configure();return;}
    if(password.Text.Length<16){Warn("请输入首次绑定时设置的独立密码，至少 16 位。");password.Focus();return;}
    var buf=Encoding.UTF8.GetBytes(password.Text);password.Clear();Begin(buf);
  }
  void Forget(){
    if(MessageBox.Show(this,"将停止本程序的监听，移除登录启动项和本机记住的密码。保留微信绑定、原密码和取件记录。继续吗？","微信取件",MessageBoxButtons.OKCancel,MessageBoxIcon.Question)!=DialogResult.OK)return;
    StopChild();notice="";live=waiting=working=false;
    bool a=Startup.Set(false),b=Login.Forget();hasSaved=!b;
    writing=true;remember.Checked=hasSaved;auto.Checked=Startup.Exists();writing=false;
    Summary();Notify("已停止",idle);
    if(!a||!b)Warn("未能完全移除，请检查 Windows 启动文件夹及凭据管理器中的 WeChatSelf 项。");
    else status.Text="已停止监听，已清除记忆和自启。微信绑定仍保留。";
  }
  void Ui(Action job){try{if(!closing&&IsHandleCreated)BeginInvoke(job);}catch(InvalidOperationException){}}
  void Begin(byte[] value,bool fromVault=false){
    usingStored=fromVault;
    pending=value;notice="";waiting=true;started=DateTime.Now;Summary();Notify("正在核对绑定",idle);
    try{
      if(!File.Exists(Paths.InApp("private\\private.sqlite"))){Fail("未找到绑定记录，请在原来的 WeChatSelf 目录中运行。");return;}
      var info=new ProcessStartInfo(Paths.Node(),"\""+Paths.InApp("tray-agent.cjs")+"\"");
      info.WorkingDirectory=Paths.Root;info.UseShellExecute=false;info.CreateNoWindow=true;
      info.RedirectStandardInput=true;info.RedirectStandardOutput=true;info.RedirectStandardError=true;
      info.EnvironmentVariables.Remove("NODE_OPTIONS");info.EnvironmentVariables.Remove("NODE_PATH");info.EnvironmentVariables.Remove("WECHAT_SELF_SECRET");
      var p=new Process{StartInfo=info,EnableRaisingEvents=true};child=p;
      p.OutputDataReceived+=(s,e)=>{var msg=e.Data;if(msg!=null)Ui(()=>{if(child==p)ProcessLine(msg);});};
      p.ErrorDataReceived+=(s,e)=>{};
      p.Exited+=(s,e)=>{try{p.WaitForExit();}catch{}Ui(()=>{if(child==p)Fail("监听进程已停止，请核对 Node.js 24 和工具目录后重新启动。");});};
      p.Start();p.BeginOutputReadLine();p.BeginErrorReadLine();
      Send("OPEN "+Convert.ToBase64String(pending));
    }catch{Fail("启动失败。请检查原程序目录和 Node.js 24 安装。");}
  }
  void Send(string text){
    try{
      // ASCII frame avoids terminal code-page conversions. Never log its contents.
      byte[] b=Encoding.ASCII.GetBytes(text+"\n");
      try{var input=child.StandardInput.BaseStream;input.Write(b,0,b.Length);input.Flush();}
      finally{Login.Wipe(b);}
    }catch{Fail("取件服务已断开，请重新启动。");}
  }
  void ProcessLine(string line){
    if(line=="READY"){
      if(pending==null||live)return;
      var saved=usingStored||(pending.Length>0&&remember.Checked&&Login.Save(pending));
      Login.Wipe(pending);pending=null;
      if(!remember.Checked&&hasSaved&&!Login.Forget()){notice="原凭据未能清除，请检查 Windows 凭据管理器。";}
      hasSaved=saved;
      if(remember.Checked&&!saved)notice="凭据管理器不可用。本次可以监听，但下次还需要密码。";
      if(!usingStored&&!Startup.Set(saved&&auto.Checked))notice="登录启动项未能更新，请检查 Windows 的启动文件夹。";
      writing=true;remember.Checked=hasSaved;auto.Checked=Startup.Exists();writing=false;
      live=true;waiting=true;Summary();Send("RUN");return;
    }
    if(line=="LISTENING"){
      bool first=!working;working=true;waiting=false;
      Notify("监听中",good);Summary();if(!first&&recent.Length>0)status.Text=recent;
      if(first&&notice.Length==0){
        Hide();
        if(!automatic)tray.ShowBalloonTip(2500,"微信取件已启动","双击托盘图标打开设置，右击可暂停或退出。",ToolTipIcon.Info);
      }else if(notice.Length>0){Warn(notice);notice="";}
      automatic=false;return;
    }
    if(line.StartsWith("STEP ")){
      var phase=line.Substring(5);
      Notify(phase=="PACK"?"正在核对并压缩文件":phase=="UPLOADING"?"正在上传文件":phase=="SUBMITTING"?"正在提交至微信":phase=="REQUESTING_UPLOAD"?"准备上传":phase=="SERVER_ACCEPTED"?"微信接口已受理":phase=="FOLDERS"?"正在查找文件夹":phase=="SEARCH"?"正在查找文件":phase=="DSH"?"正在等待 DSH":"正在核对请求",good);return;
    }
    if(line.StartsWith("RESULT ")){
      switch(line.Substring(7)){
        case "SERVER_ACCEPTED":recent="微信接口已受理，请以手机收件为准。";break;
        case "LISTED":recent="已返回候选列表，3 分钟内可继续选择。";break;
        case "INFO":case "CHECKLIST":case "FILTERED":recent="已回复查询。";break;
        case "NO_MATCH":recent="未找到文件，请检查目录和关键词。";break;
        case "UNKNOWN":case "UPLOAD_UNCERTAIN":recent="回执不明，请先查收，勿重复发送。";break;
        case "SCAN_FAILED":recent="查找失败，请检查目录权限。";break;
        case "SELECTION_EXPIRED":recent="文件列表过期，请重新查找。";break;
        case "FILE_CHANGED":recent="文件已变化，请重新查找。";break;
        case "API_REJECTED":recent="微信返回异常，请先在手机核对。";break;
        case "OUTBOX_NOT_FOUND":recent="待发送目录里没找到文件。要在工作区查找，请发「查找 文件名」。";break;
        case "MULTIPLE_FILES":recent="有多个同名文件。请发「查找 文件名」，再按编号选择。";break;
        case "BAD_PATH":case "NOT_REGULAR":case "FILE_NOT_FOUND":case "UNSAFE_FILE":case "SIZE_OR_LINK":
          recent="文件不可用。请核对名称、支持格式、大小和目录权限。";break;
        case "INVALID_NUMBER":case "BAD_DETAIL_NUMBER":case "PAGE_BOUNDARY":case "PAGE_NO_MATCH":
          recent="本页没有对应结果。请按本页编号选择或重新查找。";break;
        case "AWAIT_CONFIRM":case "MANIFEST":recent="请在手机核对打包清单和确认码，或回复「取消」。";break;
        case "CODE_MISMATCH":recent="确认码不匹配。请核对手机上的最新清单。";break;
        case "BATCH_STOPPED":case "BATCH_LIMIT":recent="批量取件已停止。请先核对手机上已收到的文件。";break;
        case "ALREADY_ATTEMPTED_FILE":recent="相同文件此前已尝试发送。请先查看原消息，本次未重发。";break;
        case "DSH_CHECK_OK":recent="DSH 自检通过，未发送文件。";break;
        case "DSH_CHECK_OFFLINE":case "DSH_CHECK_TIMEOUT":case "DSH_CHECK_INVALID":case "DSH_CHECK_ERROR":
        case "DSH_TIMEOUT":case "DSH_MISMATCH":case "DSH_NO_MATCH":
          recent="请检查 DSH 插件和工作区，或发「查找 关键词」在本机搜索。";break;
        case "CANCELLED":recent="已取消本次选择。";break;
        case "CLARIFY":case "SEARCH_HINT":recent="请按手机上的提示补充查找条件。";break;
        case "DETAILS":recent="已回复文件详情。";break;
        case "COMMAND_EXPIRED":recent="指令已过期，请重新查找。";break;
        case "BEFORE_UPLOAD_STOP":recent="上传前已停止。请检查文件、目录权限和网络。";break;
        case "UPLOAD_UNCONFIRMED":case "SUBMIT_UNCONFIRMED":case "STOPPED_UNCONFIRMED":
          recent="结果不明，请先在手机查收，勿重复发送。";break;
        default:recent="请先核对手机消息，再检查运行记录。提示代码 "+line.Substring(7);break;
      }
      return;
    }
    if(line=="BUSY"){recent="";Notify("正在处理取件请求",good);return;}
    if(line=="OFFLINE"){Notify("网络异常，等待重连",alert);return;}
    if(line=="PAUSED"){working=waiting=false;Summary();Notify("已暂停",idle);return;}
    if(!line.StartsWith("ERROR "))return;
    string error=line.Substring(6);
    switch(error){
      case "ALREADY_LISTENING":Fail("已有取件程序运行。请关闭旧窗口，再启动托盘版。");break;
      case "NOT_PAIRED":Fail("未找到本人绑定。请点击「绑定与查找范围」。");break;
      case "NOT_ENABLED":case "BINDING_CHANGED":Fail("发送已停用或绑定有变化，请点「绑定与查找范围」核对。");break;
      case "INVALID_PASSPHRASE_OR_TAMPER":case "PASSPHRASE_TOO_SHORT":case "PASSPHRASE_REQUIRED_OR_BAD_STORE":
        Fail("无法解锁绑定，请核对原密码及原目录。未更改绑定。");break;
      case "INVALID_SCOPE":Fail("目录配置损坏，已停止监听。请退出并检查 private 下的 scope-v1.json。");break;
      case "SESSION_EXPIRED":Fail("微信登录失效。请在设置中停用发送并重绑同一账号。");break;
      default:Fail("监听未启动或已停止，请检查工作区、网络及本机授权。 "+error);break;
    }
  }
  void Fail(string reason){
    StopChild();live=waiting=working=false;automatic=false;notice="";Summary();
    Notify("需要处理",alert);Warn(reason);password.Focus();
  }
  void StopChild(){
    var p=child;child=null;
    Login.Wipe(pending);pending=null;
    if(p==null)return;
    try{if(!p.HasExited)p.StandardInput.Close();}catch{}
    try{p.Dispose();}catch{}
  }
  void Shutdown(){timer.Stop();StopChild();tray.Visible=false;tray.Dispose();}
  void Quit(){closing=true;Shutdown();Close();Application.ExitThread();}
}
static class Program {
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [STAThread]static int Main(string[] args){
    try{
      SetProcessDPIAware();Application.EnableVisualStyles();Application.SetCompatibleTextRenderingDefault(false);
      if(args.Length==1&&args[0]=="--render-test"){
        using(var w=new SetupWindow(true)){
          w.ShowInTaskbar=false;w.Opacity=0;w.Show();w.PerformLayout();
          using(var bmp=new Bitmap(w.Width,w.Height)){
            w.DrawToBitmap(bmp,new Rectangle(Point.Empty,w.Size));bmp.Save(Paths.InApp("setup-preview.png"),System.Drawing.Imaging.ImageFormat.Png);
          }
        }
        using(var w=new Window(null,false,true)){
          w.ShowInTaskbar=false;w.Opacity=0;w.Show();w.PerformLayout();

          using(var bmp=new Bitmap(w.Width,w.Height)){
            w.DrawToBitmap(bmp,new Rectangle(Point.Empty,w.Size));bmp.Save(Paths.InApp("tray-preview.png"),System.Drawing.Imaging.ImageFormat.Png);
          }
        }return 0;
      }
      bool auto=args.Length==1&&args[0]=="--login";
      bool own;
      using(var one=new Mutex(true,@"Local\WeChatSelfTray-"+Paths.Id,out own))
      using(var evt=new EventWaitHandle(false,EventResetMode.AutoReset,@"Local\WeChatSelfOpen-"+Paths.Id)){
        if(!own){if(!auto)evt.Set();return 0;}
        Application.Run(new Window(evt,auto,false));
      }
      return 0;
    }catch{
      if(args.Length==0)MessageBox.Show("托盘程序未能初始化。请确认在本人 Windows 桌面中运行。","微信取件");
      return 1;
    }
  }
}
}
