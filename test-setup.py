"""Hidden WinForms integration in an isolated app. Never uses the user's bot or credential store."""
import os, pathlib, subprocess, tempfile, shutil, re
root=pathlib.Path(__file__).resolve().parent
with tempfile.TemporaryDirectory(dir=root.parent,prefix='offline-onboard-') as tmp:
    d=pathlib.Path(tmp)/'应用';d.mkdir()
    for n in ['dsh-wechat/intent.cjs','intent-bridge.cjs','followup.cjs','selection.cjs','refine.cjs','read-tools.cjs','dialogue.cjs','batch.cjs','interpret.cjs','tray-agent.cjs','channel.cjs','remote.cjs','local.cjs','drive.cjs','global.cjs','workspace.cjs','scope.cjs','workspace-rules.md','drive-search.cs','onboard.cjs']:
        (d/n).parent.mkdir(exist_ok=True)
        shutil.copyfile(root/n,d/n)
    base=pathlib.Path(tmp)/'工作区';base.mkdir()
    extra=pathlib.Path(tmp)/'我的文件';extra.mkdir()
    p=d/'workspace.cjs'
    p.write_text(re.sub(r'^const BASE=.*','const BASE=process.env.WECHAT_SELF_WORKSPACE;',p.read_text('utf8'),flags=re.M),'utf8')
    with (d/'channel.cjs').open('a',encoding='utf8') as fw:
        fw.write("""
global.fetch=()=>{throw Error('NETWORK_FORBIDDEN')};
module.exports.client=()=>({async pair(show,confirm,old){
  show('https://example.invalid/fake');await new Promise(r=>setTimeout(r,800));
  confirm('SELF-123456789ABC');await new Promise(r=>setTimeout(r,800));
  const a=identity({status:'confirmed',bot_token:'mock',ilink_user_id:'only@im.wechat',ilink_bot_id:'bot@im.bot'});
  return verified(a,{from_user_id:a.owner,to_user_id:a.bot,context_token:'mock',message_type:1,item_list:[{type:1,text_item:{text:'ok'}}]},'ok');
}});
""")
    tray=(root/'Tray.cs').read_text('utf8')
    (d/'OnlyPaths.cs').write_text(tray[:tray.index('static class Login {')]+'''static class Login {
        public static void Wipe(byte[] b){if(b!=null)Array.Clear(b,0,b.Length);}
    }}''','utf8')
    impl=(root/'SetupWindow.cs').read_text('utf8')
    inject=r'''
    void WaitFor(string wanted){
      for(int i=0;i<1800;i++){
        Application.DoEvents();
        if(phase=="ERROR")throw new Exception(phase+" "+page.Controls[1].Text);
        if(phase==wanted&&(!busy||phase=="QR"||phase=="CODE"))return;
        Thread.Sleep(12);
      }throw new Exception("Timed out "+phase+" expected "+wanted);
    }
    static void Launch(SetupWindow w){w.ShowInTaskbar=false;w.Opacity=0;w.Show();}
    [STAThread]static int Main(){
      try{
        Application.EnableVisualStyles();
        using(var w=new SetupWindow()){
          Launch(w);w.WaitFor("SCOPE");w.all.Checked=false;w.list.Items.Add(Environment.GetEnvironmentVariable("DEMO_EXTRA"));
          w.Act();w.WaitFor("AUTH");
          w.pwd.Text="demo-password-12345";w.again.Text="demo-password-12345";w.Act();w.WaitFor("QR");
          if(w.qr.Image==null)throw new Exception("QR missing");
          w.WaitFor("CODE");if(w.qr.Image!=null)throw new Exception("QR retained");
          w.WaitFor("PAIRED");if(w.Remember||w.Auto||w.auto.Enabled)throw new Exception("startup not opt-in");
          w.remember.Checked=true;w.auto.Checked=true;if(!w.Auto)throw new Exception("startup opt-in");
          w.remember.Checked=false;if(w.Auto)throw new Exception("startup reset");
          w.confirm.Text="wrong";w.Act();if(w.busy)throw new Exception("bad pin");
          w.confirm.Text=w.pin.Substring(16);w.Act();for(int i=0;i<1400&&w.DialogResult!=DialogResult.OK;i++){Application.DoEvents();Thread.Sleep(10);}
          if(w.DialogResult!=DialogResult.OK||w.Take()==null)throw new Exception("Not enabled "+w.phase);
        }
        using(var w=new SetupWindow()){
          Launch(w);w.WaitFor("AUTH");w.pwd.Text="demo-password-12345";w.Act();w.WaitFor("SCOPE");
          if(w.list.Items.Count!=2||w.all.Checked)throw new Exception("wrong scope");
          w.list.Items.RemoveAt(1);w.Act();w.WaitFor("ACTIVE");w.Send("DISABLE "+w.Key()+" "+w.pin);
          w.WaitFor("PAIRED");w.Close();
        }
        Console.WriteLine("PASS graphical QR, proof, pin check, enable, reopen, scope removal and disable. 0 real sends.");return 0;
      }catch(Exception ex){Console.WriteLine(ex.Message);return 1;}
    }
'''
    (d/'Test.cs').write_text(impl.rstrip()[:-3]+inject+'\n}}\n','utf8')
    env={k:v for k,v in os.environ.items() if not k.startswith(('NODE_','WECHAT_SELF_'))}
    env.update(WECHAT_SELF_WORKSPACE=str(base),DEMO_EXTRA=str(extra))
    def run(cmd):
        r=subprocess.run(cmd,cwd=d,env=env,capture_output=True,timeout=80,creationflags=subprocess.CREATE_NO_WINDOW)
        assert r.returncode==0,(r.stdout,r.stderr)
        if len(cmd)==1:assert b'PASS graphical' in r.stdout
        print(r.stdout.decode('ascii',errors='replace').strip())
    run([os.environ['WINDIR']+r'\Microsoft.NET\Framework64\v4.0.30319\csc.exe','/nologo','/codepage:65001','/r:System.Windows.Forms.dll','/r:System.Drawing.dll','Test.cs','OnlyPaths.cs'])
    run([str(d/'Test.exe')])
