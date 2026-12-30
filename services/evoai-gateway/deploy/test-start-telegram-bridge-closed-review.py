#!/usr/bin/env python3
"""Root-only disposable CI fixture; no installed units, actual bot credentials, or live calls."""
import hashlib,importlib.util,io,json,os,pathlib,shutil,socket,subprocess,sys,tempfile,time
from unittest.mock import patch
spec=importlib.util.spec_from_file_location('closed_review',pathlib.Path(__file__).with_name('start-telegram-bridge-closed-review.py'))
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)

def reject(fn):
    try: fn()
    except RuntimeError:return
    raise AssertionError('expected closed review rejection')
class FakeMeta:
    def __init__(self):self.stdin=io.BytesIO();self.stdout=io.BytesIO();self.returncode=0
    def wait(self,timeout=None):return 0
    def kill(self):pass
def fixture(base,fail_bot=None,tamper=False):
    base.mkdir();sysdir=base/'systemd';sysdir.mkdir();persist=base/'persistent';persist.mkdir();creds=base/'creds';creds.mkdir()
    for b in m.BOTS:(creds/b).mkdir()
    src=base/'metadata.mjs';src.write_text('// fake only\n');digest=hashlib.sha256(src.read_bytes()).hexdigest()
    activity=[];active=set();metadata=[];before={'User':'fixture-poller','Group':'fixture-poller','SupplementaryGroups':''}
    def runpath(b):return base/('runtime-'+b)
    def show(name,keys):
        b=name.split('@')[1].split('.')[0];isactive=b in active
        values={'ActiveState':'active' if isactive else 'inactive','SubState':'running' if isactive else 'dead','MainPID':'123' if isactive else '0','UnitFileState':'disabled','FragmentPath':str(m.UNIT),'DropInPaths':str(m.dropfile(b)) if m.dropfile(b).exists() else '','User':m.user(b),'Group':m.user(b),'SupplementaryGroups':'','RuntimeDirectory':'evoai-telegram-bridge-'+b}
        return {k:values[k] for k in keys}
    def command(args,**kw):
        assert args[0]=='/usr/bin/systemctl'
        action=args[1];activity.append(tuple(args[1:]))
        if action=='daemon-reload':assert len(args)==2;return 0
        assert action in ('start','stop') and args[2] in [m.unit(b) for b in m.BOTS]
        b=args[2].split('@')[1].split('.')[0]
        if action=='start':
            if b==fail_bot:raise RuntimeError('fixture start failure')
            active.add(b);runpath(b).mkdir();(runpath(b)/'ingress.sock').touch()
        else:
            active.discard(b)
            if runpath(b).exists():shutil.rmtree(runpath(b))
        return 0
    def ready(b,ids):
        assert b in active and (runpath(b)/'ingress.sock').exists()
    def line(p,expected,timeout):metadata.append(expected)
    with patch.multiple(m,APPROVAL=base/'approval',SYSTEMD_RUNTIME=sysdir,PERSISTENT=persist,CREDS=creds,UNIT=base/'unit',runpath=runpath,installed=lambda:None,source_credentials=lambda:None,service_identities=lambda:{'evo':(992,1001),'vexa':(991,1002)},poller_groups=lambda ids:(before,[1500]),show=show,call=command,socket_ready=ready,prompt_password=lambda:'fixture-only',launch_meta=FakeMeta,await_line=line):
        if fail_bot:
            reject(lambda:m.start_closed(src,digest))
            assert not active and not m.APPROVAL.exists() and not list(sysdir.iterdir())
            assert ('stop',m.unit('evo')) in activity and ('stop',m.unit('vexa')) in activity
            assert metadata==[b'BRIDGE_CLOSED_METADATA_LOCK_READY']
        else:
            m.start_closed(src,digest)
            assert active==set(m.BOTS) and metadata==[b'BRIDGE_CLOSED_METADATA_LOCK_READY',b'BRIDGE_CLOSED_METADATA_RELEASED']
            for bot in m.BOTS:
                got=m.dropfile(bot).read_text()
                assert 'ConditionPathExists=\nConditionPathExists='+str(m.marker(bot))+'\n' in got
                assert 'EVOAI_TELEGRAM_BOT_BRIDGE_ENABLED=true\n' in got
                assert 'EVOAI_TELEGRAM_BOT_BRIDGE_APPROVED=true\n' in got
                assert not (creds/bot/'approved').exists()
            if tamper:
                m.marker('evo').write_bytes(b'changed\n');old=activity[:]
                reject(m.stop_closed);assert activity==old and active==set(m.BOTS)
            else:
                m.stop_closed()
                assert not active and not m.APPROVAL.exists() and not list(sysdir.iterdir()) and not list(persist.iterdir())
        assert not any('enable' in x or 'evoai-telegram.service' in x for x in activity)
with tempfile.TemporaryDirectory(prefix='evoai-closed-start-fixture-') as tmp:
    t=pathlib.Path(tmp);fixture(t/'ok');fixture(t/'failed',fail_bot='vexa');fixture(t/'tampered',tamper=True)
    # Actual Linux owned listener metadata, both positive Unix-only and TCP negative.
    for tcp in (False,True):
        path=t/('unix-'+str(tcp)+'.sock')
        code='import os,socket,sys,time;os.setgroups([os.getgid()]);u=socket.socket(socket.AF_UNIX);u.bind(sys.argv[1]);u.listen();'+('q=socket.socket();q.bind(("127.0.0.1",0));q.listen();' if tcp else '')+'print("READY",flush=True);time.sleep(20)'
        p=subprocess.Popen([sys.executable,'-c',code,str(path)],stdout=subprocess.PIPE,text=True)
        try:
            assert p.stdout.readline().strip()=='READY'
            if tcp:reject(lambda:m.process_scope(p.pid,os.getuid(),os.getgid(),path))
            else:m.process_scope(p.pid,os.getuid(),os.getgid(),path)
        finally:p.terminate();p.wait(timeout=5)
print('TELEGRAM_BRIDGE_RUNTIME_ONLY_LIFECYCLE=PASS;EXACT_DROPINS;CONDITION_RESET;NO_BOOT_ENABLE;NO_POLLER_ACTION;SECOND_START_ROLLBACK;TAMPER_RECONCILIATION;ACTUAL_UNIX_NO_TCP_LISTEN')
