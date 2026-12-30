import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {CodexCodingAgent, type AgentTransport} from './agent.ts';
import {EventHub} from './events.ts';
import {FileWorkspace} from './files.ts';
import {ModelSettingsStore} from './llm-settings.ts';
import {childEnvironment, prepareHome, WorkbenchCodex} from './codex-storage.ts';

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
        if (method === 'configRequirements/read') return policies.get(scope) ?? {requirements: null};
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
  return {root, data, home, calls, accounts, messages, policies, files, load, settings};
}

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
  assert.match(failed.login.message, /只读/);
  assert.doesNotMatch(JSON.stringify(failed), /private-fixture-path/);

  await agent.selectStorage('private');
  assert.equal((await agent.codexStatus()).loggedIn, false);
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

test('managed or unknown policy blocks activation and failed restart never falls back', async t => {
  const f = fixture(t);
  const {agent, transport} = f.load();
  for (const rule of [{}, {requirements: {cliAuthCredentialsStore: 'keyring'}},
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
