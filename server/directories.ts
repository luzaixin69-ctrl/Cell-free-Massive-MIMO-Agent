import {execFile} from 'node:child_process';import {homedir} from 'node:os';import {readdirSync,existsSync} from 'node:fs';import {join,dirname,parse,resolve as resolvePath} from 'node:path';import {checkRoot,sensitive} from './files.ts';
type Folder={name:string;path:string};
export type NativePickOptions={initialPath?:string;title?:string};
export type NativePickResult={cancelled:true}|{cancelled:false;path:string};
export type NativePickRunner=(options:NativePickOptions)=>Promise<NativePickResult>;
export class NativePickerBusyError extends Error {
 status=409;
 constructor(message='系统文件夹选择窗口已打开，请先在当前弹窗完成选择或取消。'){super(message);this.name='NativePickerBusyError';}
}
export function buildPythonNativePickerScript(){
 return [
  'import json, os, sys, tkinter',
  'from tkinter import filedialog',
  'if hasattr(sys.stdout, "reconfigure"):',
  '    sys.stdout.reconfigure(encoding="utf-8")',
  'title = os.environ.get("LOCAL_IDE_PICK_TITLE") or "选择本地科研项目文件夹"',
  'initial = os.environ.get("LOCAL_IDE_PICK_INITIAL") or ""',
  'if initial and not os.path.isdir(initial):',
  '    initial = ""',
  'root = tkinter.Tk()',
  'try:',
  '    root.withdraw()',
  '    root.attributes("-topmost", True)',
  '    root.update()',
  '    root.lift()',
  '    try:',
  '        root.focus_force()',
  '    except Exception:',
  '        pass',
  '    kwargs = {"parent": root, "title": title, "mustexist": True}',
  '    if initial:',
  '        kwargs["initialdir"] = initial',
  '    selected = filedialog.askdirectory(**kwargs)',
  '    if selected:',
  '        print(json.dumps({"cancelled": False, "path": os.path.normpath(selected)}, ensure_ascii=False))',
  '    else:',
  '        print(json.dumps({"cancelled": True}, ensure_ascii=False))',
  'finally:',
  '    root.destroy()',
 ].join('\n');
}
export function buildPowerShellFallbackPickerScript(){
 return [
  '[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)',
  '$ErrorActionPreference = "Stop"',
  '[void][System.Reflection.Assembly]::LoadWithPartialName("System.Windows.Forms")',
  '$title = if ($env:LOCAL_IDE_PICK_TITLE) { $env:LOCAL_IDE_PICK_TITLE } else { "选择本地科研项目文件夹" }',
  '$initial = if ($env:LOCAL_IDE_PICK_INITIAL -and (Test-Path -LiteralPath $env:LOCAL_IDE_PICK_INITIAL -PathType Container)) { $env:LOCAL_IDE_PICK_INITIAL } else { "" }',
  '$owner = New-Object System.Windows.Forms.Form',
  '$owner.TopMost = $true',
  '$owner.ShowInTaskbar = $false',
  '$owner.StartPosition = [System.Windows.Forms.FormStartPosition]::Manual',
  '$owner.Location = New-Object System.Drawing.Point(-32000, -32000)',
  '$owner.Size = New-Object System.Drawing.Size(1, 1)',
  '$owner.Opacity = 0',
  '$dialog = New-Object System.Windows.Forms.FolderBrowserDialog',
  '$dialog.Description = $title',
  '$dialog.ShowNewFolderButton = $true',
  'if ($initial) { $dialog.SelectedPath = $initial }',
  'try {',
  '  $owner.Show()',
  '  $owner.Activate()',
  '  $res = $dialog.ShowDialog($owner)',
  '  if ($res -eq [System.Windows.Forms.DialogResult]::OK -and $dialog.SelectedPath) {',
  '    @{ cancelled = $false; path = $dialog.SelectedPath } | ConvertTo-Json -Compress',
  '  } else {',
  '    @{ cancelled = $true } | ConvertTo-Json -Compress',
  '  }',
  '} finally {',
  '  $dialog.Dispose()',
  '  $owner.Close()',
  '  $owner.Dispose()',
  '}',
 ].join('\n');
}
function runPickerProcess(file:string,args:string[],env:Record<string,string>){
 return new Promise<NativePickResult>((resolve,reject)=>{
  execFile(file,args,{windowsHide:true,encoding:'utf8',timeout:10*60*1000,maxBuffer:2*1024*1024,env:{...process.env,...env}},(error,stdout,stderr)=>{
   if(error)return reject(Error((stderr||error.message||'原生目录选择进程启动失败').trim()));
   const line=stdout.trim().split(/\r?\n/).filter(Boolean).at(-1)||'';
   try{
    const parsed=JSON.parse(line);
    if(parsed&&parsed.cancelled===false&&typeof parsed.path==='string'&&parsed.path.trim()){
     resolve({cancelled:false,path:resolvePath(parsed.path.trim())});
     return;
    }
    if(parsed&&parsed.cancelled===true){
     resolve({cancelled:true});
     return;
    }
   }catch{}
   reject(Error('原生目录选择器返回格式无效。'));
  });
 });
}
async function defaultWindowsNativePick(options:NativePickOptions):Promise<NativePickResult>{
 if(process.platform!=='win32')throw Error('当前平台不支持 Windows 原生文件夹选择弹窗，请使用内置目录浏览。');
 const env:Record<string,string>={
  LOCAL_IDE_PICK_TITLE:options.title||'选择本地科研项目文件夹',
  LOCAL_IDE_PICK_INITIAL:options.initialPath||'',
  PYTHONIOENCODING:'utf-8',
 };
 const pyCandidates=[
  ...(process.env.RESEARCH_PYTHON?[{bin:process.env.RESEARCH_PYTHON,prefix:[]}]:[]),
  {bin:'python',prefix:[]},
  {bin:'py',prefix:['-3']},
 ];
 const pyScript=buildPythonNativePickerScript();
 for(const candidate of pyCandidates){
  try{
   return await runPickerProcess(candidate.bin,[...candidate.prefix,'-c',pyScript],env);
  }catch{
   // Try next Python candidate or fall back to PowerShell FolderBrowserDialog.
  }
 }
 return await runPickerProcess('powershell.exe',['-NoLogo','-NoProfile','-STA','-Command',buildPowerShellFallbackPickerScript()],env);
}
export function createNativeDirectoryPicker(runner:NativePickRunner=defaultWindowsNativePick){
 let inFlight=false;
 return async function pickNative(options:NativePickOptions={}):Promise<NativePickResult>{
  if(inFlight)throw new NativePickerBusyError();
  inFlight=true;
  try{
   const result=await runner(options);
   if(result.cancelled)return {cancelled:true};
   return {cancelled:false,path:result.path};
  }finally{
   inFlight=false;
  }
 };
}
export const pickNativeDirectory=createNativeDirectoryPicker();
function metadataScript(script:string,env:Record<string,string>={}){return new Promise<any>((resolve,reject)=>execFile('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-Command',`[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); $ErrorActionPreference='Stop'; ${script}`],{windowsHide:true,encoding:'utf8',timeout:12000,maxBuffer:8*1024*1024,env:{...process.env,...env}},(error,stdout)=>{if(error)return reject(Error('无法枚举此目录：可能无权限、磁盘不可用或读取超时。'));try{resolve(JSON.parse(stdout.trim()||'null'));}catch{reject(Error('目录元数据读取失败，请重新选择。'));}}));}
function privateDirectory(name:string){return sensitive(name)||name.startsWith('$')||/^(?:AppData|Application Data|Local Settings|System Volume Information|Cookies|NetHood|PrintHood)$/i.test(name);}
export async function directoryPlaces():Promise<{drives:Folder[];shortcuts:Folder[]}>{
 if(process.platform==='win32'){const info=await metadataScript(`$drives=@(Get-PSDrive -PSProvider FileSystem | Where-Object {$_.Name -match '^[A-Za-z]$'} | ForEach-Object {@{name=($_.Name+':');path=$_.Root}}); $shortcuts=@(@{name='用户主目录';path=[Environment]::GetFolderPath('UserProfile')},@{name='桌面';path=[Environment]::GetFolderPath('Desktop')},@{name='文档';path=[Environment]::GetFolderPath('MyDocuments')}); @{drives=$drives;shortcuts=$shortcuts}|ConvertTo-Json -Depth 5 -Compress`);return {drives:info.drives||[],shortcuts:(info.shortcuts||[]).filter((p:Folder)=>p.path&&existsSync(p.path))};}
 return {drives:[{name:'文件系统',path:'/'}],shortcuts:[{name:'用户主目录',path:homedir()},...['Desktop','Documents'].map(name=>({name,path:join(homedir(),name)})).filter(p=>existsSync(p.path))]};
}
export async function browseDirectory(input:string,query='',offset=0,limit=100){
 let root:string;try{root=checkRoot(input);if(root.slice(parse(root).root.length).split(/[\\/]/).some(privateDirectory))throw Error('默认不浏览隐藏或敏感目录，请选择研究项目文件夹。');}catch(e){const code=(e as NodeJS.ErrnoException).code;if(code)throw Error(`目录不可访问（${code}），请选择其他文件夹。`);throw e;}
 let folders:Folder[];
 if(process.platform==='win32'){const result=await metadataScript(`$current=Get-Item -LiteralPath $env:LOCAL_IDE_BROWSE_DIR -Force; if($current.Parent -and ($current.Attributes -band [IO.FileAttributes]::Hidden)){throw 'Hidden directory'}; @(Get-ChildItem -LiteralPath $env:LOCAL_IDE_BROWSE_DIR -Directory | Where-Object { -not ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) } | Select-Object -First 5001 | Select-Object @{n='name';e={$_.Name}},@{n='path';e={$_.FullName}}) | ConvertTo-Json -Depth 3 -Compress`,{LOCAL_IDE_BROWSE_DIR:root});folders=Array.isArray(result)?result:result?[result]:[];}
 else folders=readdirSync(root,{withFileTypes:true}).filter(d=>d.isDirectory()&&!d.isSymbolicLink()).map(d=>({name:d.name,path:join(root,d.name)}));
 // Enumerate one level of directory metadata only. Never read file contents or recurse.
 const ceiling=5000;const truncated=folders.length>ceiling;folders=folders.slice(0,ceiling).filter(d=>!privateDirectory(d.name)).sort((a,b)=>a.name.localeCompare(b.name,'zh-CN',{numeric:true}));
 const filtered=folders.filter(d=>d.name.toLocaleLowerCase().includes(query.toLocaleLowerCase()));const start=Math.max(0,Math.floor(Number(offset)||0)),size=Math.min(200,Math.max(1,Math.floor(Number(limit)||100)));const drive=parse(root).root;const crumbs:Folder[]=[{name:drive,path:drive}];let current=drive;for(const part of root.slice(drive.length).split(/[\\/]/).filter(Boolean)){current=join(current,part);crumbs.push({name:part,path:current});}
 return {path:root,parent:dirname(root),breadcrumbs:crumbs,directories:filtered.slice(start,start+size),total:filtered.length,offset:start,limit:size,hasMore:start+size<filtered.length,truncated,query};
}
