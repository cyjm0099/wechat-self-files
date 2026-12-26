using System;
using System.IO;
using System.Diagnostics;
using System.Text;
using System.Drawing;
using System.Threading;
using System.Windows.Forms;
using System.Collections.Generic;
using System.Text.RegularExpressions;

namespace SelfFile {
sealed class SetupWindow : Form {
    readonly Color dark=Color.FromArgb(22,51,47), teal=Color.FromArgb(0,117,84), soft=Color.FromArgb(229,246,240);
    readonly Panel page=new Panel();
    readonly Label top=new Label(),status=new Label();
    readonly Button next=new Button(),back=new Button();
    readonly System.Windows.Forms.Timer clock=new System.Windows.Forms.Timer();
    readonly ListBox list=new ListBox();
    readonly CheckBox all=new CheckBox();
    TextBox pwd,again,confirm;
    readonly CheckBox remember=new CheckBox(),auto=new CheckBox();
    internal bool Remember{get{return remember.Checked;}}
    internal bool Auto{get{return auto.Checked;}}
    PictureBox qr;
    string phase="INFO",pin="",prior="";
    bool bound,closed,busy,unlock;
    DateTime deadline;
    Process proc;
    byte[] password;
    internal byte[] Take(){var b=password;password=null;return b;}
    Font Face(float size,bool bold){return new Font("Microsoft YaHei UI",size*1.45f,bold?FontStyle.Bold:FontStyle.Regular,GraphicsUnit.Pixel);}
    Label TextAt(Control owner,string s,int x,int y,int w,int h,float n,bool bold=false){
      var l=new Label{Text=s,ForeColor=dark,Font=Face(n,bold),TextAlign=ContentAlignment.MiddleLeft,AutoEllipsis=true};
      l.SetBounds(x,y,w,h);owner.Controls.Add(l);return l;
    }
    void Btn(Control owner,Button b,string text,int x,int y,int w,bool primary=false){
      b.Text=text;b.FlatStyle=FlatStyle.Flat;b.FlatAppearance.BorderSize=0;b.Font=Face(10,true);
      b.Cursor=Cursors.Hand;b.BackColor=primary?teal:soft;b.ForeColor=primary?Color.White:teal;
      b.SetBounds(x,y,w,42);owner.Controls.Add(b);
    }
    TextBox Field(int y,int max=512){
      var b=new TextBox{UseSystemPasswordChar=true,MaxLength=max,Font=Face(13,false)};
      b.SetBounds(6,y,535,39);page.Controls.Add(b);return b;
    }
    internal SetupWindow(bool preview=false,bool saved=false,bool startup=false){
      remember.Checked=saved;auto.Checked=saved&&startup;
      remember.CheckedChanged+=(s,e)=>{auto.Enabled=remember.Checked;if(!remember.Checked)auto.Checked=false;};
      Text="微信个人工作助手  ·  连接与授权";StartPosition=FormStartPosition.CenterScreen;
      FormBorderStyle=FormBorderStyle.FixedDialog;MaximizeBox=false;BackColor=Color.White;
      AutoScaleMode=AutoScaleMode.None;ClientSize=new Size(628,600);
      var header=TextAt(this,"微信个人工作助手     /     Windows    •    1.9 Beta 1",34,17,560,30,10,true);
      header.ForeColor=teal;
      top.SetBounds(34,52,567,49);top.TextAlign=ContentAlignment.MiddleLeft;top.Font=Face(18,true);top.ForeColor=dark;Controls.Add(top);
      page.SetBounds(32,108,564,339);Controls.Add(page);
      status.SetBounds(36,454,554,65);status.TextAlign=ContentAlignment.MiddleLeft;status.Font=Face(10,false);status.ForeColor=teal;Controls.Add(status);
      Btn(this,back,"取消",34,531,156);Btn(this,next,"正在检查",340,531,252,true);
      next.Enabled=false;
      next.Click+=(s,e)=>Act();
      back.Click+=(s,e)=>{if(phase=="PAIRED"&&!busy)Rebind();else if(phase=="ACTIVE"&&!busy)Disable();else Close();};
      all.CheckedChanged+=(s,e)=>{if(phase=="SCOPE"){list.Enabled=!all.Checked;ScopeNote();}};
      top.Text="检查本机环境";status.Text="正在确认运行环境、二维码组件和绑定状态…";
      clock.Interval=600;clock.Tick+=(s,e)=>{if(busy&&DateTime.Now>deadline){Stop();Error("TIMEOUT");}};clock.Start();
      if(preview){busy=true;Receive("INFO NEW "+Encode(@"D:\示例\工作")+" LIMITED");}
      else Shown+=(s,e)=>StartAgent();
      FormClosed+=(s,e)=>{closed=true;clock.Stop();Stop();Clean();};
    }
    static string Encode(string value){return Convert.ToBase64String(Encoding.UTF8.GetBytes(value));}
    static string Decode(string value){return Encoding.UTF8.GetString(Convert.FromBase64String(value));}
    void Clean(){
      if(qr!=null&&qr.Image!=null){qr.Image.Dispose();qr.Image=null;}
      foreach(var b in new[]{pwd,again,confirm})if(b!=null&&!b.IsDisposed)b.Clear();
      if(DialogResult!=DialogResult.OK){Login.Wipe(password);password=null;}
    }
    void Clear(string key,string title,string button,string secondary="取消"){
      phase=key;top.Text=title;status.Text="";status.ForeColor=teal;
      if(qr!=null&&qr.Image!=null){qr.Image.Dispose();qr.Image=null;}
      page.Controls.Clear();next.Text=button;next.Enabled=button.Length>0;next.Visible=button.Length>0;back.Text=secondary;busy=false;page.Enabled=true;
    }
    void ScopeNote(){
      status.Text=all.Checked?"固定盘模式会扩大查找范围。请确认所有本机固定盘中的允许文件都可以被本人微信取回。":"默认只查工作区。添加的文件夹及其子目录也可查找，随时可在这里移除。";
    }
    void ScopePage(){
      Clear("SCOPE","1   选择可查找的文件夹",bound?"保存并继续":"保存并设置密码");
      TextAt(page,"第一项为工作区，用于存放任务和记录，不能在这里移除。",5,0,550,36,10);
      list.SetBounds(5,46,548,156);list.HorizontalScrollbar=true;list.Font=Face(10,false);list.IntegralHeight=false;
      page.Controls.Add(list);list.Enabled=!all.Checked;
      var add=new Button();Btn(page,add,"＋ 添加文件夹",5,215,160);
      add.Click+=(s,e)=>{
        if(all.Checked){status.Text="请先取消下方的固定盘选项。";return;}
        using(var pick=new FolderBrowserDialog{Description="只选择允许本人微信搜索的本机文件夹"}){
          if(pick.ShowDialog(this)!=DialogResult.OK)return;
          if(list.Items.Count>=17){status.Text="最多添加 16 个文件夹。";return;}
          if(!list.Items.Contains(pick.SelectedPath))list.Items.Add(pick.SelectedPath);
        }
      };
      var del=new Button();Btn(page,del,"移除所选",177,215,124);
      del.Click+=(s,e)=>{if(list.SelectedIndex>0)list.Items.RemoveAt(list.SelectedIndex);else status.Text="请先选择需要移除的附加文件夹。";};
      all.Font=Face(10,true);all.Text="允许搜索所有本机固定盘（代替附加文件夹列表）";
      all.SetBounds(5,275,550,43);page.Controls.Add(all);ScopeNote();
    }
    void PassPage(){
      Clear("AUTH",bound?"验证已有绑定":"2   设置本机保护密码",bound?"解锁并查看范围":"获取绑定二维码");
      TextAt(page,bound?"输入原来设置的独立密码，绑定记录将保留。":"设置至少 16 位的独立密码，用于加密本机绑定记录。",6,2,546,43,10);
      TextAt(page,bound?"原密码":"独立密码",6,53,530,30,10,true);pwd=Field(88);
      if(!bound){TextAt(page,"再输入一次",6,147,530,31,10,true);again=Field(184);}
      else{
        var win=new Button();Btn(page,win,"我原来用 Windows 账户保护",6,148,320);
        win.Click+=(s,e)=>{Login.Wipe(password);password=new byte[0];Send("AUTH -");};
      }
      TextAt(page,"请妥善保管密码。它只在本机使用，不要发到微信里。",6,248,526,69,10);
      status.Text=bound?"验证密码后可管理查找范围。未解锁前不会更改授权。":"绑定过程不会发送文件。请准备好本人手机微信。";
      pwd.Focus();
    }
    string Key(){return password.Length>0?Convert.ToBase64String(password):"-";}
    void Act(){
      if(busy)return;
      if(phase=="ERROR"){if(prior=="SCOPE"&&!bound&&proc!=null)ScopePage();else{Stop();StartAgent();}return;}
      if(phase=="SCOPE"){
        if(all.Checked&&MessageBox.Show(this,"允许搜索所有本机固定盘中的支持文件？这会清除附加目录列表。","确认范围",MessageBoxButtons.OKCancel,MessageBoxIcon.Warning)!=DialogResult.OK)return;
        var paths=new List<string>();
        if(!all.Checked)for(int i=1;i<list.Items.Count;i++)paths.Add("\""+list.Items[i].ToString().Replace("\\","\\\\").Replace("\"","\\\"")+"\"");
        Send("SCOPE "+Encode("{\"fixed\":"+(all.Checked?"true":"false")+",\"extra\":["+String.Join(",",paths)+"]}")+(all.Checked?" FIXED":" LIMITED")+(bound?" "+Key():""));return;
      }
      if(phase=="AUTH"){
        if(pwd.Text.Length<16){status.Text="独立密码至少 16 位。";return;}
        if(!bound&&pwd.Text!=again.Text){status.Text="两次输入不一致，请核对。";return;}
        Login.Wipe(password);password=Encoding.UTF8.GetBytes(pwd.Text);pwd.Clear();if(again!=null)again.Clear();
        Send((bound?"AUTH ":"PAIR ")+Key()+(bound?"":" NEW"));return;
      }
      if(phase=="PAIRED"){
        if(!String.Equals(confirm.Text.Trim(),pin.Substring(16),StringComparison.OrdinalIgnoreCase)){status.Text="请核对账号指纹末 8 位。未启用发送。";return;}
        Send("ENABLE "+Key()+" "+pin);return;
      }
      if(phase=="ACTIVE")Done();
    }
    void Done(){DialogResult=DialogResult.OK;Close();}
    void Disable(){
      if(MessageBox.Show(this,"停用该绑定的发送功能？保留绑定记录。","停用发送",MessageBoxButtons.OKCancel)!=DialogResult.OK)return;
      Send("DISABLE "+Key()+" "+pin);
    }
    void Rebind(){
      if(password.Length==0){status.Text="旧版 Windows 保护方式请使用原来的菜单重新绑定。";return;}
      if(MessageBox.Show(this,"只可重新绑定原来同一个账号，继续扫码？","重新绑定",MessageBoxButtons.OKCancel)!=DialogResult.OK)return;
      Send("PAIR "+Key()+" "+pin);
    }
    void Verified(string key,string id){
      if(!Regex.IsMatch(id,"^[a-f0-9]{24}$"))throw new InvalidDataException();
      pin=id;bound=true;var active=key=="ACTIVE";
      Clear(key,active?"3   发送已启用":"3   确认绑定与发送范围",active?"返回并开始监听":"启用发送并开始监听",active?"停用发送":"重绑同一账号");
      TextAt(page,"账号指纹    "+pin.Substring(0,16)+"  "+pin.Substring(16),6,11,540,45,13,true);
      TextAt(page,(all.Checked?"搜索范围为本机固定盘":"搜索范围为工作区及 "+(list.Items.Count-1)+" 个附加文件夹")+"。仅接受绑定账号的私聊请求。启用后，本地 MCP 工具也能提交待发送目录内的文件。",6,64,537,82,10);
      if(!active){TextAt(page,"确认是本人扫码后，输入上方指纹末 8 位",6,151,535,34,10,true);confirm=Field(190,8);confirm.UseSystemPasswordChar=false;confirm.Focus();}
      if(password.Length==0){remember.Checked=auto.Checked=false;}
      if(password.Length>0){
        remember.Text="用本机 Windows 凭据管理器记住密码";auto.Text="登录 Windows 后自动启动到托盘";
        remember.Font=Face(10,false);auto.Font=Face(10,false);
        remember.SetBounds(6,247,539,40);auto.SetBounds(6,288,539,40);
        auto.Enabled=remember.Checked;page.Controls.Add(remember);page.Controls.Add(auto);
      }
      status.Text=active?"可以在下方停用发送，停用后可重新绑定同一账号。":"已核对本人私聊。只有点击启用后，才可以发送文件。";
    }

    void Receive(string line){
      if(line.StartsWith("ERROR ")){Error(line.Substring(6));return;}
      string[] fields=line.Split(' ');
      switch(fields[0]){
        case "INFO":
          bound=fields[1]=="BOUND";list.Items.Clear();list.Items.Add(Decode(fields[2]));
          all.Checked=fields[3]=="FIXED";
          for(int i=4;i<fields.Length;i++)list.Items.Add(Decode(fields[i]));
          unlock=bound;if(bound)PassPage();else ScopePage();return;
        case "SAVED":if(bound){unlock=false;Send("AUTH "+Key());}else PassPage();return;
        case "QR":{
          Clear("QR","用自己的微信扫码","");busy=true;deadline=DateTime.Now.AddMinutes(5);
          string bits=fields[1];int n=(int)Math.Sqrt(bits.Length);
          if(n*n!=bits.Length||n<21||n>177)throw new InvalidDataException();
          int k=310/(n+8);int size=k*(n+8);var bmp=new Bitmap(size,size);
          using(var g=Graphics.FromImage(bmp)){
            g.Clear(Color.White);
            for(int i=0;i<bits.Length;i++)if(bits[i]=='1')g.FillRectangle(Brushes.Black,(4+i%n)*k,(4+i/n)*k,k,k);
          }
          qr=new PictureBox{Image=bmp,SizeMode=PictureBoxSizeMode.CenterImage};
          qr.SetBounds(0,0,315,322);page.Controls.Add(qr);
          TextAt(page,"手机打开微信扫一扫，确认连接 ClawBot。",332,49,219,91,12,true);
          TextAt(page,"不要分享二维码或截图。扫码后，窗口会显示一条私聊核对码。",332,146,219,148,10);
          status.Text="正在等待手机确认，关闭窗口可取消。";return;}
        case "CODE":
          if(!Regex.IsMatch(fields[1],"^SELF-[A-F0-9]{12}$"))throw new InvalidDataException();
          Clear("CODE","在本人 ClawBot 私聊核对","");busy=true;deadline=DateTime.Now.AddMinutes(5);
          TextAt(page,"在手机微信里，给刚刚绑定的 ClawBot 发送这一行",8,15,545,80,12);
          TextAt(page,fields[1],8,112,545,69,23,true).ForeColor=teal;
          TextAt(page,"请在 4 分钟内原样发送一次，不要转发给别人。",8,202,540,73,11);
          status.Text="等待本人私聊消息，核对完成后才会保存绑定。";return;
        case "PAIRED":case "ACTIVE":if(unlock){unlock=false;ScopePage();}else Verified(fields[0],fields[1]);return;
        case "ENABLED":Done();return;
      }
      throw new InvalidDataException();
    }
    void Error(string code){
      prior=phase;
      Clean();Clear("ERROR","暂时无法继续","重新检查");
      string note;
      switch(code){
        case "NEED_NODE24":case "START":note="缺少运行环境或文件不全。请重新运行 Windows x64 安装器，并保留 runtime 文件夹。";break;
        case "TIMEOUT":note="等待超时。请检查网络和手机微信，重新检查本机绑定状态。";break;
        case "BIND_TIMEOUT":case "QR_EXPIRED_OR_ADDITIONAL_AUTH_REQUIRED":note="二维码过期或需要手机确认。请重新扫码并在手机上完成授权。";break;
        case "PROOF_TIMEOUT":case "PROOF_NO_MATCH":note="未读到正确核对码。请核对本人私聊，并关闭使用同一机器人的其他监听程序。";break;
        case "QR_MODULE_MISSING":note="二维码组件缺失。请从完整安装包修复或在源码目录安装 qrcode-terminal。";break;
        case "INVALID_SCOPE":case "OVERLAPPING_SCOPE":case "DRIVE_UNAVAILABLE":case "UNSAFE_DIRECTORY":case "ENOENT":case "SCAN_FAILED":
          note="请选择存在、可读取且互不包含的本机文件夹。不能是根目录、系统目录、临时目录或链接。";break;
        case "ALREADY_LISTENING":note="已有取件程序工作中。请先退出旧版托盘或关闭命令窗口。";break;
        case "DIFFERENT_ACCOUNT":case "BINDING_CHANGED":note="绑定与原账号不一致。请重新打开设置，使用原来的微信账号。";break;
        case "INVALID_PASSPHRASE_OR_TAMPER":case "PASSPHRASE_REQUIRED_OR_BAD_STORE":case "WINDOWS_PROTECTION_FAILED":note="解锁失败。请使用首次设置的独立密码或原 Windows 保护方式。";break;
        case "RULES_CONFLICT":note="工作区的 AGENTS.md 与本版本不一致。请核对原工作区及规则文件。程序不会覆盖它。";break;
        case "API_REJECTED":note="微信接口未接受请求。请核对手机上的授权状态和私聊核对码，再检查当前绑定。";break;
        case "SETUP_FAILED":case "INBOX_NETWORK":case "API_HTTP":note="连接未完成。请检查网络、微信登录和 ClawBot 可用性。";break;
        default:note="请检查程序文件、工作区读写权限以及微信连接。";
          break;
      }
      TextAt(page,note,6,20,538,150,12,true);TextAt(page,"提示代码   "+code,6,180,530,55,10);
      status.Text="本次没有发送文件。关闭此窗口可以稍后继续。";
    }
    void StartAgent(){
      try{
        var info=new ProcessStartInfo(Paths.Node(),"\""+Paths.InApp("onboard.cjs")+"\"");
        info.WorkingDirectory=Paths.Root;info.UseShellExecute=false;info.CreateNoWindow=true;
        info.RedirectStandardInput=true;info.RedirectStandardOutput=true;info.RedirectStandardError=true;
        foreach(string k in new[]{"NODE_OPTIONS","NODE_PATH","WECHAT_SELF_SECRET"})info.EnvironmentVariables.Remove(k);
        var p=new Process{StartInfo=info,EnableRaisingEvents=true};proc=p;
        p.OutputDataReceived+=(s,e)=>{if(e.Data!=null)UI(p,()=>Receive(e.Data));};
        p.ErrorDataReceived+=(s,e)=>{};
        p.Exited+=(s,e)=>UI(p,()=>{Stop();Error("START");});
        p.Start();p.BeginOutputReadLine();p.BeginErrorReadLine();Send("INFO");
      }catch{Stop();Error("START");}
    }
    void UI(Process p,Action work){
      try{if(!closed&&IsHandleCreated)BeginInvoke((Action)(()=>{if(!closed&&p==proc)try{work();}catch{Stop();Error("START");}}));}catch(InvalidOperationException){}
    }
    void Send(string line){
      try{
        busy=true;page.Enabled=false;next.Enabled=false;back.Text="取消";deadline=DateTime.Now.AddSeconds(60);
        status.Text="请稍候，正在处理…";
        byte[] frame=Encoding.ASCII.GetBytes(line+"\n");
        try{var b=proc.StandardInput.BaseStream;b.Write(frame,0,frame.Length);b.Flush();}finally{Login.Wipe(frame);}
      }catch{Stop();Error("START");}
    }
    void Stop(){
      var p=proc;proc=null;if(p==null)return;
      try{if(!p.HasExited){p.StandardInput.Close();p.WaitForExit(1600);}}catch{}finally{p.Dispose();}
    }
}
}
