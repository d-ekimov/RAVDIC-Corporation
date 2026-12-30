#!/usr/bin/env python3
"""Root owner-run disabled installer candidate. Verification-only mode changes no host service."""
import hashlib, hmac, json, os, pathlib, pwd, grp, re, shutil, stat, subprocess, sys, tarfile, tempfile

ROOT=pathlib.Path('/opt/ravdic/evoai-telegram-bridge')
UNIT=pathlib.Path('/etc/systemd/system/evoai-telegram-bridge@.service')
CREDS=pathlib.Path('/etc/ravdic/evoai-telegram-bridge-credentials')
NAMES=('evoai-tg-evo','evoai-tg-vexa')
EXACT={
 'package.json','package-lock.json',
 'src/telegram-bot-service.mjs','src/telegram-bot-service-config.mjs',
 'src/telegram_bot_ingress_runtime_candidate.mjs','src/telegram_bot_ingress_socket_candidate.mjs',
 'src/telegram-bot-bootstrap-candidate.mjs',
 'deploy/evoai-telegram-bridge@.service.review',
}
MAX_ARCHIVE=32*1024*1024
MAX_TOTAL=64*1024*1024
MAX_FILE=16*1024*1024
MAX_MEMBERS=5000

def stop(): raise RuntimeError('BRIDGE_RELEASE_REVIEW_STOP')
def absent(p): return not os.path.lexists(p)
def rootdir(p):
    s=os.lstat(p)
    return stat.S_ISDIR(s.st_mode) and not stat.S_ISLNK(s.st_mode) and s.st_uid==0 and s.st_mode&0o022==0 and pathlib.Path(os.path.realpath(p))==p

def copy_verified(src,dst,expected):
    if not re.fullmatch(r'[0-9a-f]{64}',expected): stop()
    fd=os.open(src,os.O_RDONLY|os.O_NOFOLLOW)
    with os.fdopen(fd,'rb') as f, open(dst,'xb') as out:
        s=os.fstat(f.fileno())
        if not stat.S_ISREG(s.st_mode) or not 1<=s.st_size<=MAX_ARCHIVE: stop()
        os.fchmod(out.fileno(),0o600);total=0;digest=hashlib.sha256()
        while True:
            chunk=f.read(65536)
            if not chunk: break
            total+=len(chunk)
            if total>MAX_ARCHIVE: stop()
            digest.update(chunk);out.write(chunk)
        out.flush();os.fsync(out.fileno())
    if not hmac.compare_digest(digest.hexdigest(),expected): stop()

def safe_unpack(archive,dest):
    dest.mkdir(mode=0o755)
    seen=set();total=0;files=set()
    with tarfile.open(archive,mode='r:gz') as t:
        for i,m in enumerate(t):
            name=m.name.rstrip('/')
            parts=name.split('/')
            if i>=MAX_MEMBERS or not name or name.startswith('/') or '\\' in name or any(x in ('','.','..') for x in parts) or any(not re.fullmatch(r'[A-Za-z0-9._@+-]+',x) for x in parts): stop()
            if name in seen: stop()
            seen.add(name)
            node=name=='node_modules' or name.startswith('node_modules/')
            p=dest.joinpath(*parts)
            if m.isdir():
                if not(node or name in ('src','deploy')): stop()
                p.mkdir(parents=True,exist_ok=True,mode=0o755);continue
            if not m.isreg() or m.issparse() or not (node and name!='node_modules' or name in EXACT) or not 0<=m.size<=MAX_FILE: stop()
            total+=m.size
            if total>MAX_TOTAL: stop()
            p.parent.mkdir(parents=True,exist_ok=True,mode=0o755)
            raw=t.extractfile(m)
            if raw is None: stop()
            with raw,open(p,'xb') as out:
                os.fchmod(out.fileno(),0o644);shutil.copyfileobj(raw,out,length=65536)
                if out.tell()!=m.size: stop()
            files.add(name)
    for p,dnames,_ in os.walk(dest):
        os.chmod(p,0o755)
    if not EXACT.issubset(files): stop()
    package=json.loads((dest/'package.json').read_text())
    lock=json.loads((dest/'package-lock.json').read_text())
    if package.get('dependencies')!={'pg':'8.23.1'} or lock.get('packages',{}).get('node_modules/pg',{}).get('version')!='8.23.1': stop()
    # Lockfile-root package versions must match reviewed installed tree; no network install on host.
    for name,p in lock['packages'].items():
        if not name: continue
        if not name.startswith('node_modules/') or '..' in name.split('/'): stop()
        f=dest/name/'package.json'
        if not f.exists() and p.get('optional'): continue
        if not f.is_file() or json.loads(f.read_text()).get('version')!=p.get('version'): stop()
    allowed={name for name in lock['packages'] if name.startswith('node_modules/')}
    for name in files:
        if name.startswith('node_modules/') and name!='node_modules/.package-lock.json' and not any(name.startswith(p+'/') for p in allowed): stop()
    unit=(dest/'deploy/evoai-telegram-bridge@.service.review').read_text()
    required={
      'User':['evoai-tg-%i'],'Group':['evoai-tg-%i'],
      'WorkingDirectory':['/opt/ravdic/evoai-telegram-bridge/current'],
      'ExecStart':['/usr/bin/node /opt/ravdic/evoai-telegram-bridge/current/src/telegram-bot-service.mjs %i'],
      'ConditionPathExists':['/etc/ravdic/evoai-telegram-bridge-credentials/%i/approved'],
      'RuntimeDirectory':['evoai-telegram-bridge-%i'],'RuntimeDirectoryMode':['0750'],
      'Environment':['EVOAI_TELEGRAM_BOT=%i','EVOAI_TELEGRAM_BOT_BRIDGE_ENABLED=false','EVOAI_TELEGRAM_BOT_BRIDGE_APPROVED=false'],
      'LoadCredential':['telegram-db-url:/etc/ravdic/evoai-telegram-bridge-credentials/%i/db-url','telegram-db-ca.pem:/etc/ravdic/evoai-telegram-bridge-credentials/%i/db-ca.pem','telegram-proof-key:/etc/ravdic/evoai-telegram-bridge-credentials/%i/proof-key'],
    }
    fields={}
    for line in unit.splitlines():
        if not line.strip() or line.lstrip().startswith(('#',';','[')): continue
        if line.startswith((' ','\t')) or line.endswith('\\') or '=' not in line: stop()
        k,v=line.split('=',1);fields.setdefault(k,[]).append(v)
        if k.startswith('Exec') and k!='ExecStart' or k in ('EnvironmentFile','SupplementaryGroups','PAMName','RootDirectory','RootImage','BindPaths','BindReadOnlyPaths','LoadCredentialEncrypted','SetCredential','SetCredentialEncrypted','ImportCredential'): stop()
    if any(fields.get(k)!=v for k,v in required.items()): stop()
    if fields.get('NoNewPrivileges')!=['yes'] or fields.get('CapabilityBoundingSet')!=[''] or fields.get('ProtectSystem')!=['strict']: stop()

def checked(args): subprocess.run(args,check=True,stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=30)
def exists_user(name):
    try: pwd.getpwnam(name);return True
    except KeyError:return False
def exists_group(name):
    try: grp.getgrnam(name);return True
    except KeyError:return False
def identity(path):
    s=os.lstat(path);return s.st_dev,s.st_ino
def ours(path,ii):
    try:return identity(path)==ii and not pathlib.Path(path).is_symlink()
    except OSError:return False

def install(extracted):
    if os.geteuid()!=0 or not rootdir(ROOT.parent) or not rootdir(UNIT.parent) or not rootdir(CREDS.parent) or not all(absent(p) for p in (ROOT,UNIT,CREDS)): stop()
    if any(exists_user(n) or exists_group(n) for n in NAMES): stop()
    for b in ('evo','vexa'):
        if not absent(pathlib.Path('/run/evoai-telegram-bridge-'+b)): stop()
        if not absent(pathlib.Path('/etc/systemd/system/multi-user.target.wants/evoai-telegram-bridge@'+b+'.service')): stop()
    made_users=[];made_groups=[];root_id=None;unit_id=None
    try:
        # Distinct primary group only; do not mutate the existing poller or its group list.
        for n in NAMES:
            checked(['/usr/sbin/groupadd','--system',n]);made_groups.append(n)
            checked(['/usr/sbin/useradd','--system','--gid',n,'--no-create-home','--home-dir','/nonexistent','--shell','/usr/sbin/nologin',n]);made_users.append(n)
            u=pwd.getpwnam(n);g=grp.getgrnam(n)
            if u.pw_gid!=g.gr_gid or u.pw_uid==0 or set(os.getgrouplist(n,u.pw_gid))!={u.pw_gid}: stop()
        ROOT.mkdir(mode=0o755);os.chmod(ROOT,0o755);root_id=identity(ROOT)
        os.chmod(extracted,0o755);os.rename(extracted,ROOT/'current')
        with open(UNIT,'xb') as dst,open(ROOT/'current/deploy/evoai-telegram-bridge@.service.review','rb') as src:
            unit_id=identity(UNIT);os.fchmod(dst.fileno(),0o644);shutil.copyfileobj(src,dst);dst.flush();os.fsync(dst.fileno())
        checked(['/usr/bin/systemd-analyze','verify',str(UNIT)])
        checked(['/usr/bin/systemctl','daemon-reload'])
        for b in ('evo','vexa'):
            target='evoai-telegram-bridge@'+b+'.service'
            for action,allowed in [('is-enabled',{'disabled','static'}),('is-active',{'inactive','unknown'})]:
                p=subprocess.run(['/usr/bin/systemctl',action,target],stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,text=True,timeout=10)
                if p.stdout.strip() not in allowed: stop()
        if not absent(CREDS): stop()
    except Exception:
        # Only undo exact objects created by this invocation, never an existing unit/account.
        failed=False
        if unit_id is not None:
            try:
                if not ours(UNIT,unit_id): raise RuntimeError()
                UNIT.unlink();checked(['/usr/bin/systemctl','daemon-reload'])
            except Exception: failed=True
        if root_id is not None:
            try:
                if not ours(ROOT,root_id): raise RuntimeError()
                shutil.rmtree(ROOT)
            except Exception: failed=True
        for n in reversed(made_users):
            try: checked(['/usr/sbin/userdel',n])
            except Exception: failed=True
        for n in reversed(made_groups):
            try: checked(['/usr/sbin/groupdel',n])
            except Exception: failed=True
        if failed: raise RuntimeError('BRIDGE_INSTALL_RECONCILIATION_REQUIRED')
        raise
    print('BRIDGE_DISABLED_INSTALL_READY_NO_LISTENERS_NO_CREDENTIALS')

def main():
    if len(sys.argv)!=4 or sys.argv[1] not in ('--verify-only','--apply-reviewed-disabled'): stop()
    mode,source,digest=sys.argv[1:]
    if mode=='--apply-reviewed-disabled' and (os.geteuid()!=0 or not rootdir(ROOT.parent)): stop()
    base=ROOT.parent if mode=='--apply-reviewed-disabled' else None
    with tempfile.TemporaryDirectory(prefix='.evoai-telegram-bridge-review-',dir=base) as temp:
        t=pathlib.Path(temp);archive=t/'release.tar.gz';extracted=t/'release'
        copy_verified(source,archive,digest);safe_unpack(archive,extracted)
        if mode=='--verify-only': print('BRIDGE_RELEASE_ARCHIVE_VALIDATED_NO_HOST_CHANGES')
        else: install(extracted)
if __name__=='__main__':
    try: main()
    except Exception as e:
        print('BRIDGE_INSTALL_RECONCILIATION_REQUIRED' if str(e)=='BRIDGE_INSTALL_RECONCILIATION_REQUIRED' else 'BRIDGE_RELEASE_REVIEW_STOP',file=sys.stderr)
        sys.exit(1)
