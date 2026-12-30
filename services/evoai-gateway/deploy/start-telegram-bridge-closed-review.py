#!/usr/bin/env python3
"""Owner-reviewed closed bridge start/stop candidate. No persistent enable or poller changes."""
import getpass,grp,hashlib,hmac,json,os,pathlib,pwd,re,select,signal,stat,subprocess,sys,time

BOTS=('evo','vexa')
UIDS={'evo':992,'vexa':991}
GIDS={'evo':985,'vexa':984}
PROJECT='zzjfceazpjpavnyyigek'
RELEASE=pathlib.Path('/opt/ravdic/evoai-telegram-bridge/current')
UNIT=pathlib.Path('/etc/systemd/system/evoai-telegram-bridge@.service')
CREDS=pathlib.Path('/etc/ravdic/evoai-telegram-bridge-credentials')
APPROVAL=pathlib.Path('/run/evoai-telegram-bridge-approval')
SYSTEMD_RUNTIME=pathlib.Path('/run/systemd/system')
PERSISTENT=pathlib.Path('/etc/systemd/system')
SOURCES={
 'package.json':'61102ecf241300e70a86a039d1742722c881cda10b26124dc9b87d4050853221',
 'package-lock.json':'f02ec7698a75f2707b3092e47f8fdaceac74845ecf035c003f0abeb8da9006cc',
 'src/telegram-bot-service.mjs':'49d41b5733a4f8a9cc3af0501236118444c9604e47ae3910ff0e0f1ed4ace06b',
 'src/telegram-bot-service-config.mjs':'88ddc75bb711e8f33f10e3abfe02a77882e49cde1da43c86a595613e7a401acb',
 'src/telegram_bot_ingress_runtime_candidate.mjs':'860503998dfc201f72fd3ab3ce36d92be79e5110c217d6ded0d1165d8c2fd3dd',
 'src/telegram_bot_ingress_socket_candidate.mjs':'6c99891a3cd9a88778205ce2e73436f11bfbd3bf96b6acb9364b832860774212',
 'src/telegram-bot-bootstrap-candidate.mjs':'d79972617fdf25687394e20e3453928a36871d2ec2f7aeaa859cec69c7b91597',
 'deploy/evoai-telegram-bridge@.service.review':'e5498154093ac82fd76bb2e0ee6490fb4ecc7a7c0053c5aa488fed95c13b6e1b',
}
MARKER=b'EVOAI_TELEGRAM_BRIDGE_CLOSED_START_REVIEW\n'
def stop(): raise RuntimeError('BRIDGE_CLOSED_START_REVIEW_STOP')
def reconcile(): raise RuntimeError('BRIDGE_CLOSED_START_RECONCILIATION_REQUIRED')
def unit(bot):return 'evoai-telegram-bridge@'+bot+'.service'
def user(bot):return 'evoai-tg-'+bot
def runpath(bot):return pathlib.Path('/run/evoai-telegram-bridge-'+bot)
def dropdir(bot):return SYSTEMD_RUNTIME/(unit(bot)+'.d')
def dropfile(bot):return dropdir(bot)/'90-closed-review.conf'
def marker(bot):return APPROVAL/(bot+'.approved')
def manifest():return APPROVAL/'state.json'
def helper():return APPROVAL/'closed-metadata.mjs'
def droptxt(bot):
    return ('[Unit]\nConditionPathExists=\nConditionPathExists='+str(marker(bot))+'\n[Service]\nEnvironment=EVOAI_TELEGRAM_BOT_BRIDGE_ENABLED=true\nEnvironment=EVOAI_TELEGRAM_BOT_BRIDGE_APPROVED=true\nEnvironment=EVOAI_TELEGRAM_DB_PROJECT_REF='+PROJECT+'\n').encode()
def absent(p):return not os.path.lexists(p)
def identity(p):
    s=os.lstat(p);return [s.st_dev,s.st_ino]
def rootpath(p,kind,mode=None,gid=None,canonical=True):
    s=os.lstat(p)
    if s.st_uid!=0 or (gid is not None and s.st_gid!=gid) or stat.S_ISLNK(s.st_mode) or (canonical and pathlib.Path(os.path.realpath(p))!=p) or (kind=='dir' and not stat.S_ISDIR(s.st_mode)) or (kind=='file' and not stat.S_ISREG(s.st_mode)) or (mode is not None and stat.S_IMODE(s.st_mode)!=mode) or (mode is None and s.st_mode&0o022):stop()
    return s
def hashfile(p,digest):
    rootpath(p,'file');fd=os.open(p,os.O_RDONLY|os.O_NOFOLLOW)
    with os.fdopen(fd,'rb') as f:
        h=hashlib.sha256()
        while True:
            x=f.read(65536)
            if not x:break
            h.update(x)
    if not hmac.compare_digest(h.hexdigest(),digest):stop()
def call(args,timeout=15,output=False,check=True):
    p=subprocess.run(args,stdin=subprocess.DEVNULL,stderr=subprocess.DEVNULL,stdout=subprocess.PIPE if output else subprocess.DEVNULL,text=True,timeout=timeout,check=False)
    if check and p.returncode!=0:stop()
    return p.stdout if output else p.returncode
def show(name,keys):
    raw=call(['/usr/bin/systemctl','show','--no-pager',name]+['-p'+k for k in keys],output=True)
    parsed={}
    for line in raw.splitlines():
        if '=' not in line:stop()
        k,v=line.split('=',1)
        if k not in keys or k in parsed:stop()
        parsed[k]=v
    if set(parsed)!=set(keys):stop()
    return parsed
UNIT_KEYS=('ActiveState','SubState','MainPID','UnitFileState','FragmentPath','DropInPaths','User','Group','SupplementaryGroups','RuntimeDirectory')
def unitcheck(bot,active,drop):
    q=show(unit(bot),UNIT_KEYS)
    if q['UnitFileState']!='disabled' or q['FragmentPath']!=str(UNIT) or q['DropInPaths']!=(str(dropfile(bot)) if drop else '') or q['User']!=user(bot) or q['Group']!=user(bot) or q['SupplementaryGroups'] or q['RuntimeDirectory']!='evoai-telegram-bridge-'+bot:stop()
    if active:
        if q['ActiveState']!='active' or q['SubState']!='running' or not q['MainPID'].isdigit() or int(q['MainPID'])<=0:stop()
    elif q['ActiveState']!='inactive' or q['MainPID']!='0':stop()
    return q
def acl(p):
    return call(['/usr/bin/getfacl','-c','-n','-p','--',str(p)],output=True).strip().splitlines()
def perms(mode,shift):return ''.join(ch if mode&(1<<(shift+bit)) else '-' for ch,bit in [('r',2),('w',1),('x',0)])
def base_acl(p,mode):
    if acl(p)!=['user::'+perms(mode,6),'group::'+perms(mode,3),'other::'+perms(mode,0)]:stop()
def source_credentials():
    rootpath(CREDS,'dir',0o700,0);base_acl(CREDS,0o700)
    for bot in BOTS:
        d=CREDS/bot;rootpath(d,'dir',0o700,0);base_acl(d,0o700)
        if sorted(os.listdir(d))!=['db-ca.pem','db-url','proof-key']:stop()
        for name in ['db-ca.pem','db-url','proof-key']:
            s=rootpath(d/name,'file',0o600,0);base_acl(d/name,0o600)
            if not 1<=s.st_size<=65536:stop()
    g=pathlib.Path('/etc/ravdic/evoai-gateway-credentials');rootpath(g,'dir')
    for name in ['telegram-proof-key','ca.pem']:
        p=g/name;s=rootpath(p,'file')
        mode=stat.S_IMODE(s.st_mode);base_acl(p,mode)
        if name=='telegram-proof-key' and mode not in (0o400,0o600):stop()
        if not 1<=s.st_size<=65536:stop()
def service_identities():
    out={}
    for bot in BOTS:
        u=pwd.getpwnam(user(bot));g=grp.getgrnam(user(bot))
        if u.pw_uid!=UIDS[bot] or u.pw_gid!=g.gr_gid or u.pw_gid!=GIDS[bot] or set(os.getgrouplist(u.pw_name,u.pw_gid))!={u.pw_gid}:stop()
        out[bot]=(u.pw_uid,u.pw_gid)
    if len({v[0] for v in out.values()})!=2 or len({v[1] for v in out.values()})!=2:stop()
    return out
def poller_groups(ids):
    q=show('evoai-telegram.service',('User','Group','SupplementaryGroups'))
    if not q['User'] or q['User']=='root':stop()
    u=pwd.getpwnam(q['User']);gids=set(os.getgrouplist(u.pw_name,u.pw_gid))
    if q['Group']:gids.add(grp.getgrnam(q['Group']).gr_gid if not q['Group'].isdigit() else int(q['Group']))
    for g in q['SupplementaryGroups'].split():gids.add(int(g) if g.isdigit() else grp.getgrnam(g).gr_gid)
    if u.pw_uid==0 or gids.intersection({v[1] for v in ids.values()}):stop()
    return q,sorted(gids)
def installed():
    rootpath(RELEASE,'dir');rootpath(RELEASE.parent,'dir')
    hashfile(UNIT,SOURCES['deploy/evoai-telegram-bridge@.service.review'])
    for p,d in SOURCES.items():hashfile(RELEASE/p,d)
    n=0
    for p,dirs,files in os.walk(RELEASE/'node_modules',followlinks=False):
        rootpath(pathlib.Path(p),'dir')
        for d in dirs:rootpath(pathlib.Path(p)/d,'dir')
        for f in files:
            n+=1
            if n>5000:stop()
            rootpath(pathlib.Path(p)/f,'file')
    if n==0:stop()
def mounted_acl(pid,bot,uid):
    d=pathlib.Path('/proc')/str(pid)/'root/run/credentials'/unit(bot)
    mount='/run/credentials/'+unit(bot)
    rows=[line.split() for line in (pathlib.Path('/proc')/str(pid)/'mountinfo').read_text().splitlines()]
    rows=[x for x in rows if len(x)>6 and x[4]==mount]
    if len(rows)!=1:stop()
    x=rows[0];sep=x.index('-');opt=set(x[5].split(','))
    if x[sep+1] not in ('tmpfs','ramfs') or not {'ro','nosuid','nodev','noexec'}.issubset(opt) or 'rw' in opt:stop()
    if sorted(os.listdir(d))!=['telegram-db-ca.pem','telegram-db-url','telegram-proof-key']:stop()
    for p,isdir in [(d,True)]+[(d/n,False) for n in os.listdir(d)]:
        s=os.lstat(p);mode=stat.S_IMODE(s.st_mode);perm='r-x' if isdir else 'r--'
        if not (stat.S_ISDIR(s.st_mode) if isdir else stat.S_ISREG(s.st_mode)):stop()
        a=acl(p)
        if s.st_uid==0 and s.st_gid==0 and mode==(0o550 if isdir else 0o440):
            if a!=['user::'+perm,'user:'+str(uid)+':'+perm,'group::---','mask::'+perm,'other::---']:stop()
        elif s.st_uid==uid and mode==(0o500 if isdir else 0o400):
            if a!=['user::'+perm,'group::---','other::---']:stop()
        else:stop()
def process_scope(pid,uid,gid,socket):
    proc=pathlib.Path('/proc')/str(pid)
    q={}
    for l in (proc/'status').read_text().splitlines():
        if l.startswith(('Uid:','Gid:','Groups:')):
            k,v=l.split(':',1);q[k]=[int(x) for x in v.split()]
    if q.get('Uid')!=[uid]*4 or q.get('Gid')!=[gid]*4 or set(q.get('Groups',[]))!={gid}:stop()
    owned=set()
    for p in (proc/'fd').iterdir():
        try:
            m=re.fullmatch(r'socket:\[(\d+)\]',os.readlink(p))
            if m:owned.add(m.group(1))
        except FileNotFoundError:pass
    if not owned:stop()
    for proto in ('tcp','tcp6'):
        for line in (proc/'net'/proto).read_text().splitlines()[1:]:
            a=line.split()
            if len(a)>9 and a[3]=='0A' and a[9] in owned:stop()
    listening=[]
    for line in (proc/'net/unix').read_text().splitlines()[1:]:
        a=line.split(maxsplit=7)
        if len(a)>=7 and a[6] in owned and int(a[3],16)&0x10000:
            listening.append(a[7] if len(a)==8 else '')
    if listening!=[str(socket)]:stop()
def socket_ready(bot,ids):
    q=unitcheck(bot,True,True);pid=int(q['MainPID'])
    uid,gid=ids[bot];d=runpath(bot);s=d/'ingress.sock'
    ds=os.lstat(d);ss=os.lstat(s)
    if not stat.S_ISDIR(ds.st_mode) or ds.st_uid!=uid or ds.st_gid!=gid or stat.S_IMODE(ds.st_mode)!=0o750 or sorted(os.listdir(d))!=['ingress.sock']:stop()
    if not stat.S_ISSOCK(ss.st_mode) or ss.st_uid!=uid or ss.st_gid!=gid or stat.S_IMODE(ss.st_mode)!=0o660:stop()
    process_scope(pid,uid,gid,s);mounted_acl(pid,bot,uid)
    if unitcheck(bot,True,True)['MainPID']!=str(pid):stop()
def write_new(p,data,mode):
    fd=os.open(p,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,mode)
    with os.fdopen(fd,'wb') as f:os.fchmod(f.fileno(),mode);f.write(data);f.flush();os.fsync(f.fileno())
def mkdir_new(p,mode):
    p.mkdir(mode=mode);os.chmod(p,mode);return identity(p)
def record(state,p,kind,mode,contents=None):
    state['records'].append({'path':str(p),'id':identity(p),'kind':kind,'mode':mode,'hash':hashlib.sha256(contents).hexdigest() if contents is not None else None})
def persist(state):
    p=manifest();tmp=APPROVAL/'state.json.new'
    if not absent(tmp):reconcile()
    if not absent(p):rootpath(p,'file',0o600,0)
    write_new(tmp,(json.dumps(state,sort_keys=True,separators=(',',':'))+'\n').encode(),0o600)
    os.replace(tmp,p)
def valid_records(state):
    allowed={str(APPROVAL):('dir',0o700),str(helper()):('file',0o400)}
    for b in BOTS:allowed.update({str(marker(b)):('file',0o400),str(dropdir(b)):('dir',0o755),str(dropfile(b)):('file',0o644)})
    if set(state)!= {'records','attempted','complete'} or not isinstance(state['records'],list) or not isinstance(state['attempted'],list) or len(set(state['attempted']))!=len(state['attempted']) or any(b not in BOTS for b in state['attempted']) or not isinstance(state['complete'],bool):reconcile()
    seen=set()
    for r in state['records']:
        if set(r)!= {'path','id','kind','mode','hash'} or r['path'] not in allowed or r['path'] in seen or allowed[r['path']]!=(r['kind'],r['mode']):reconcile()
        p=pathlib.Path(r['path']);seen.add(r['path'])
        rootpath(p,r['kind'],r['mode'],0)
        if identity(p)!=r['id']:reconcile()
        if r['kind']=='file':
            if not re.fullmatch(r'[0-9a-f]{64}',r['hash'] or ''):reconcile()
            hashfile(p,r['hash'])
            for b in BOTS:
                if p==dropfile(b) and p.read_bytes()!=droptxt(b):reconcile()
                if p==marker(b) and p.read_bytes()!=MARKER:reconcile()
        elif r['hash'] is not None:reconcile()
    if str(APPROVAL) not in seen:reconcile()
    for b in state['attempted']:
        if not {str(dropfile(b)),str(dropdir(b)),str(marker(b))}.issubset(seen):reconcile()
    if state['complete'] and (seen!=set(allowed) or state['attempted']!=list(BOTS)):reconcile()
    for b in BOTS:
        if str(dropdir(b)) in seen:
            expected=['90-closed-review.conf'] if str(dropfile(b)) in seen else []
            if sorted(os.listdir(dropdir(b)))!=expected:reconcile()
    expect={pathlib.Path(x).name for x in seen if pathlib.Path(x).parent==APPROVAL}
    if not absent(manifest()):expect.add('state.json')
    if set(os.listdir(APPROVAL))!=expect:reconcile()
def cleanup(state):
    try:
        valid_records(state)
        for b in reversed(state['attempted']):
            q=show(unit(b),UNIT_KEYS)
            if q['FragmentPath']!=str(UNIT) or q['DropInPaths']!=str(dropfile(b)) or q['UnitFileState']!='disabled':reconcile()
            call(['/usr/bin/systemctl','stop',unit(b)],timeout=20)
            unitcheck(b,False,True)
            if not absent(runpath(b)):reconcile()
        for r in reversed(state['records']):
            p=pathlib.Path(r['path'])
            if p==APPROVAL:continue
            if identity(p)!=r['id']:reconcile()
            if r['kind']=='dir':p.rmdir()
            else:p.unlink()
        if not absent(manifest()):
            rootpath(manifest(),'file',0o600,0);manifest().unlink()
        APPROVAL.rmdir()
        call(['/usr/bin/systemctl','daemon-reload'])
        for b in BOTS:unitcheck(b,False,False)
    except Exception:reconcile()
def copy_helper(src,digest):
    if not re.fullmatch(r'[a-f0-9]{64}',digest):stop()
    fd=os.open(src,os.O_RDONLY|os.O_NOFOLLOW)
    with os.fdopen(fd,'rb') as f:
        s=os.fstat(f.fileno())
        if not stat.S_ISREG(s.st_mode) or not 1<=s.st_size<=131072:stop()
        data=f.read(131073)
    if len(data)>131072 or not hmac.compare_digest(hashlib.sha256(data).hexdigest(),digest):stop()
    write_new(helper(),data,0o400);return data
def await_line(p,expected,timeout):
    if not select.select([p.stdout],[],[],timeout)[0]:stop()
    line=p.stdout.readline()
    if line!=expected+b'\n':stop()
def stop_meta(p):
    if not p:return
    try:
        p.stdin.close();p.wait(timeout=5)
    except Exception:
        try:p.kill();p.wait(timeout=5)
        except Exception:pass
def prompt_password():
    fd=os.open('/dev/tty',os.O_RDWR|os.O_NOCTTY);os.close(fd)
    return getpass.getpass('Enter RAVDIC Cloud DATABASE administrator password (hidden): ')
def launch_meta():
    return subprocess.Popen(['/usr/bin/node',str(helper()),'--verify-main-closed-metadata'],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,env={'PATH':'/usr/bin:/bin'},close_fds=True)
def alarm_stop(_signum,_frame):stop()
def start_closed(src,digest):
    installed();source_credentials();ids=service_identities();poller_before=poller_groups(ids)
    rootpath(SYSTEMD_RUNTIME,'dir');rootpath(APPROVAL.parent,'dir')
    if not absent(APPROVAL):stop()
    for b in BOTS:
        unitcheck(b,False,False)
        if not absent(runpath(b)) or not absent(dropdir(b)) or not absent(PERSISTENT/(unit(b)+'.d')) or not absent(CREDS/b/'approved'):stop()
    for p in [PERSISTENT/'evoai-telegram-bridge@.service.d',SYSTEMD_RUNTIME/'evoai-telegram-bridge@.service.d']:
        if not absent(p):stop()
    state={'records':[],'attempted':[],'complete':False};p=None;password='';alarm_previous=None
    try:
        mkdir_new(APPROVAL,0o700);record(state,APPROVAL,'dir',0o700)
        data=copy_helper(src,digest);record(state,helper(),'file',0o400,data);persist(state)
        password=prompt_password()
        if not password or len(password.encode())>4096 or any(x in password for x in ('\n','\r','\0')):stop()
        p=launch_meta()
        p.stdin.write(password.encode()+b'\n');p.stdin.flush();password=''
        await_line(p,b'BRIDGE_CLOSED_METADATA_LOCK_READY',15)
        # Bound entire startup/postflight strictly below the metadata transaction idle limit.
        alarm_previous=signal.signal(signal.SIGALRM,alarm_stop);signal.setitimer(signal.ITIMER_REAL,50)
        for b in BOTS:
            write_new(marker(b),MARKER,0o400);record(state,marker(b),'file',0o400,MARKER)
            mkdir_new(dropdir(b),0o755);record(state,dropdir(b),'dir',0o755)
            data=droptxt(b);write_new(dropfile(b),data,0o644);record(state,dropfile(b),'file',0o644,data)
            persist(state)
        call(['/usr/bin/systemctl','daemon-reload'])
        for b in BOTS:
            unitcheck(b,False,True)
            state['attempted'].append(b);persist(state)
            call(['/usr/bin/systemctl','start',unit(b)],timeout=15)
            deadline=time.monotonic()+12
            while not (runpath(b)/'ingress.sock').exists():
                if time.monotonic()>=deadline:stop()
                time.sleep(.2)
            socket_ready(b,ids)
        for b in BOTS:socket_ready(b,ids)
        if poller_groups(ids)!=poller_before:stop()
        p.stdin.write(b'VERIFY_RELEASE\n');p.stdin.flush();await_line(p,b'BRIDGE_CLOSED_METADATA_RELEASED',15)
        p.stdin.close();p.wait(timeout=5)
        if p.returncode!=0:stop()
        p=None;signal.setitimer(signal.ITIMER_REAL,0);signal.signal(signal.SIGALRM,alarm_previous);alarm_previous=None
        state['complete']=True;persist(state);valid_records(state)
        print('BRIDGE_CLOSED_RUNTIME_READY_TWO_UNIX_LISTENERS_NO_POLLER_OR_BOOT_ENABLE')
    except Exception:
        if alarm_previous is not None:
            signal.setitimer(signal.ITIMER_REAL,0);signal.signal(signal.SIGALRM,alarm_previous)
        try:
            if state['records']:cleanup(state)
        finally:stop_meta(p);password=''
        stop()
def stop_closed():
    rootpath(APPROVAL,'dir',0o700,0);s=rootpath(manifest(),'file',0o600,0)
    if s.st_size>32768:reconcile()
    state=json.loads(manifest().read_text());cleanup(state)
    print('BRIDGE_CLOSED_RUNTIME_STOPPED_ONLY_REVIEW_OBJECTS_REMOVED')
def main():
    if os.geteuid()!=0:stop()
    if len(sys.argv)==4 and sys.argv[1]=='--start-closed-reviewed':start_closed(sys.argv[2],sys.argv[3])
    elif len(sys.argv)==2 and sys.argv[1]=='--stop-closed-reviewed':stop_closed()
    else:stop()
if __name__=='__main__':
    try:main()
    except Exception as e:
        print('BRIDGE_CLOSED_START_RECONCILIATION_REQUIRED' if str(e)=='BRIDGE_CLOSED_START_RECONCILIATION_REQUIRED' else 'BRIDGE_CLOSED_START_REVIEW_STOP',file=sys.stderr)
        sys.exit(1)
