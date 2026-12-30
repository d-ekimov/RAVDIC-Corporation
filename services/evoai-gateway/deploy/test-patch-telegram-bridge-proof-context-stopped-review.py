#!/usr/bin/env python3
"""Root-only disposable filesystem fixture; fake service-manager metadata, no real host commands."""
import hashlib,importlib.util,json,os,pathlib,shutil,sys,tempfile
from unittest.mock import patch
base=pathlib.Path(__file__).resolve().parents[1]
spec=importlib.util.spec_from_file_location('runtime_patch',base/'deploy/patch-telegram-bridge-proof-context-stopped-review.py')
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
old=pathlib.Path(sys.argv[1]).read_bytes();new=(base/'src/telegram_bot_ingress_runtime_candidate.mjs').read_bytes()
assert hashlib.sha256(old).hexdigest()==m.OLD and hashlib.sha256(new).hexdigest()==m.NEW

def reject(fn,expected=None):
    try:fn()
    except RuntimeError as e:
        if expected:assert str(e)==expected,(str(e),expected)
        return
    raise AssertionError('expected stopped patch refusal')
def fixture(root,case):
    root.mkdir();install=root/'bridge';install.mkdir();release=install/'current';release.mkdir();unit=root/'unit';creds=root/'creds';creds.mkdir()
    rdir=root/'run-systemd';rdir.mkdir();pdir=root/'etc-systemd';pdir.mkdir()
    for b in ('evo','vexa'):
        d=creds/b;d.mkdir();(d/'db-url').write_bytes(b'fictional-only');(d/'db-url').chmod(0o600)
    poller=root/'poller';poller.write_text('fixture untouched')
    for f in m.SOURCES:
        p=release/f;p.parent.mkdir(parents=True,exist_ok=True);shutil.copyfile(base/f,p);p.chmod(0o644)
    shutil.copyfile(release/'deploy/evoai-telegram-bridge@.service.review',unit);unit.chmod(0o644)
    target=release/'src/telegram_bot_ingress_runtime_candidate.mjs';target.write_bytes(old);target.chmod(0o644)
    source=root/'new.mjs';source.write_bytes(new)
    backup=install/'runtime-backup-074-proof-context';log=[]
    def runtime(bot):return root/('runtime-'+bot)
    def command(args,output=False):
        log.append(tuple(args))
        if args[:2]==['/usr/bin/systemctl','show']:
            name=args[3];b=name.split('@')[1].split('.')[0]
            vals={'ActiveState':'active' if case=='active' and b=='evo' else 'inactive','MainPID':'123' if case=='active' and b=='evo' else '0','UnitFileState':'disabled','FragmentPath':str(unit),'DropInPaths':'','User':'evoai-tg-'+b,'Group':'evoai-tg-'+b,'SupplementaryGroups':'','RuntimeDirectory':'evoai-telegram-bridge-'+b}
            return ''.join(k+'='+vals[k]+'\n' for k in m.KEYS)
        assert args[:2]==['/usr/bin/node','--check'];assert pathlib.Path(args[2]).is_file()
    with patch.multiple(m,ROOT=install,RELEASE=release,UNIT=unit,RUNTIME_SYSTEMD=rdir,PERSISTENT_SYSTEMD=pdir,APPROVAL=root/'approval',CREDS=creds,TARGET=target,BACKUP=backup,runpath=runtime,command=command):
        if case=='active':
            reject(lambda:m.apply(source));assert target.read_bytes()==old and not backup.exists()
        elif case=='drift':
            target.write_bytes(b'fixture drift');reject(lambda:m.apply(source));assert target.read_bytes()==b'fixture drift' and not backup.exists()
        elif case=='other-drift':
            (release/'package.json').write_bytes(b'fixture other drift');reject(lambda:m.apply(source));assert target.read_bytes()==old and not backup.exists()
        elif case=='source-drift':
            source.write_bytes(b'fixture bad new');reject(lambda:m.apply(source));assert target.read_bytes()==old and not backup.exists()
        elif case=='runtime-marker':
            m.APPROVAL.mkdir();reject(lambda:m.apply(source));assert target.read_bytes()==old and not backup.exists()
        elif case=='postflight':
            original=m.check_environment;seen=0
            def fail_once(expected):
                nonlocal seen
                result=original(expected)
                if expected==m.NEW:
                    seen+=1
                    if seen==1:raise RuntimeError('fixture postflight')
                return result
            with patch.object(m,'check_environment',side_effect=fail_once):
                reject(lambda:m.apply(source),'BRIDGE_RUNTIME_PATCH_ROLLED_BACK')
            assert target.read_bytes()==old and (backup/'original-runtime.mjs').read_bytes()==old
            assert json.loads((backup/'state.json').read_text())['phase']=='rolled_back'
        elif case=='sync-after-replace':
            original=m.syncdir;seen=0
            def fail_once(p):
                nonlocal seen
                if p==target.parent and target.exists() and target.read_bytes()==new:
                    seen+=1
                    if seen==1:raise RuntimeError('fixture fsync after replace')
                original(p)
            with patch.object(m,'syncdir',side_effect=fail_once):
                reject(lambda:m.apply(source),'BRIDGE_RUNTIME_PATCH_ROLLED_BACK')
            assert target.read_bytes()==old and (backup/'original-runtime.mjs').read_bytes()==old
            assert json.loads((backup/'state.json').read_text())['phase']=='rolled_back'
        else:
            m.apply(source);assert target.read_bytes()==new
            assert (backup/'original-runtime.mjs').read_bytes()==old
            assert (backup/'original-runtime.mjs').stat().st_mode&0o777==0o600
            assert backup.stat().st_mode&0o777==0o700
            assert json.loads((backup/'state.json').read_text())['phase']=='applied'
            if case=='tamper-new':
                target.write_bytes(b'fixture changed after patch')
                reject(m.rollback,'BRIDGE_RUNTIME_PATCH_RECONCILIATION_REQUIRED');assert target.read_bytes()==b'fixture changed after patch'
            elif case=='tamper-backup':
                (backup/'original-runtime.mjs').write_bytes(b'fixture damaged backup')
                reject(m.rollback);assert target.read_bytes()==new
            else:
                m.rollback();assert target.read_bytes()==old
                assert (backup/'original-runtime.mjs').read_bytes()==old
                assert json.loads((backup/'state.json').read_text())['phase']=='rolled_back'
                reject(lambda:m.apply(source));assert target.read_bytes()==old
        assert poller.read_text()=='fixture untouched'
        assert all((creds/b/'db-url').read_bytes()==b'fictional-only' for b in ('evo','vexa'))
        assert not any(args[:2] in [('/usr/bin/systemctl','start'),('/usr/bin/systemctl','stop'),('/usr/bin/systemctl','enable'),('/usr/bin/systemctl','daemon-reload')] for args in log)
with tempfile.TemporaryDirectory(prefix='evoai-bridge-runtime-patch-fixture-') as tmp:
    for case in ('active','drift','other-drift','source-drift','runtime-marker','ok','postflight','sync-after-replace','tamper-new','tamper-backup'):
        fixture(pathlib.Path(tmp)/case,case)
print('TELEGRAM_BRIDGE_STOPPED_PATCH_REVIEW=PASS;EXACT_OLD_NEW;ACTIVE_REFUSED;DRIFT_REFUSED;RUNTIME_MARKER_REFUSED;ATOMIC_BACKUP;EXACT_ROLLBACK;POSTFLIGHT_COMPENSATION;AMBIGUOUS_REPLACE_COMPENSATION;TAMPER_REFUSED;NO_CREDENTIAL_ROLE_POLLER_OR_START_STOP')
