"""Build an offline Windows installer using an explicit allowlist. No user data."""
from pathlib import Path
import hashlib,sys,os,tempfile,zipfile,subprocess,json,shutil,argparse
root=Path(__file__).resolve().parent
compiler=Path(os.environ['WINDIR'])/'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
flags=['/nologo','/optimize+','/codepage:65001','/r:System.Windows.Forms.dll','/r:System.Drawing.dll','/r:Microsoft.CSharp.dll']
def run(args,**kw):
    return subprocess.run(args,creationflags=subprocess.CREATE_NO_WINDOW,check=True,timeout=100,**kw)
def build(node,notice,target,personal=False,verify=False):
    assert run([node,'-p',"process.version+'-'+process.arch"],capture_output=True).stdout.strip()==b'v24.20.0-x64'
    lic=notice.read_bytes()
    if hashlib.sha1(b'blob '+str(len(lic)).encode()+b'\0'+lic).hexdigest()!='9cc3315dd388a004c225620b30c5806bba3151d5':raise ValueError('Use upstream LICENSE from v24.20.0, LF')
    qr=node.parent/'node_modules/npm/node_modules/qrcode-terminal'
    if json.loads((qr/'package.json').read_text('utf8'))['version']!='0.12.0':raise ValueError('Expected qrcode-terminal 0.12.0')
    if personal!=('const personal=true;' in (root/'scope.cjs').read_text('utf8')):raise ValueError('edition mismatch')
    target.parent.mkdir(exist_ok=True,parents=True)
    with tempfile.TemporaryDirectory(dir=target.parent) as td:
        temp=Path(td);app=temp/'微信取件.exe';payload=temp/'payload.zip'
        run([compiler,*flags,'/target:winexe','/out:'+str(app),root/'Tray.cs',root/'SetupWindow.cs'])
        files=['wechat.cjs','scope.cjs','onboard.cjs','channel.cjs','local.cjs','tray-agent.cjs','batch.cjs','drive.cjs','drive-search.cs',
               'global.cjs','workspace.cjs','workspace-rules.md','read-tools.cjs','intent-bridge.cjs','dialogue.cjs','selection.cjs','refine.cjs','followup.cjs',
               'remote.cjs','interpret.cjs','dsh-check.cjs','使用说明.md','微信取件说明.md','LICENSE','start.cmd','setup.cmd','微信取件.cmd','dsh-check.cmd']
        files+=['dsh-wechat/'+file for file in ['index.js','intent.cjs','cordis.patch.yml','package.json','locale/zh.json','locale/en.json','README.md','icon.svg']]
        vendor=['package.json','LICENSE','README.md','lib/main.js']+['vendor/QRCode/'+name+'.js' for name in
                ['index','QR8bitByte','QRBitBuffer','QRErrorCorrectLevel','QRMaskPattern','QRMath','QRMode','QRPolynomial','QRRSBlock','QRUtil']]
        with zipfile.ZipFile(payload,'w',zipfile.ZIP_DEFLATED,compresslevel=6) as z:
            for f in files:z.write(root/f,f)
            for f in vendor:z.write(qr/f,'node_modules/qrcode-terminal/'+f)
            z.write(node,'runtime/node.exe');z.write(notice,'runtime/LICENSE-node.txt');z.write(app,app.name)
            z.writestr('edition.txt','personal' if personal else 'public')
            z.writestr('node_modules/qrcode-terminal/vendor/QRCode/LICENSE.txt',
                      b'Copyright (c) 2009 Kazuhiko Arase\n\n'+b'Permission is hereby'+(root/'LICENSE').read_bytes().split(b'Permission is hereby',1)[1])
        with zipfile.ZipFile(payload) as z:
            assert z.testzip() is None
            assert not any(n.startswith(('private/','待发送/')) or n.endswith(('.sqlite','.log','.lnk')) for n in z.namelist())
        def compile(exe,test):
            run([compiler,*flags,'/target:exe' if test else '/target:winexe','/out:'+str(exe),'/r:System.IO.Compression.dll',
                '/resource:'+str(payload)+',app.zip','/define:'+('PERSONAL' if personal else 'PUBLIC')+(';TEST_INSTALL' if test else ''),root/'Installer.cs'])
        if verify:
            testexe=temp/'verify.exe';compile(testexe,True)
            dest=temp/'应用 中文 19';env={k:v for k,v in os.environ.items() if not k.startswith(('NODE_','WECHAT_SELF_'))}
            env.update(PATH=str(Path(os.environ['WINDIR'])/'System32'),WECHAT_SELF_WORKSPACE=str(temp/'workspace'))
            def execute(action,folder,expected):
                r=subprocess.run([testexe,action,folder],env=env,cwd=temp,capture_output=True,timeout=80,creationflags=subprocess.CREATE_NO_WINDOW)
                assert r.returncode==expected,(action,r.returncode,r.stderr)
                return r.stderr
            execute('install',dest,0)
            installed=dest/'runtime/node.exe'
            assert installed.read_bytes()==node.read_bytes()
            assert not (dest/'private').exists()
            assert run([installed,dest/'onboard.cjs','--preflight'],env=env,cwd=dest,capture_output=True).stdout.strip()==b'OFFLINE_OK'
            child=subprocess.Popen([installed,dest/'onboard.cjs'],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,env=env,cwd=dest,creationflags=subprocess.CREATE_NO_WINDOW)
            try:
                child.stdin.write(b'INFO\n');child.stdin.flush();line=child.stdout.readline()
                assert line.startswith(b'INFO NEW ') and (b'FIXED' if personal else b'LIMITED') in line,line
            finally:
                child.stdin.close();child.wait(timeout=15)
            run([dest/app.name,'--render-test'],env=env,cwd=dest)
            assert (dest/'setup-preview.png').stat().st_size>2000 and (dest/'tray-preview.png').stat().st_size>2000
            for f in ['private/scope-v1.json','private/private.sqlite','待发送/普通文件.pdf']:
                p=dest/f;p.parent.mkdir(exist_ok=True);p.write_bytes(b'untouched')
            (dest/'wechat.cjs').write_bytes(b'previous')
            assert b'ROLLBACK_TEST' in execute('rollback',dest,3)
            assert (dest/'wechat.cjs').read_bytes()==b'previous'
            execute('install',dest,0)
            assert (dest/'wechat.cjs').read_bytes()==(root/'wechat.cjs').read_bytes()
            for f in ['private/scope-v1.json','private/private.sqlite','待发送/普通文件.pdf']:
                assert (dest/f).read_bytes()==b'untouched'
            (dest/'workspace-rules.md').write_bytes(b'different')
            execute('install',dest,3);assert (dest/'workspace-rules.md').read_bytes()==b'different'
            other=temp/'unrelated';other.mkdir();(other/'notes.txt').write_bytes(b'safe');execute('install',other,3)
            assert len(list(other.iterdir()))==1
            print('PASS offline clean install, isolated PATH, UI render, rollback, upgrade, retained data, conflicts')
        result=temp/'setup.exe';compile(result,False);os.replace(result,target)
        print(target.name,target.stat().st_size,hashlib.sha256(target.read_bytes()).hexdigest())
if __name__=='__main__':
    a=argparse.ArgumentParser()
    a.add_argument('--node',default=shutil.which('node'))
    a.add_argument('--license',required=True)
    a.add_argument('--out',required=True)
    a.add_argument('--personal',action='store_true')
    a.add_argument('--verify',action='store_true')
    args=a.parse_args()
    build(Path(args.node).resolve(),Path(args.license).resolve(),Path(args.out).resolve(),args.personal,args.verify)
