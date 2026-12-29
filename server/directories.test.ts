import {test} from 'node:test';import assert from 'node:assert/strict';import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,symlinkSync,rmSync} from 'node:fs';import {resolve,join,parse} from 'node:path';import {execFileSync} from 'node:child_process';import {browseDirectory,directoryPlaces,buildPythonNativePickerScript,buildPowerShellFallbackPickerScript,createNativeDirectoryPicker,NativePickerBusyError} from './directories.ts';import {FileWorkspace} from './files.ts';
test('real machine drive roots and known folders are available without scanning file contents',async()=>{const places=await directoryPlaces();assert.ok(places.drives.length);assert.ok(places.shortcuts.length);const current=parse(resolve(import.meta.dirname)).root;assert.ok(places.drives.some(p=>p.path.toLocaleLowerCase()===current.toLocaleLowerCase()));const listing=await browseDirectory(current,'',0,2);assert.equal(listing.path.toLocaleLowerCase(),current.toLocaleLowerCase());assert.ok(listing.directories.length<=2);assert.equal(listing.breadcrumbs[0].path.toLocaleLowerCase(),current.toLocaleLowerCase());});
test('Chinese/spaced folders, pagination, filters, breadcrumbs and explicit project selection use real directories',async()=>{const parent=resolve(import.meta.dirname,'../data/directory-tests');mkdirSync(parent,{recursive:true});const root=mkdtempSync(join(parent,'browse-'));try{const chosen=join(root,'通信 研究项目');mkdirSync(chosen);mkdirSync(join(chosen,'实验 结果'));writeFileSync(join(chosen,'模型.ts'),'export const model = 1;');writeFileSync(join(root,'not-a-folder.txt'),'DO_NOT_READ_TO_BROWSE');for(let i=0;i<115;i++)mkdirSync(join(root,'folder-'+String(i).padStart(3,'0')));const view=await browseDirectory(root,'',0,20);assert.ok(view.hasMore);assert.equal(view.directories.length,20);assert.ok(!view.directories.some(d=>d.name==='not-a-folder.txt'));const next=await browseDirectory(root,'',20,20);assert.ok(next.directories.every(d=>!view.directories.some(p=>p.path===d.path)));const filtered=await browseDirectory(root,'通信');assert.equal(filtered.total,1);assert.equal(filtered.directories[0].path,chosen);const child=await browseDirectory(chosen);assert.equal(child.parent,root);assert.equal(child.breadcrumbs.at(-1)?.name,'通信 研究项目');assert.ok(child.directories.some(d=>d.name==='实验 结果'));const files=new FileWorkspace(join(root,'state'));assert.equal(files.projects.length,0);const p=files.add(child.path);assert.ok(files.tree(p.id).some(d=>d.name==='模型.ts'));assert.equal(files.read(p.id,'模型.ts').content,'export const model = 1;');assert.equal(readFileSync(join(root,'not-a-folder.txt'),'utf8'),'DO_NOT_READ_TO_BROWSE');}finally{rmSync(root,{recursive:true,force:true});}});
test('hidden/sensitive folders, junctions and inaccessible paths are rejected or excluded',async()=>{const parent=resolve(import.meta.dirname,'../data/directory-tests');mkdirSync(parent,{recursive:true});const root=mkdtempSync(join(parent,'protected-'));try{mkdirSync(join(root,'.private'));mkdirSync(join(root,'AppData'));const hidden=join(root,'hidden-by-attribute');mkdirSync(hidden);if(process.platform==='win32')execFileSync('attrib.exe',['+H',hidden],{windowsHide:true});const outside=join(root,'outside');mkdirSync(outside);mkdirSync(join(outside,'nested'));symlinkSync(outside,join(root,'linked'),'junction');const view=await browseDirectory(root);assert.ok(!view.directories.some(d=>['.private','AppData','linked'].includes(d.name)));if(process.platform==='win32'){assert.ok(!view.directories.some(d=>d.name==='hidden-by-attribute'));await assert.rejects(()=>browseDirectory(hidden));}await assert.rejects(()=>browseDirectory(join(root,'.private')));await assert.rejects(()=>browseDirectory(join(root,'AppData')));await assert.rejects(()=>browseDirectory(join(root,'linked')));await assert.rejects(()=>browseDirectory(join(root,'linked','nested')));await assert.rejects(()=>browseDirectory(join(root,'missing')),/目录不可访问/);await assert.rejects(()=>browseDirectory('Z:\\__unavailable_fixture_path__'),/目录不可访问/);}finally{rmSync(root,{recursive:true,force:true});}});

test('native directory picker handles cancel, selection, re-entry guard, and releases lock after failure',async()=>{
 let release!:()=>void;
 const gate=new Promise<void>(res=>{release=res;});
 let calls=0;
 const picker=createNativeDirectoryPicker(async(opts)=>{
  calls++;
  if(opts.title==='block'){await gate;return {cancelled:false,path:'C:\\Demo'};}
  if(opts.title==='fail')throw Error('simulated picker failure');
  return {cancelled:true};
 });
 assert.deepEqual(await picker({title:'cancel'}),{cancelled:true});
 const pending=picker({title:'block'});
 await assert.rejects(()=>picker({title:'cancel'}),(err:unknown)=>err instanceof NativePickerBusyError&&err.status===409);
 release();
 assert.deepEqual(await pending,{cancelled:false,path:'C:\\Demo'});
 await assert.rejects(()=>picker({title:'fail'}),/simulated picker failure/);
 assert.deepEqual(await picker({title:'cancel'}),{cancelled:true});
 assert.equal(calls,4);
});

test('native folder picker PowerShell fallback and Python scripts pass syntax validation without opening GUI',()=>{
 const psScript=buildPowerShellFallbackPickerScript();
 assert.ok(psScript.includes('FolderBrowserDialog'));
 assert.ok(psScript.includes('TopMost = $true'));
 if(process.platform==='win32'){
  const psCheck=execFileSync('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-Command','$errors=$null;[void][System.Management.Automation.Language.Parser]::ParseInput($env:SCRIPT_UNDER_TEST,[ref]$null,[ref]$errors);if($errors.Count -gt 0){$errors|%{$_.Message};exit 1};Write-Output "OK"'],{encoding:'utf8',windowsHide:true,env:{...process.env,SCRIPT_UNDER_TEST:psScript}}).trim();
  assert.equal(psCheck,'OK');
  const pyScript=buildPythonNativePickerScript();
  assert.ok(pyScript.includes('askdirectory'));
  assert.ok(pyScript.includes('-topmost'));
  const pyCheck=execFileSync('python',['-c','import os; compile(os.environ["SCRIPT_UNDER_TEST"], "<native-picker>", "exec"); print("OK")'],{encoding:'utf8',windowsHide:true,env:{...process.env,SCRIPT_UNDER_TEST:pyScript}}).trim();
  assert.equal(pyCheck,'OK');
 }
});
