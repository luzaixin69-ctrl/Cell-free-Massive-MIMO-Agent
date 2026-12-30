import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync} from 'node:fs';
import {join, win32} from 'node:path';
import {tmpdir} from 'node:os';
import express from 'express';
import {once} from 'node:events';
import {CodexCodingAgent, type AgentTransport} from './agent.ts';
import {createIde} from './ide.ts';
import {CodexAdapter} from './model.ts';
import {EventHub} from './events.ts';
import {FileWorkspace} from './files.ts';
import {ModelSettingsStore} from './llm-settings.ts';
import {childEnvironment, prepareHome, verifyCodexHome, windowsHomePath, WorkbenchCodex} from './codex-storage.ts';

function fixture(t: TestContext) {
  const parent = mkdtempSync(join(tmpdir(), 'workbench-storage-'));
  const root = join(parent, 'repo');
  const home = join(parent, 'user-home');
  const data = join(root, 'data');
  mkdirSync(root);
  const files = new FileWorkspace(data);
  const settings = new ModelSettingsStore(data, () => undefined);
  const calls: {method: string; home?: string}[] = [];
  const accounts = new Map<string | undefined, string>([[undefined, 'apiKey']]);
  const policies = new Map<string | undefined, object>();
  const messages = new Map<string | undefined, (m: any) => void>();
  function create(scope?: string): AgentTransport {
    return {
      async call(method, params: any) {
        calls.push({method, home: scope});
        if (method === 'configRequirements/read') {
          assert.equal(params, undefined);
          const policy = policies.get(scope);
          if (policy instanceof Error) throw policy;
          return policy ?? {requirements: null};
        }
        if (method === 'account/read') {
          const type = accounts.get(scope);
          return {account: type ? {type} : null, requiresOpenaiAuth: true};
        }
        if (method === 'account/login/start') {
          return {type: params.type, loginId: 'test', authUrl: 'https://auth.openai.com/fixture'};
        }
        if (method === 'thread/start') return {thread: {id: scope ? 'isolated' : 'original'}};
        if (method === 'thread/resume') return {thread: {id: params.threadId}};
        if (method === 'turn/start') return {turn: {id: 'fixture'}};
        throw Error('unexpected method');
      },
      subscribe(fn) { messages.set(scope, fn); return () => {}; },
      close() {}, respond() {}, reject() {},
    };
  }
  const load = () => {
    const transport = new WorkbenchCodex(data, root, create, () => home);
    const agent = new CodexCodingAgent(files, new EventHub(), transport, () => undefined, settings);
    return {agent, transport};
  };
  t.after(() => rmSync(parent, {recursive: true, force: true}));
  return {root, data, home, calls, accounts, messages, policies, files, load, settings, create};
}

async function withStorageApi(t: TestContext, run: (f: ReturnType<typeof fixture>, base: string) => Promise<void>) {
  const f = fixture(t);
  const transport = new WorkbenchCodex(f.data, f.root, f.create, () => f.home);
  const ide = createIde(f.data, f.root, new CodexAdapter(f.root, f.settings, transport), f.settings);
  const app = express();
  app.use(express.json(), ide.router);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    await run(f, 'http://127.0.0.1:' + address.port);
  } finally {
    server.close();
    ide.close();
  }
}

test('file collision survives status reads, stale dismissals and rechecks until retry or explicit dismissal', t =>
  withStorageApi(t, async (f, base) => {
    const post = (path: string, body: object) => fetch(base + path, {
      method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body),
    });
    const status = async () => (await fetch(base + '/status?codex=1')).json();
    const select = () => post('/login/storage', {from: 'system', storage: 'private'});
    const dismiss = (id: string) => post('/login/storage/dismiss', {storage: 'system', id});
    writeFileSync(f.home, 'fixture');
    const failed = await select();
    assert.equal(failed.status, 400);
    const body = await failed.json();
    assert.match(body.error, /仍使用本机原有存储.*同名文件/);
    assert.ok(!body.error.includes(f.home));
    const first = await status();
    assert.equal(first.storageFailure.message, body.error);
    assert.equal(first.storage, 'system');
    assert.equal(first.accountType, 'apiKey');
    assert.deepEqual((await status()).storageFailure, first.storageFailure);
    assert.equal((await post('/login/storage', {from: 'system', storage: 'system'})).status, 400);
    assert.deepEqual((await status()).storageFailure, first.storageFailure);
    assert.equal((await select()).status, 400);
    const second = await status();
    assert.equal((await dismiss(first.storageFailure.id)).status, 409);
    assert.deepEqual((await status()).storageFailure, second.storageFailure);
    assert.equal((await dismiss(second.storageFailure.id)).status, 200);
    assert.equal((await status()).storageFailure, undefined);
    assert.equal((await status()).storage, 'system');
    assert.equal((await select()).status, 400);
    renameSync(f.home, f.home + '-fixture');
    assert.ok((await status()).storageFailure);
    assert.equal((await select()).status, 200);
    const recovered = await status();
    assert.equal(recovered.storage, 'private');
    assert.equal(recovered.storageFailure, undefined);
    assert.ok(!f.calls.some(c => c.method === 'account/login/start'));
  }));

test('abandoning a switch does not clear a known read-only login failure or alter a custom provider', t =>
  withStorageApi(t, async (f, base) => {
    const original = f.settings.update({mode: 'openai-compatible', presetId: 'ollama', baseUrl: 'http://localhost:11434/v1', model: 'fixture'});
    const login = await fetch(base + '/login', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: '{}'});
    assert.equal(login.status, 200);
    f.messages.get(undefined)!({method: 'account/login/completed', params: {
      success: false, loginId: 'test', error: 'credential file is read-only: secret-path',
    }});
    writeFileSync(f.home, 'fixture');
    const status = async () => (await fetch(base + '/status?codex=1')).json();
    await status();
    const failed = await fetch(base + '/login/storage', {
      method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({from: 'system', storage: 'private'}),
    });
    assert.equal(failed.status, 400);
    const current = (await status()).codex;
    assert.match(current.storageFailure.message, /同名文件/);
    assert.equal(current.readOnly, true);
    assert.equal((await fetch(base + '/login/storage/dismiss', {
      method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({id: current.storageFailure.id, storage: 'system'}),
    })).status, 200);
    const after = await status();
    assert.equal(after.codex.storageFailure, undefined);
    assert.equal(after.codex.readOnly, true);
    assert.equal(after.providerMode, 'openai-compatible');
    assert.deepEqual(f.settings.getPublic(), original);
  }));

test('storage endpoint reports the retained store after failed and stale switches', t =>
  withStorageApi(t, async (f, base) => {
    const select = () => fetch(base + '/login/storage', {
      method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({from: 'system', storage: 'private'}),
    });
    f.policies.set(f.home, new Error('secret-path'));
    const failed = await select();
    assert.equal(failed.status, 400);
    const body = await failed.json();
    assert.equal(body.storage, 'system');
    assert.match(body.error, /仍使用本机原有存储.*协议/);
    assert.doesNotMatch(body.error, /secret-path|管理员/);
    f.policies.clear();
    assert.deepEqual(await (await select()).json(), {storage: 'private'});
    const stale = await (await select()).json();
    assert.equal(stale.storage, 'private');
    assert.match(stale.error, /仍使用工作台独立存储/);
  }));

test('read-only failure is redacted, selection persists, old login and threads remain separate', async t => {
  const f = fixture(t);
  const {agent, transport} = f.load();
  assert.equal((await agent.codexStatus()).accountType, 'apiKey');
  assert.equal(transport.storage, 'system');
  assert.equal(existsSync(f.home), false);
  const project = f.files.add(f.root);
  const session = agent.create(project.id, 'read-only');
  await agent.run(session.id, 'fixture');
  await assert.rejects(agent.selectStorage('private'), /执行任务/);
  const original = f.messages.get(undefined)!;
  original({method: 'turn/completed', params: {threadId: 'original', turn: {status: 'completed'}}});
  await agent.login();
  await assert.rejects(agent.selectStorage('private'), /正在授权/);
  original({method: 'account/login/completed', params: {
    success: false, loginId: 'test', error: 'persist_failed: credential file is read-only: private-fixture-path',
  }});
  const failed = await agent.codexStatus();
  assert.equal(failed.login?.phase, 'failed');
  assert.match(failed.login.message, /本机原有存储.*只读/);
  assert.equal(failed.readOnly, true);
  assert.doesNotMatch(JSON.stringify(failed), /private-fixture-path/);

  await agent.selectStorage('private');
  const switched = await agent.codexStatus();
  assert.equal(switched.loggedIn, false);
  assert.equal(switched.readOnly, false);
  assert.deepEqual(readdirSync(f.home), []);
  await agent.login();
  original({method: 'account/login/completed', params: {loginId: 'test', success: true}});
  assert.equal((await agent.codexStatus()).login?.phase, 'pending');
  f.accounts.set(f.home, 'chatgpt');
  f.messages.get(f.home)!({method: 'account/login/completed', params: {loginId: 'test', success: true}});
  assert.equal((await agent.codexStatus()).login?.phase, 'confirmed');
  const count = f.calls.length;
  await assert.rejects(agent.run(session.id, 'no migration'), /切回原存储/);
  assert.ok(f.calls.slice(count).every(c => c.method === 'account/read'));
  const fresh = agent.create(project.id, 'read-only');
  await agent.run(fresh.id, 'private');
  assert.equal(f.calls.at(-1)?.home, f.home);
  f.messages.get(f.home)!({method: 'turn/completed', params: {threadId: 'isolated', turn: {status: 'completed'}}});
  agent.close();

  const next = f.load();
  assert.equal(next.transport.storage, 'private');
  assert.equal((await next.agent.codexStatus()).accountType, 'chatgpt');
  await next.agent.run(fresh.id, 'resume private');
  assert.equal(f.calls.filter(c => c.method === 'thread/resume').at(-1)?.home, f.home);
  f.messages.get(f.home)!({method: 'turn/completed', params: {threadId: 'isolated', turn: {status: 'completed'}}});
  await next.agent.selectStorage('system');
  assert.equal((await next.agent.codexStatus()).accountType, 'apiKey');
  await next.agent.run(session.id, 'resume original');
  assert.equal(next.agent.session(session.id).threadId, 'original');
  assert.equal(f.calls.at(-1)?.home, undefined);
  assert.equal(f.calls.some(c => c.method === 'account/logout'), false);
  next.agent.close();
});

test('switching back restores the read-only warning for that store alone', async t => {
  const f = fixture(t);
  const {agent} = f.load();
  await agent.login();
  f.messages.get(undefined)!({method: 'account/login/completed', params: {
    success: false, loginId: 'test', error: 'EROFS',
  }});
  await agent.codexStatus();
  await agent.selectStorage('private');
  assert.equal((await agent.codexStatus()).readOnly, false);
  await agent.selectStorage('system');
  assert.equal((await agent.codexStatus()).readOnly, true);
  agent.close();
});

test('unavailable or malformed requirements fail closed without claiming an organization restriction', async t => {
  const f = fixture(t);
  const {agent, transport} = f.load();
  for (const scope of [undefined, f.home]) {
    for (const rule of [new Error('invalid type: map, expected unit (secret-path)'), {},
      {requirements: []}, {requirements: {allowedLoginMethods: 'chatgpt'}},
      {requirements: {allowedModelProviders: ['openai', false]}}, {requirements: {allowLocal: 'false'}}]) {
      f.policies.set(scope, rule);
      await assert.rejects(agent.selectStorage('private'), (e: Error) => {
        assert.match(e.message, /协议/);
        assert.doesNotMatch(e.message, /管理员|secret-path/);
        return true;
      });
      assert.equal(transport.storage, 'system');
      assert.equal(existsSync(join(f.data, 'codex-private.enabled')), false);
      assert.equal((await agent.codexStatus()).accountType, 'apiKey');
    }
    f.policies.clear();
  }
  await agent.selectStorage('private');
  await agent.login();
  f.messages.get(f.home)!({method: 'account/login/completed', params: {
    success: false, loginId: 'test', error: 'EROFS secret-path',
  }});
  const status = await agent.codexStatus();
  assert.equal(status.readOnly, true);
  assert.match(status.login!.message, /工作台独立存储.*只读/);
  assert.doesNotMatch(JSON.stringify(status), /secret-path|请先切换/);
  f.policies.set(f.home, new Error('timeout'));
  await assert.rejects(agent.login(), /协议/);
  assert.equal(f.calls.filter(c => c.method === 'account/login/start').length, 1);
  agent.close();
});

test('managed policy blocks activation and failed restart never falls back', async t => {
  const f = fixture(t);
  const {agent, transport} = f.load();
  for (const rule of [{requirements: {cliAuthCredentialsStore: 'keyring'}},
    {requirements: {modelProvider: 'managed'}}, {requirements: {chatgptBaseUrl: 'managed'}},
    {requirements: {allowedLoginMethods: ['api']}}, {requirements: {allowLocal: false}},
    {requirements: {allowedModelProviders: []}}]) {
    f.policies.set(undefined, rule);
    await assert.rejects(agent.selectStorage('private'), /管理员/);
    assert.equal(transport.storage, 'system');
    assert.equal(existsSync(f.home), false);
  }
  f.policies.clear();
  f.policies.set(f.home, {requirements: {cliAuthCredentialsStore: 'ephemeral'}});
  await assert.rejects(agent.selectStorage('private'), /管理员/);
  assert.equal(transport.storage, 'system');
  f.policies.clear();
  await agent.selectStorage('private');
  agent.close();
  f.policies.set(f.home, {requirements: {allowedLoginMethods: []}});
  const restarted = f.load();
  const result = await restarted.agent.codexStatus();
  assert.equal(result.loggedIn, false);
  assert.equal(result.storage, 'private');
  assert.match(result.message, /管理员/);
  await restarted.agent.selectStorage('system');
  assert.equal((await restarted.agent.codexStatus()).accountType, 'apiKey');
  restarted.agent.close();
});

test('Windows verbatim paths retain drive and UNC identity and reject device names', () => {
  const drive = windowsHomePath('\\\\?\\C:\\Users\\Workbench');
  assert.equal(win32.relative(drive, 'c:\\users\\WORKBENCH\\'), '');
  const share = windowsHomePath('\\\\?\\UNC\\HOST\\Share\\Workbench');
  assert.equal(win32.relative(share, '\\\\host\\share\\workbench'), '');
  assert.notEqual(win32.relative(share, '\\\\host\\other\\workbench'), '');
  for (const path of ['C:relative', '\\\\?\\GLOBALROOT\\Device', '\\\\.\\pipe\\name', '\\\\?\\UNC\\host', 'C:\\dir\\..\\other']) {
    assert.throws(() => windowsHomePath(path), /指定的独立目录/);
  }
});

test('initialize must report the same existing physical directory', t => {
  const f = fixture(t);
  prepareHome(f.home, [f.root]);
  verifyCodexHome(f.home, f.home);
  if (process.platform === 'win32') {
    verifyCodexHome(f.home, win32.toNamespacedPath(f.home).toUpperCase());
    assert.throws(() => verifyCodexHome(f.home, win32.toNamespacedPath(f.root)), /指定的独立目录/);
  }
  for (const other of [null, 'user-home', f.root, join(f.home, 'missing')]) {
    assert.throws(() => verifyCodexHome(f.home, other), /指定的独立目录/);
  }
});

test('private child excludes inherited keys and rejects repository/project overlap', t => {
  const f = fixture(t);
  const source = {Path: 'fixture', CODEX_HOME: 'previous', OPENAI_API_KEY: 'dummy', ORCA_TEST: 'dummy'};
  assert.deepEqual(childEnvironment(f.home, source), {CODEX_HOME: f.home, Path: 'fixture'});
  assert.equal(source.CODEX_HOME, 'previous');
  assert.throws(() => prepareHome(join(f.root, 'invalid'), [f.root]), /重叠/);
  assert.throws(() => prepareHome(f.home, [join(f.home, 'inside')]), /重叠/);
  assert.equal(existsSync(f.home), false);
});

test('switching only the Codex store cannot activate or edit the custom API provider', async t => {
  const f = fixture(t);
  const {agent, transport} = f.load();
  const before = f.settings.update({mode: 'openai-compatible', presetId: 'ollama', baseUrl: 'http://localhost:11434/v1', model: 'fixture'});
  await agent.selectStorage('private');
  assert.equal((await agent.status()).providerMode, 'openai-compatible');
  assert.deepEqual(f.settings.getPublic(), before);
  assert.throws(() => transport.assertProject(f.home), /重叠/);
  assert.equal(f.calls.filter(c => c.method === 'account/login/start').length, 0);
  agent.close();
});
