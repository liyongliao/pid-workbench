import json,os,runpy,shutil,subprocess,sys,tempfile,unittest
from pathlib import Path
from unittest.mock import patch
import support
from site_assets import asset
from cad_runtime import converter_status

class DeploymentTests(unittest.TestCase):
    def test_library_verifier_resolves_archived_dwg_from_vault_or_published_revision(self):
        import hashlib
        from vault import initialize_empty
        script=Path(__file__).resolve().parents[2]/'scripts/verify_library.py'
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)/'现场资料盘'
            store=initialize_empty(root)
            base=store.view(store.head())
            raw=b'AC1032-test';digest=hashlib.sha256(raw).hexdigest()
            archived=root/'originals'/digest[:2]/(digest+'.dwg')
            archived.parent.mkdir(parents=True,exist_ok=True);archived.write_bytes(raw)
            (root/'data/access-control.json').write_text('{}')
            (base/'data/manifest.json').write_text(json.dumps([
                dict(id='sheet',archived=True,sha256=digest,source='历史工程/源图.dwg',dxf='data/source.dxf')]))
            (base/'data/catalog.json').write_text(json.dumps([dict(id='sheet',references=[])]))
            (base/'data/source.dxf').write_text('source')
            out=base/'output/sheet';out.mkdir()
            for name in ('drawing.json','original.svg','chinese.svg','中文图纸.dxf','中文图纸.dwg'):
                (out/name).write_text('drawing')
            for path in (base,root):
                result=json.loads(subprocess.check_output([sys.executable,str(script),str(path)]))
                self.assertEqual(result,dict(drawings=1,verifiedOriginals=1,resolvedReferences=0,accessConfigured=True))

    def test_installer_retry_and_unicode_mount(self):
        script=Path(__file__).resolve().parents[2]/"scripts/install_linux.py"
        with tempfile.TemporaryDirectory() as tmp:
            instance=Path(tmp)/"现场 资料"
            with patch.object(sys,"argv",[str(script),"--directory",str(instance)]):
                def fail_build(args,**kwargs):
                    if "build" in args:
                        raise subprocess.CalledProcessError(1,args)
                with patch("subprocess.run",side_effect=fail_build),self.assertRaises(SystemExit):
                    runpy.run_path(str(script),run_name="__main__")
                self.assertFalse(instance.exists())
                with patch("subprocess.run"):
                    runpy.run_path(str(script),run_name="__main__")
            self.assertIn("现场 资料",(instance/".env").read_text(encoding="utf-8"))

    def test_linux_installer_plan_matches_selected_release_mode(self):
        repo=Path(__file__).resolve().parents[2]
        with tempfile.TemporaryDirectory() as tmp:
            instance=Path(tmp)/"new instance"
            for selected,manifest,action in [
                ([], "compose.yaml", "build"),
                (["--image","example/workbench:stable"], "compose.image.yaml", "pull"),
            ]:
                command=[sys.executable,str(repo/"scripts/install_linux.py"),"--directory",str(instance),"--dry-run",*selected]
                plan=json.loads(subprocess.check_output(command))
                config,prepare,ownership,start=plan["commands"]
                self.assertIn(str(repo/manifest),config)
                self.assertEqual(prepare[-2:],[action,"workbench"])
                self.assertEqual(ownership[ownership.index("--cap-add")+1],"CHOWN")
                self.assertIn("--no-build",start)
                self.assertEqual(plan["environment"].get("PID_IMAGE"),selected[-1] if selected else None)
                self.assertFalse(instance.exists())

    def test_local_image_resume_port_change_preserves_data_and_prepared_steps(self):
        script=Path(__file__).resolve().parents[2]/'scripts/install_linux.py'
        entry=runpy.run_path(str(script))
        with tempfile.TemporaryDirectory() as tmp:
            instance=Path(tmp).resolve()/'现场资料'
            def call(args, runner):
                with patch.object(sys,'argv',[str(script),'--directory',str(instance),*args]),patch('subprocess.run',side_effect=runner):
                    entry['main']()
            calls=[]
            def occupied(args,**kwargs):
                calls.append(args)
                if 'up' in args:raise subprocess.CalledProcessError(1,args)
            with self.assertRaisesRegex(SystemExit,'--resume'):
                call(['--local-image','workbench:offline','--port','8767','--origin','http://host:8767'],occupied)
            self.assertEqual(sum(c[:3]==['docker','image','inspect'] for c in calls),1)
            self.assertFalse(any('build' in c or 'pull' in c for c in calls))
            pending=instance/'.pid-installing.json'
            self.assertEqual(json.loads(pending.read_bytes())['step'],3)
            file=instance/'vault'/'已有现场资料';file.write_bytes(b'preserved')
            config=instance/'.env';old=config.read_bytes()
            plan=json.loads(subprocess.check_output([sys.executable,str(script),'--directory',str(instance),
                         '--resume','--port','8870','--origin','http://host:8870','--dry-run']))
            self.assertEqual(len(plan['commands']),1);self.assertIn('up',plan['commands'][0])
            self.assertEqual(plan['mode'],'local');self.assertEqual(config.read_bytes(),old)
            original=entry['atomic_write']
            def lose_power(path,*args,**kw):
                if path==config:raise KeyboardInterrupt()
                return original(path,*args,**kw)
            with patch.dict(entry['main'].__globals__,atomic_write=lose_power),self.assertRaises(KeyboardInterrupt):
                call(['--resume','--port','8870','--origin','http://host:8870'],lambda *a,**kw:None)
            self.assertEqual(config.read_bytes(),old)
            calls.clear()
            call(['--resume'],lambda args,**kw:calls.append(args))
            self.assertEqual([c[-4:] for c in calls[1:]], [['--pull','never','-d','--wait']])
            self.assertIn('PID_PUBLISHED_PORT="8870"',config.read_text());self.assertIn('http://host:8870',config.read_text())
            self.assertEqual(file.read_bytes(),b'preserved');self.assertFalse(pending.exists())
            for args in ([],['--resume']):
                with self.assertRaises(ValueError):call(args,self.fail)

    def test_concurrent_resume_drift_and_foreign_vault_are_rejected(self):
        script=Path(__file__).resolve().parents[2]/'scripts/install_linux.py'
        entry=runpy.run_path(str(script))
        with tempfile.TemporaryDirectory() as tmp:
            instance=Path(tmp)/'reserved'
            cmd=[str(script),'--directory',str(instance)]
            def fail_chown(args,**kwargs):
                if 'chown' in args:raise subprocess.CalledProcessError(1,args)
            with patch.object(sys,'argv',cmd),patch('subprocess.run',side_effect=fail_chown),self.assertRaises(SystemExit):
                entry['main']()
            with entry['installation_lock'](instance):
                result=subprocess.run([sys.executable,*cmd,'--resume'],capture_output=True,text=True)
                self.assertNotEqual(result.returncode,0);self.assertIn('正在安装或恢复',result.stderr)
            config=instance/'.env';old=config.read_bytes();config.write_bytes(old+b'PID_EXTRA="edited"\n')
            with patch.object(sys,'argv',cmd+['--resume']),patch('subprocess.run',side_effect=self.fail),self.assertRaisesRegex(ValueError,'不一致'):
                entry['main']()
            self.assertEqual(config.read_bytes(),old+b'PID_EXTRA="edited"\n')
            config.write_bytes(old);foreign=instance/'vault'/'项目原件';foreign.write_bytes(b'keep')
            with patch.object(sys,'argv',cmd+['--resume']),patch('subprocess.run',side_effect=self.fail),self.assertRaisesRegex(ValueError,'已有内容'):
                entry['main']()
            self.assertEqual(foreign.read_bytes(),b'keep')
            foreign.unlink()
            calls=[]
            with patch.object(sys,'argv',cmd+['--resume']),patch('subprocess.run',side_effect=lambda args,**kw:calls.append(args)):
                entry['main']()
            self.assertEqual([args[-4:] for args in calls[1:]], [['workbench','chown','1000:1000','/vault'],['--pull','never','-d','--wait']])

    @unittest.skipUnless(shutil.which("docker"),"Docker Compose is optional")
    def test_compose_source_and_published_configuration(self):
        repo=Path(__file__).resolve().parents[2]
        env=dict(os.environ,PID_IMAGE="example/workbench:stable")
        if subprocess.run(["docker","compose","version"],capture_output=True).returncode:
            self.skipTest("Docker Compose is unavailable")
        for manifest in ("compose.yaml","compose.image.yaml"):
            command=["docker","compose","-p","installation-test","-f",manifest,"config","--format","json"]
            service=json.loads(subprocess.check_output(command,cwd=repo,env=env))["services"]["workbench"]
            if manifest=="compose.yaml":
                self.assertEqual(Path(service["build"]["context"]).resolve(),repo)
                self.assertEqual(service["pull_policy"],"build")
                self.assertEqual(service["image"],"installation-test:source")
            else:
                self.assertNotIn("build",service)
                self.assertEqual(service["image"],env["PID_IMAGE"])
            self.assertEqual({volume["target"] for volume in service["volumes"]},{"/vault","/engine"})

    @unittest.skipUnless(shutil.which("docker"),"Docker BuildKit is optional")
    def test_build_context_selects_runtime_files_without_private_material(self):
        engine=subprocess.run(["docker","info","--format","{{.OSType}}"],capture_output=True,text=True)
        if engine.stdout.strip()!="linux" or subprocess.run(["docker","buildx","version"],capture_output=True).returncode:
            self.skipTest("A running Linux Docker engine and BuildKit are required")
        repo=Path(__file__).resolve().parents[2]
        required={"cad-workbench/model_assets.py","cad-workbench/scripts/prepare_appearance.py",
                  "cad-workbench/static/twin-assets.js","cad-workbench/static/appearance/deck.webp",
                  "docker/oda-headless.sh","scripts/install-rvm.sh"}
        private={"cad-workbench/static/project-legends/original.pdf","cad-workbench/static/project-settings.js",
                 "cad-workbench/static/appearance/site.webp","cad-workbench/data/job.RVM",
                 "cad-workbench/__pycache__/server.pyc","docker/runtime/oda.deb"}
        with tempfile.TemporaryDirectory() as tmp:
            context=Path(tmp)/"source"
            context.mkdir()
            shutil.copyfile(repo/".dockerignore",context/".dockerignore")
            for name in required|private:
                file=context/name
                file.parent.mkdir(parents=True,exist_ok=True)
                file.write_text("test")
            out=Path(tmp)/"out"
            subprocess.run(["docker","buildx","build","-f","-","--output",f"type=local,dest={out}",str(context)],
                           input=b"FROM scratch\nCOPY . /\n",capture_output=True,check=True)
            self.assertEqual({p.relative_to(out).as_posix() for p in out.rglob("*") if p.is_file()},required)

    def test_missing_wrapper_is_distinct_from_missing_engine(self):
        with patch.dict(os.environ,{'PID_DWG_CONVERTER':'/usr/local/bin/pid-oda-headless','PID_DISABLE_DWG_CONVERTER':''}),patch('cad_runtime.platform.system',return_value='Linux'),patch('cad_runtime.Path.is_file',return_value=False),patch('cad_runtime.shutil.which',return_value=None):
            result=converter_status()
            self.assertFalse(result['available'])
            self.assertIn('启动器缺失',result['name'])

    def test_site_bootstrap_and_extra_modules_without_core_override(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);static=root/'code';static.mkdir();site=root/'site/static';site.mkdir(parents=True)
            for name in ('project-settings.js','custom.js','app.js'):(site/name).write_text('// private extension')
            (static/'app.js').write_text('// application')
            self.assertEqual(asset(root,'/project-settings.js',static),(site/'project-settings.js').resolve())
            self.assertEqual(asset(root,'/custom.js',static),(site/'custom.js').resolve())
            self.assertIsNone(asset(root,'/app.js',static))
            self.assertIsNone(asset(root,'/../custom.js',static))
            self.assertIsNone(asset(root,'/data/access-control.json',static))
