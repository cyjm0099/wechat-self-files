from pathlib import Path
import tempfile,subprocess,os,shutil
here=Path(__file__).resolve().parent
with tempfile.TemporaryDirectory(dir=here.parent) as td:
 d=Path(td)
 (d/'dsh-wechat').mkdir()
 for n in ['dsh-wechat/intent.cjs','intent-bridge.cjs','followup.cjs','selection.cjs','refine.cjs','read-tools.cjs','dialogue.cjs','batch.cjs','interpret.cjs','tray-agent.cjs','channel.cjs','remote.cjs','local.cjs','drive.cjs','global.cjs','workspace.cjs','scope.cjs','workspace-rules.md']:
  shutil.copyfile(here/n,d/n)
 def append(n,v):
  with (d/n).open('a',encoding='utf8') as f:f.write('\n'+v+'\n')
 append('workspace.cjs','module.exports.layout=()=>layout(__dirname,true);')
 append('channel.cjs',"""global.fetch=()=>{throw Error('NETWORK_FORBIDDEN')};
module.exports.client=()=>({inbox:(s,c,signal)=>new Promise(resolve=>signal.addEventListener('abort',()=>resolve({msgs:[]})))});""")
 append('fake.cjs',"""const {identity,verified}=require('./channel.cjs'), {vault,passphraseCodec}=require('./local.cjs');
const a=identity({status:'confirmed',bot_token:'test',ilink_user_id:'u@im.wechat',ilink_bot_id:'bot@im.bot'});
const first=verified(a,{from_user_id:a.owner,to_user_id:a.bot,message_type:1,context_token:'c1',item_list:[{type:1,text_item:{text:'x'}}]},'x');
const db=vault(require('node:path').join(__dirname,'private'),passphraseCodec('测试离线-abc1234567890'));
db.save(first,null);db.save({...first,enabled:true},first);db.close();""")
 s=(here/'Tray.cs').read_text('utf8')
 s=s[:s.index('static class Login {')]+"""static class Login {
  internal static byte[] cached;
  internal static bool Save(byte[] b){cached=(byte[])b.Clone();return true;}
  internal static byte[] Get(){return cached;}
  internal static bool Forget(){cached=null;return true;}
  internal static void Wipe(byte[] b){if(b!=null)Array.Clear(b,0,b.Length);}
}
"""+s[s.index('static class Startup {'):]
 s=s.replace('Environment.GetFolderPath(Environment.SpecialFolder.Startup)','Paths.Root')
 s=s.replace('void Warn(string reason){','void Warn(string reason){File.AppendAllText(Paths.InApp("test.log"),reason);return;')
 s=s.replace('if(!automatic)tray.ShowBalloonTip','if(false)tray.ShowBalloonTip')
 s=s[:s.index('static class Program {')].rstrip()[:-1]+"""
  void Until(Func<bool> ok){
    for(int i=0;i<500;i++){Application.DoEvents();if(ok())return;Thread.Sleep(20);}
    throw new Exception(status.Text);
  }
  [STAThread]static int Main(){
    Application.EnableVisualStyles();
    using(var w=new Window(null,false,true)){
      try{
        w.ShowInTaskbar=false;w.Opacity=0;w.Show();
        w.Begin(Encoding.UTF8.GetBytes("测试离线-abc1234567890"));
        w.Until(()=>w.working&&!w.waiting);
        File.AppendAllText(Paths.InApp("test.log"),"Ready "+Startup.Exists()+" "+w.hasSaved);
        foreach(var test in new[]{ "AWAIT_CONFIRM 清单","SERVER_ACCEPTED 手机收件","UNKNOWN 勿重复","DSH_TIMEOUT 插件","OUTBOX_NOT_FOUND 查找","MULTIPLE_FILES 同名","BATCH_STOPPED 核对","ALREADY_ATTEMPTED_FILE 未重发","CANCELLED 已取消"}){
          var fields=test.Split(' ');
          w.ProcessLine("BUSY"); w.ProcessLine("RESULT "+fields[0]);w.ProcessLine("LISTENING");
          if(!w.status.Text.Contains(fields[1]))throw new Exception(fields[0]+" feedback missing");
        }
        w.ProcessLine("BUSY");w.ProcessLine("STEP UPLOADING");
        if(!w.status.Text.Contains("正在上传"))return 8;
        w.ProcessLine("LISTENING");
        if(w.status.Text!="监听中")return 7;
        File.AppendAllText(Paths.InApp("test.log")," Feedback OK");
        w.Toggle();w.Until(()=>!w.working&&!w.waiting);
        File.AppendAllText(Paths.InApp("test.log")," Paused");
        w.Toggle();w.Until(()=>w.working&&!w.waiting);
        var child=w.child;
        w.child=null;
        child.StandardInput.Close();
        if(!child.WaitForExit(5000))return 9;
        File.AppendAllText(Paths.InApp("test.log")," Resumed EOF; Link removed="+Startup.Set(false));
        return 0;
      }catch(Exception e){File.AppendAllText(Paths.InApp("test.log"),e.ToString());return 1;}
      finally{w.Shutdown();}
    }
  }
}
}
"""
 (d/'Window.cs').write_text(s,'utf8')
 def run(args):
  return subprocess.run(args,cwd=d,creationflags=subprocess.CREATE_NO_WINDOW,timeout=45)
 run(['node','fake.cjs']).check_returncode()
 run([os.environ['WINDIR']+r'\Microsoft.NET\Framework64\v4.0.30319\csc.exe','/nologo','/codepage:65001','/target:winexe','/r:System.Windows.Forms.dll','/r:System.Drawing.dll','/r:Microsoft.CSharp.dll','Window.cs',str(here/'SetupWindow.cs')]).check_returncode()
 p=run([str(d/'Window.exe')])
 print((d/'test.log').read_text('utf8'));p.check_returncode()
