#!/usr/bin/env python3
"""075 stopped-only exact bridge runtime patch review. Never starts/stops/enables a unit."""
import fcntl,hashlib,hmac,json,os,pathlib,re,stat,subprocess,sys

ROOT=pathlib.Path('/opt/ravdic/evoai-telegram-bridge')
RELEASE=ROOT/'current'
UNIT=pathlib.Path('/etc/systemd/system/evoai-telegram-bridge@.service')
RUNTIME_SYSTEMD=pathlib.Path('/run/systemd/system')
PERSISTENT_SYSTEMD=pathlib.Path('/etc/systemd/system')
APPROVAL=pathlib.Path('/run/evoai-telegram-bridge-approval')
CREDS=pathlib.Path('/etc/ravdic/evoai-telegram-bridge-credentials')
TARGET=RELEASE/'src/telegram_bot_ingress_runtime_candidate.mjs'
BACKUP=ROOT/'runtime-backup-074-proof-context'
OLD='860503998dfc201f72fd3ab3ce36d92be79e5110c217d6ded0d1165d8c2fd3dd'
NEW='29fc30444c521bd036d31107d7cd00718e4fae871360b4c8e10bf0cc166322f1'
SOURCES={
 'package.json':'61102ecf241300e70a86a039d1742722c881cda10b26124dc9b87d4050853221',
 'package-lock.json':'f02ec7698a75f2707b3092e47f8fdaceac74845ecf035c003f0abeb8da9006cc',
 'src/telegram-bot-service.mjs':'49d41b5733a4f8a9cc3af0501236118444c9604e47ae3910ff0e0f1ed4ace06b',
 'src/telegram-bot-service-config.mjs':'88ddc75bb711e8f33f10e3abfe02a77882e49cde1da43c86a595613e7a401acb',
 'src/telegram_bot_ingress_socket_candidate.mjs':'6c99891a3cd9a88778205ce2e73436f11bfbd3bf96b6acb9364b832860774212',
 'src/telegram-bot-bootstrap-candidate.mjs':'d79972617fdf25687394e20e3453928a36871d2ec2f7aeaa859cec69c7b91597',
 'deploy/evoai-telegram-bridge@.service.review':'e5498154093ac82fd76bb2e0ee6490fb4ecc7a7c0053c5aa488fed95c13b6e1b',
}
KEYS=('ActiveState','MainPID','UnitFileState','FragmentPath','DropInPaths','User','Group','SupplementaryGroups','RuntimeDirectory')
def stop():raise RuntimeError('BRIDGE_RUNTIME_PATCH_REVIEW_STOP')
def reconcile():raise RuntimeError('BRIDGE_RUNTIME_PATCH_RECONCILIATION_REQUIRED')
def unit(bot):return 'evoai-telegram-bridge@'+bot+'.service'
def runpath(bot):return pathlib.Path('/run/evoai-telegram-bridge-'+bot)
def absent(p):return not os.path.lexists(p)
def identity(p):
    s=os.lstat(p);return [s.st_dev,s.st_ino]
def rootpath(p,kind,mode=None):
    s=os.lstat(p)
    if s.st_uid!=0 or s.st_gid!=0 or stat.S_ISLNK(s.st_mode) or pathlib.Path(os.path.realpath(p))!=p or (kind=='file' and not stat.S_ISREG(s.st_mode)) or (kind=='dir' and not stat.S_ISDIR(s.st_mode)) or (mode is not None and stat.S_IMODE(s.st_mode)!=mode) or (mode is None and s.st_mode&0o022):stop()
    return s
def hashbytes(data):return hashlib.sha256(data).hexdigest()
def read_regular(p,maximum=131072):
    fd=os.open(p,os.O_RDONLY|os.O_NOFOLLOW)
    with os.fdopen(fd,'rb') as f:
        s=os.fstat(f.fileno())
        if not stat.S_ISREG(s.st_mode) or not 1<=s.st_size<=maximum:stop()
        d=f.read(maximum+1)
        if not 1<=len(d)<=maximum:stop()
        return d
def checked_file(p,digest,mode=None):
    rootpath(p,'file',mode)
    d=read_regular(p)
    if not hmac.compare_digest(hashbytes(d),digest):stop()
    return d
def command(args,output=False):
    p=subprocess.run(args,stdin=subprocess.DEVNULL,stderr=subprocess.DEVNULL,stdout=subprocess.PIPE if output else subprocess.DEVNULL,text=True,timeout=10,env={'PATH':'/usr/bin:/bin'})
    if p.returncode!=0:stop()
    return p.stdout if output else None
def show(name):
    raw=command(['/usr/bin/systemctl','show','--no-pager',name]+['-p'+k for k in KEYS],True)
    fields={}
    for line in raw.splitlines():
        if '=' not in line:stop()
        k,v=line.split('=',1)
        if k not in KEYS or k in fields:stop()
        fields[k]=v
    if set(fields)!=set(KEYS):stop()
    return fields
def stopped():
    if not absent(APPROVAL):stop()
    for bot in ('evo','vexa'):
        u=unit(bot);q=show(u)
        expected={'ActiveState':'inactive','MainPID':'0','UnitFileState':'disabled','FragmentPath':str(UNIT),'DropInPaths':'','User':'evoai-tg-'+bot,'Group':'evoai-tg-'+bot,'SupplementaryGroups':'','RuntimeDirectory':'evoai-telegram-bridge-'+bot}
        if q!=expected:stop()
        for p in (runpath(bot),RUNTIME_SYSTEMD/(u+'.d'),PERSISTENT_SYSTEMD/(u+'.d'),CREDS/bot/'approved'):
            if not absent(p):stop()
    for p in (RUNTIME_SYSTEMD/'evoai-telegram-bridge@.service.d',PERSISTENT_SYSTEMD/'evoai-telegram-bridge@.service.d'):
        if not absent(p):stop()
def check_environment(expected):
    rootpath(ROOT,'dir');rootpath(RELEASE,'dir');rootpath(TARGET.parent,'dir')
    stopped()
    checked_file(UNIT,SOURCES['deploy/evoai-telegram-bridge@.service.review'])
    for name,digest in SOURCES.items():checked_file(RELEASE/name,digest)
    return checked_file(TARGET,expected,0o644)
def syncdir(p):
    fd=os.open(p,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
    try:os.fsync(fd)
    finally:os.close(fd)
def write_new(p,data,mode):
    fd=os.open(p,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,mode)
    with os.fdopen(fd,'wb') as f:
        os.fchmod(f.fileno(),mode);f.write(data);f.flush();os.fsync(f.fileno())
    return identity(p)
def statepath():return BACKUP/'state.json'
def savedpath():return BACKUP/'original-runtime.mjs'
def temppath():return TARGET.parent/'.runtime-proof-context-075-review.mjs'
def persist(state):
    p=statepath();tmp=BACKUP/'state.json.new'
    if not absent(tmp):reconcile()
    if not absent(p):rootpath(p,'file',0o600)
    write_new(tmp,(json.dumps(state,sort_keys=True,separators=(',',':'))+'\n').encode(),0o600)
    os.replace(tmp,p);syncdir(BACKUP)
def read_state():
    rootpath(BACKUP,'dir',0o700);s=rootpath(statepath(),'file',0o600)
    if s.st_size>8192 or set(os.listdir(BACKUP))!={'state.json','original-runtime.mjs'}:reconcile()
    state=json.loads(statepath().read_text())
    if set(state)!={'old','new','backup_dir_id','backup_id','old_target_id','new_target_id','phase'} or state['old']!=OLD or state['new']!=NEW or state['backup_dir_id']!=identity(BACKUP) or state['phase'] not in ('prepared','applied','rolled_back','not_applied'):reconcile()
    old=checked_file(savedpath(),OLD,0o600)
    if state['backup_id']!=identity(savedpath()):reconcile()
    return state,old
def remove_temp(ii):
    p=temppath()
    if ii is None:return
    if absent(p):return
    if identity(p)!=ii:reconcile()
    rootpath(p,'file',0o644);p.unlink();syncdir(p.parent)
def install_source(data,expected_current,current_id,expected_new,on_prepare=None):
    # Caller holds advisory filesystem lock. Recheck stopped state and exact current inode before replace.
    if hashbytes(data)!=expected_new or not absent(temppath()):stop()
    temp_id=None
    try:
        temp_id=write_new(temppath(),data,0o644)
        checked_file(temppath(),expected_new,0o644)
        command(['/usr/bin/node','--check',str(temppath())])
        check_environment(expected_current)
        if identity(TARGET)!=current_id:reconcile()
        if on_prepare is not None:on_prepare(temp_id)
        os.replace(temppath(),TARGET);syncdir(TARGET.parent)
        # rename preserves the temp inode on the exact same filesystem.
        if identity(TARGET)!=temp_id:reconcile()
        return temp_id
    except Exception:
        # Caller reconciles if replacement happened even if return never did.
        if temp_id is not None and not absent(temppath()):remove_temp(temp_id)
        raise
def restore(state,old):
    if state['backup_dir_id']!=identity(BACKUP) or state['backup_id']!=identity(savedpath()) or hashbytes(old)!=OLD:reconcile()
    check_environment(NEW)
    if identity(TARGET)!=state['new_target_id']:reconcile()
    new_id=install_source(old,NEW,state['new_target_id'],OLD)
    check_environment(OLD)
    if identity(TARGET)!=new_id:reconcile()
    state['phase']='rolled_back';persist(state)
def apply(source):
    old=check_environment(OLD)
    if not absent(BACKUP) or not absent(temppath()):stop()
    new=read_regular(source)
    if not hmac.compare_digest(hashbytes(new),NEW):stop()
    old_id=identity(TARGET);state=None
    try:
        BACKUP.mkdir(mode=0o700);os.chmod(BACKUP,0o700)
        backup_id=write_new(savedpath(),old,0o600);checked_file(savedpath(),OLD,0o600)
        state={'old':OLD,'new':NEW,'backup_dir_id':identity(BACKUP),'backup_id':backup_id,'old_target_id':old_id,'new_target_id':None,'phase':'prepared'}
        persist(state)
        def prepared(temp_id):
            state['new_target_id']=temp_id;persist(state)
        state['new_target_id']=install_source(new,OLD,old_id,NEW,prepared)
        check_environment(NEW)
        if identity(TARGET)!=state['new_target_id']:reconcile()
        state['phase']='applied';persist(state)
    except Exception:
        if state is None:reconcile()
        try:
            # Exact staged inode was durably recorded before replace. If replace
            # succeeded but fsync/check failed, only restore that proven inode.
            actual=read_regular(TARGET)
            if hashbytes(actual)==NEW:
                if state['new_target_id'] is None or identity(TARGET)!=state['new_target_id']:reconcile()
                restore(state,old)
                raise RuntimeError('BRIDGE_RUNTIME_PATCH_ROLLED_BACK')
            if hashbytes(actual)==OLD and identity(TARGET)==old_id:
                check_environment(OLD);state['phase']='not_applied';persist(state)
            else:reconcile()
        except RuntimeError as e:
            if str(e)=='BRIDGE_RUNTIME_PATCH_ROLLED_BACK':raise
            reconcile()
        except Exception:reconcile()
        stop()
    print('BRIDGE_RUNTIME_PROOF_CONTEXT_PATCH_READY_DISABLED_NO_START')
def rollback():
    state,old=read_state()
    if state['phase'] not in ('applied','prepared') or state['new_target_id'] is None:stop()
    try:restore(state,old)
    except Exception:reconcile()
    print('BRIDGE_RUNTIME_PROOF_CONTEXT_ROLLBACK_READY_DISABLED_NO_START')
def main():
    if os.geteuid()!=0 or not (len(sys.argv)==3 and sys.argv[1]=='--apply-reviewed-stopped' or len(sys.argv)==2 and sys.argv[1]=='--rollback-reviewed-stopped'):stop()
    rootpath(ROOT,'dir')
    fd=os.open(ROOT,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
    try:
        fcntl.flock(fd,fcntl.LOCK_EX|fcntl.LOCK_NB)
        if sys.argv[1]=='--apply-reviewed-stopped':apply(pathlib.Path(sys.argv[2]))
        else:rollback()
    finally:os.close(fd)
if __name__=='__main__':
    try:main()
    except Exception as e:
        allowed={'BRIDGE_RUNTIME_PATCH_RECONCILIATION_REQUIRED','BRIDGE_RUNTIME_PATCH_ROLLED_BACK'}
        print(str(e) if str(e) in allowed else 'BRIDGE_RUNTIME_PATCH_REVIEW_STOP',file=sys.stderr)
        sys.exit(1)
