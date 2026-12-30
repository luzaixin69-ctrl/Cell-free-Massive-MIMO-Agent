import {test} from 'node:test';import assert from 'node:assert/strict';import {mkdirSync,mkdtempSync,writeFileSync,readFileSync,rmSync,symlinkSync,existsSync} from 'node:fs';import {join,resolve} from 'node:path';import type {AddressInfo} from 'node:net';import express from 'express';import {FileWorkspace} from './files.ts';import {EventHub} from './events.ts';import {CodexCodingAgent,type AgentTransport} from './agent.ts';import {createIde} from './ide.ts';import {createNativeDirectoryPicker,type NativePickResult} from './directories.ts';
function fixture(){const parent=resolve(import.meta.dirname,'../data/ide-tests');mkdirSync(parent,{recursive:true});const dir=mkdtempSync(join(parent,'unit-')),root=join(dir,'project');mkdirSync(root);writeFileSync(join(root,'code.ts'),'export const value = 1;\n');return {dir,root,files:new FileWorkspace(join(dir,'state')),close:()=>rmSync(dir,{recursive:true,force:true})};}
test('real project boundaries, hidden credentials, confirmed edits, snapshots and version races',()=>{const f=fixture();try{const p=f.files.add(f.root);writeFileSync(join(f.root,'.env'),'DISPOSABLE_TEST_ONLY');writeFileSync(join(f.root,'auth.json'),'DISPOSABLE_TEST_ONLY');assert.ok(!f.files.tree(p.id).some(x=>x.name==='.env'||x.name==='auth.json'));for(const path of ['../outside.ts','.env','auth.json'])assert.throws(()=>f.files.read(p.id,path));const before=f.files.read(p.id,'code.ts'),preview=f.files.propose(p.id,'code.ts','export const value = 2;\n',before.version);assert.throws(()=>f.files.apply(preview.id,false));assert.equal(f.files.read(p.id,'code.ts').content,before.content);f.files.apply(preview.id,true);assert.equal(readFileSync(join(f.root,'code.ts'),'utf8'),'export const value = 2;\n');assert.equal(readFileSync(join(f.files.data,'snapshots',preview.id,'before.txt'),'utf8'),before.content);const now=f.files.read(p.id,'code.ts'),stale=f.files.propose(p.id,'code.ts','stale',now.version);writeFileSync(join(f.root,'code.ts'),'external update');assert.throws(()=>f.files.apply(stale.id,true));assert.equal(f.files.read(p.id,'code.ts').content,'external update');}finally{f.close();}});
test('junctions cannot escape selected project',()=>{const f=fixture();try{const outside=join(f.dir,'outside');mkdirSync(outside);writeFileSync(join(outside,'other.ts'),'outside');symlinkSync(outside,join(f.root,'linked'),'junction');const p=f.files.add(f.root);assert.ok(f.files.tree(p.id).find(e=>e.name==='linked')?.blocked);assert.throws(()=>f.files.read(p.id,'linked/other.ts'));assert.throws(()=>f.files.tree(p.id,'linked'));}finally{f.close();}});
class ProtocolFixture implements AgentTransport {version='protocol-fixture-not-live';calls:{method:string;params:any}[]=[];responses:any[]=[];rejections:any[]=[];handler:(msg:any)=>void=()=>{};async call(method:string,params:any){this.calls.push({method,params});if(method==='account/read')return {account:{type:'chatgpt',planType:'plus'},requiresOpenaiAuth:true};if(method==='thread/start')return {thread:{id:'thread-'+this.calls.length},sandbox:{type:params.sandbox==='read-only'?'readOnly':'workspaceWrite'}};if(method==='turn/start')return {turn:{id:'turn-test'}};return {};}respond(id:any,result:any){this.responses.push({id,result});}reject(id:any,message:any){this.rejections.push({id,message});}subscribe(handler:(m:any)=>void){this.handler=handler;return()=>{};}close(){}}
test('official protocol fixtures: cwd/write sandbox, event mapping, approvals, cancellation and isolated sessions',async()=>{const f=fixture();try{const p=f.files.add(f.root),transport=new ProtocolFixture(),agent=new CodexCodingAgent(f.files,new EventHub(),transport),s=agent.create(p.id,'workspace-write'),second=agent.create(p.id,'read-only');await agent.run(s.id,'Inspect fixture only');assert.equal(transport.calls.find(c=>c.method==='thread/start')!.params.modelProvider,'openai');assert.equal(transport.calls.find(c=>c.method==='thread/start')!.params.cwd,f.root);assert.equal(transport.calls.find(c=>c.method==='thread/start')!.params.sandbox,'workspace-write');assert.deepEqual(transport.calls.find(c=>c.method==='turn/start')!.params.sandboxPolicy.writableRoots,[f.root]);
 transport.handler({method:'item/agentMessage/delta',params:{threadId:s.threadId,itemId:'a1',delta:'fixture stream'}});transport.handler({method:'item/started',params:{threadId:s.threadId,item:{id:'cmd1',type:'commandExecution',command:'Get-Content code.ts',cwd:f.root,commandActions:[{type:'read',path:join(f.root,'code.ts')}],status:'inProgress'}}});transport.handler({method:'item/commandExecution/requestApproval',id:77,params:{threadId:s.threadId,itemId:'cmd1',cwd:f.root,command:'Get-Content code.ts'}});const approval=[...agent.approvals.values()][0];assert.ok(s.events.some(e=>e.type==='agent-delta'&&e.text==='fixture stream'));assert.ok(s.events.some(e=>e.type==='agent-item'));assert.ok(!second.events.some(e=>e.type==='agent-delta'));agent.approve(approval.id,'accept');assert.deepEqual(transport.responses.at(-1),{id:77,result:{decision:'accept'}});
 transport.handler({method:'item/started',params:{threadId:s.threadId,item:{id:'file1',type:'fileChange',changes:[{path:join(f.root,'code.ts'),diff:'-1\n+2'}]}}});transport.handler({method:'item/fileChange/requestApproval',id:'file-id',params:{threadId:s.threadId,itemId:'file1'}});const fileApproval=[...agent.approvals.values()][0];assert.ok(fileApproval.details.changes[0].diff);agent.approve(fileApproval.id,'decline');assert.equal(transport.responses.at(-1).result.decision,'decline');
 transport.handler({method:'item/commandExecution/requestApproval',id:78,params:{threadId:s.threadId,itemId:'cmd2',cwd:join(f.dir,'outside'),command:'Get-ChildItem'}});const outside=[...agent.approvals.values()][0];assert.throws(()=>agent.approve(outside.id,'accept'));agent.approve(outside.id,'decline');transport.handler({method:'item/commandExecution/requestApproval',id:79,params:{threadId:s.threadId,itemId:'cmd3',cwd:f.root}});await agent.cancel(s.id);assert.equal(transport.responses.at(-1).result.decision,'cancel');const interrupt=transport.calls.find(c=>c.method==='turn/interrupt')!;assert.equal(interrupt.params.threadId,s.threadId);assert.equal(interrupt.params.turnId,'turn-test');transport.handler({method:'turn/completed',params:{threadId:s.threadId,turn:{status:'interrupted'}}});assert.equal(s.status,'idle');assert.equal(agent.approvals.size,0);transport.handler({method:'account/chatgptAuthTokens/refresh',id:90,params:{threadId:s.threadId}});assert.ok(transport.rejections.some(r=>r.id===90));}finally{f.close();}});
test('read-only session refuses file-write approval',async()=>{const f=fixture();try{const p=f.files.add(f.root),transport=new ProtocolFixture(),agent=new CodexCodingAgent(f.files,new EventHub(),transport),s=agent.create(p.id,'read-only');await agent.run(s.id,'Inspect fixture only');transport.handler({method:'item/fileChange/requestApproval',id:123,params:{threadId:s.threadId,itemId:'f'}});const a=[...agent.approvals.values()][0];assert.throws(()=>agent.approve(a.id,'accept'));assert.equal(transport.responses.length,0);agent.approve(a.id,'cancel');assert.equal(transport.responses[0].result.decision,'cancel');}finally{f.close();}});
test('API mode uses official Codex backend login and never exposes the key in configuration',async()=>{const f=fixture();try{const transport=new ProtocolFixture(),missing=new CodexCodingAgent(f.files,new EventHub(),transport,()=>undefined);await assert.rejects(()=>missing.loginApi(),/OPENAI_API_KEY/);assert.equal(missing.apiConfiguration().apiConfigured,false);const configured=new CodexCodingAgent(f.files,new EventHub(),transport,()=>'fixture-api-key-not-real');assert.equal(configured.apiConfiguration().apiConfigured,true);assert.ok(!JSON.stringify(configured.apiConfiguration()).includes('fixture-api-key-not-real'));await configured.loginApi();const request=transport.calls.find(c=>c.method==='account/login/start')!;assert.equal(request.params.type,'apiKey');assert.equal(request.params.apiKey,'fixture-api-key-not-real');assert.equal(configured.sessions.length,0);}finally{f.close();}});

test('DELETE /api/ide/projects/:id removes only workbench metadata, cleans active sessions, preserves disk files, and returns 404 when missing',async()=>{
 const f=fixture();
 const secondRoot=join(f.dir,'second-project');
 mkdirSync(secondRoot);
 writeFileSync(join(secondRoot,'notes.tex'),'\\section{Intro}\n');
 let pendingResolve:((r:NativePickResult)=>void)|undefined;
 const picker=createNativeDirectoryPicker(async(opts)=>{
  if(opts.title==='hold')return await new Promise<NativePickResult>(res=>{pendingResolve=res;});
  if(opts.title==='cancel')return {cancelled:true};
  return {cancelled:false,path:secondRoot};
 });
 const ide=createIde(join(f.dir,'http-state'),f.root,undefined,undefined,picker);
 const app=express();
 app.use(express.json());
 app.use('/api/ide',ide.router);
 const server=await new Promise<ReturnType<typeof app.listen>>(res=>{const s=app.listen(0,'127.0.0.1',()=>res(s));});
 const port=(server.address() as AddressInfo).port;
 const base=`http://127.0.0.1:${port}/api/ide`;
 try{
  const add1=await fetch(`${base}/projects`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({root:f.root})}).then(r=>r.json());
  const add2=await fetch(`${base}/projects`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({root:secondRoot})}).then(r=>r.json());
  const session1=await fetch(`${base}/sessions`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({projectId:add1.id,permission:'read-only'})}).then(r=>r.json());
  assert.equal(session1.projectId,add1.id);
  const del1Res=await fetch(`${base}/projects/${add1.id}`,{method:'DELETE'});
  assert.equal(del1Res.status,200);
  const del1=await del1Res.json();
  assert.equal(del1.ok,true);
  assert.equal(del1.removed.id,add1.id);
  assert.equal(del1.projects.length,1);
  assert.equal(del1.projects[0].id,add2.id);
  assert.equal(existsSync(f.root),true);
  assert.equal(readFileSync(join(f.root,'code.ts'),'utf8'),'export const value = 1;\n');
  const sessionsAfter=await fetch(`${base}/sessions?projectId=${add1.id}`).then(r=>r.json());
  assert.equal(sessionsAfter.length,0);
  const persistedProjects=JSON.parse(readFileSync(join(f.dir,'http-state','projects.json'),'utf8'));
  assert.equal(persistedProjects.length,1);
  assert.equal(persistedProjects[0].id,add2.id);
  const delMissing=await fetch(`${base}/projects/${add1.id}`,{method:'DELETE'});
  assert.equal(delMissing.status,404);
  const delRandom=await fetch(`${base}/projects/non-existent-id`,{method:'DELETE'});
  assert.equal(delRandom.status,404);
  const del2Res=await fetch(`${base}/projects/${add2.id}`,{method:'DELETE'});
  assert.equal(del2Res.status,200);
  const del2=await del2Res.json();
  assert.deepEqual(del2.projects,[]);
  assert.equal(existsSync(secondRoot),true);
  assert.equal(readFileSync(join(secondRoot,'notes.tex'),'utf8'),'\\section{Intro}\n');

  // Test POST /api/ide/directories/pick-native: cancel, select, and concurrency lock (409)
  const cancelRes=await fetch(`${base}/directories/pick-native`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({title:'cancel'})});
  assert.equal(cancelRes.status,200);
  assert.deepEqual(await cancelRes.json(),{cancelled:true});

  const firstPromise=fetch(`${base}/directories/pick-native`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({title:'hold'})});
  await new Promise(r=>setTimeout(r,25));
  const secondRes=await fetch(`${base}/directories/pick-native`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({title:'cancel'})});
  assert.equal(secondRes.status,409);
  const busyJson=await secondRes.json();
  assert.equal(busyJson.busy,true);
  pendingResolve!({cancelled:false,path:secondRoot});
  const firstRes=await firstPromise;
  assert.equal(firstRes.status,200);
  assert.deepEqual(await firstRes.json(),{cancelled:false,path:secondRoot});

  const thirdRes=await fetch(`${base}/directories/pick-native`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({title:'select'})});
  assert.equal(thirdRes.status,200);
  assert.deepEqual(await thirdRes.json(),{cancelled:false,path:secondRoot});
 }finally{
  ide.close();
  await new Promise<void>(res=>server.close(()=>res()));
  f.close();
 }
});

test('删除对话拒绝启动中、运行中与停止中的任务，清除回放并忽略迟到事件', async () => {
  const f = fixture();
  const hub = new EventHub();
  const transport = new ProtocolFixture();
  const agent = new CodexCodingAgent(f.files, hub, transport);
  try {
    const project = f.files.add(f.root);
    const target = agent.create(project.id, 'workspace-write');
    const other = agent.create(project.id, 'read-only');
    const remove = () => agent.deleteSession(project.id, target.id);
    const starting = agent.run(target.id, '临时对话消息');
    assert.throws(remove, /请先停止/);
    await starting;
    assert.throws(remove, /请先停止/);
    const threadId = target.threadId;
    const delta = {method: 'item/agentMessage/delta', params: {threadId, itemId: 'a', delta: '临时回复'}};
    transport.handler(delta);
    transport.handler({...delta, params: {...delta.params, delta: '续写'}});
    assert.equal(target.events.at(-1)?.text, '临时回复续写');
    assert.deepEqual(hub.history.slice(-2).map((e) => e.text), ['临时回复', '续写']);
    await agent.cancel(target.id);
    assert.throws(remove, /请先停止/);
    transport.handler({method: 'turn/completed', params: {threadId, turn: {status: 'interrupted'}}});
    remove();
    transport.handler(delta);
    transport.handler({method: 'turn/started', params: {threadId, turn: {id: 'late'}}});
    await assert.rejects(agent.run(target.id, '旧请求'), /不存在/);
    assert.deepEqual(hub.history.filter((e) => e.sessionId === target.id).map((e) => e.type), ['session-deleted']);
    assert.ok(hub.history.some((e) => e.sessionId === other.id));
    assert.deepEqual(JSON.parse(readFileSync(join(f.files.data, 'sessions.json'), 'utf8')), [other]);
    const reloaded = new CodexCodingAgent(f.files, new EventHub(), new ProtocolFixture());
    assert.deepEqual(reloaded.sessions, [other]);
    reloaded.close();
  } finally {
    agent.close();
    f.close();
  }
});

test('DELETE 单条对话校验项目归属，写入失败可重试，保留其他对话、知识卡、文件和设置', async () => {
  const f = fixture();
  const ide = createIde(f.files.data, f.root);
  const app = express();
  app.use('/api/ide', ide.router);
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  try {
    const p = ide.files.add(f.root);
    const otherRoot = join(f.dir, 'other');
    mkdirSync(otherRoot);
    const q = ide.files.add(otherRoot);
    const target = ide.agent.create(p.id, 'read-only');
    const sibling = ide.agent.create(p.id, 'read-only');
    const other = ide.agent.create(q.id, 'workspace-write');
    const card = ide.knowledge.saveNote({title: '记录', content: '保留内容', sessionId: target.id});
    const settings = join(f.files.data, 'model-settings.json');
    writeFileSync(settings, '{"model":"fixture"}');
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/ide/sessions`;
    const remove = (pid: string) => fetch(`${base}/${target.id}?projectId=${pid}`, {method: 'DELETE'});
    assert.equal((await remove('')).status, 400);
    assert.equal((await remove('missing')).status, 400);
    assert.equal((await remove(q.id)).status, 404);
    target.status = 'running';
    assert.equal((await remove(p.id)).status, 409);
    target.status = 'idle';
    const data = ide.files.data;
    ide.files.data = join(data, 'missing-directory');
    assert.equal((await remove(p.id)).status, 500);
    ide.files.data = data;
    assert.equal(ide.agent.session(target.id), target);
    assert.equal(ide.hub.history.some((e) => e.type === 'session-deleted'), false);
    assert.equal((await remove(p.id)).status, 200);
    assert.equal((await remove(p.id)).status, 404);
    assert.deepEqual(await fetch(`${base}?projectId=${p.id}`).then((r) => r.json()), [sibling]);
    assert.deepEqual(ide.agent.sessions, [sibling, other]);
    assert.deepEqual(ide.knowledge.getOverview().notes, [card]);
    assert.equal(readFileSync(settings, 'utf8'), '{"model":"fixture"}');
    assert.equal(readFileSync(join(f.root, 'code.ts'), 'utf8'), 'export const value = 1;\n');
  } finally {
    ide.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    f.close();
  }
});
