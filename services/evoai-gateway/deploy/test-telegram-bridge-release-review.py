#!/usr/bin/env python3
"""Isolated package validation; never invokes actual install mode."""
import hashlib,io,pathlib,shutil,subprocess,sys,tarfile,tempfile
base=pathlib.Path(__file__).resolve().parents[1]
installer=base/'deploy/install-telegram-bridge-disabled-review.py'
files=['package.json','package-lock.json','src/telegram-bot-service.mjs','src/telegram-bot-service-config.mjs','src/telegram_bot_ingress_runtime_candidate.mjs','src/telegram_bot_ingress_socket_candidate.mjs','src/telegram-bot-bootstrap-candidate.mjs','deploy/evoai-telegram-bridge@.service.review']
def digest(p):return hashlib.sha256(p.read_bytes()).hexdigest()
def run(p,ok,sha=None):
    r=subprocess.run([sys.executable,str(installer),'--verify-only',str(p),sha or digest(p)],capture_output=True,text=True,timeout=30)
    assert (r.returncode==0)==ok,(r.returncode,r.stdout.strip(),r.stderr.strip())
    if ok: assert r.stdout.strip()=='BRIDGE_RELEASE_ARCHIVE_VALIDATED_NO_HOST_CHANGES'
    else: assert r.stderr.strip()=='BRIDGE_RELEASE_REVIEW_STOP' and not r.stdout
with tempfile.TemporaryDirectory(prefix='evoai-tg-package-fixture-') as tmp:
    t=pathlib.Path(tmp);stage=t/'stage';stage.mkdir()
    for f in files:
        p=stage/f;p.parent.mkdir(parents=True,exist_ok=True);shutil.copyfile(base/f,p)
    shutil.copytree(base/'node_modules',stage/'node_modules',symlinks=True)
    # Pinned pg has no required executable-bin links; never package symlinks.
    bins=stage/'node_modules/.bin'
    if bins.exists():shutil.rmtree(bins)
    def package(name,extra=None):
        p=t/name
        with tarfile.open(p,'w:gz') as a:
            for n in ('package.json','package-lock.json','src','deploy','node_modules'):a.add(stage/n,arcname=n,recursive=True)
            if extra is not None:
                m,raw=extra;a.addfile(m,io.BytesIO(raw) if raw is not None else None)
        return p
    good=package('good.tar.gz');run(good,True);run(good,False,'0'*64)
    for name in ('../outside','src/unapproved.mjs','/absolute'):
        m=tarfile.TarInfo(name);m.size=1;run(package('bad.tar.gz',(m,b'x')),False)
    m=tarfile.TarInfo('node_modules/pg/forbidden-link');m.type=tarfile.SYMTYPE;m.linkname='/etc/passwd';run(package('link.tar.gz',(m,None)),False)
    unit=stage/'deploy/evoai-telegram-bridge@.service.review'
    unit.write_text(unit.read_text().replace('EVOAI_TELEGRAM_BOT_BRIDGE_ENABLED=false','EVOAI_TELEGRAM_BOT_BRIDGE_ENABLED=true'))
    run(package('enabled.tar.gz'),False)
print('TELEGRAM_BRIDGE_RELEASE_ARCHIVE_REVIEW=PASS;FIXED_FILES;PINNED_PG;NO_SYMLINK;NO_TRAVERSAL;CHECKSUM;DISABLED_UNIT;VERIFY_ONLY')
