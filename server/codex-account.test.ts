import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {mkdtempSync, rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {CodexCodingAgent, type AgentTransport} from './agent.ts';
import {FileWorkspace} from './files.ts';
import {EventHub} from './events.ts';
import {ModelSettingsStore} from './llm-settings.ts';
import {officialServerArgs} from './protocol.ts';
import {CodexAdapter} from './model.ts';
import {createIde} from './ide.ts';

class ManagedFixture implements AgentTransport {
  handler = (_msg: any) => {};
  account: any = null;
  count = 0;
  reads = 0;
  canceled: string[] = [];
  url = 'https://auth.openai.com/fixture';
  requiresOpenaiAuth = true;
  read = async (): Promise<any> => ({account: this.account, requiresOpenaiAuth: this.requiresOpenaiAuth});

  async call(method: string, params: any) {
    if (method === 'account/read') {
      assert.deepEqual(params, {refreshToken: false});
      this.reads++;
      return this.read();
    }
    if (method === 'account/login/cancel') {
      this.canceled.push(params.loginId);
      return {status: 'notFound'};
    }
    assert.equal(method, 'account/login/start');
    const loginId = 'attempt-' + ++this.count;
    if (params.type === 'chatgptDeviceCode') {
      return {type: params.type, loginId, verificationUrl: this.url, userCode: 'TEST-ONLY'};
    }
    assert.deepEqual(params, {type: 'chatgpt'});
    return {type: params.type, loginId, authUrl: this.url};
  }

  subscribe(fn: typeof this.handler) { this.handler = fn; return () => {}; }
  respond() {}
  reject() { assert.fail(); }
  close() {}
  complete(n: number, success = true) {
    this.handler({method: 'account/login/completed', params: {loginId: 'attempt-' + n, success, error: 'private fixture error'}});
  }
  update() { this.handler({method: 'account/updated', params: {authMode: 'chatgpt', planType: 'free'}}); }
}

function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'managed-login-'));
  const settings = new ModelSettingsStore(dir, () => undefined);
  const transport = new ManagedFixture();
  const hub = new EventHub();
  const agent = new CodexCodingAgent(new FileWorkspace(dir), hub, transport, () => undefined, settings);
  t.after(() => { agent.close(); rmSync(dir, {recursive: true, force: true}); });
  return {agent, transport, settings, hub};
}

test('threadless events trigger account/read, only matching callback + chatgpt confirm', async t => {
  const {agent, transport, hub} = setup(t);
  const result = await agent.login();
  assert.equal(result.url, transport.url);
  await assert.rejects(agent.login(), /正在进行/);
  transport.update();
  assert.equal(transport.reads, 1);
  transport.complete(99);
  assert.equal((await agent.codexStatus()).login?.phase, 'pending');
  transport.account = {type: 'apiKey'};
  transport.complete(1);
  assert.equal((await agent.codexStatus()).login?.phase, 'verifying');
  transport.account = {type: 'chatgpt', planType: 'plus', email: 'private fixture'};
  transport.update();
  const status = await agent.codexStatus();
  assert.equal(status.login?.phase, 'confirmed');
  assert.equal(status.planType, 'plus');
  assert.equal(status.loggedIn, true);
  assert.doesNotMatch(JSON.stringify(status), /private|attempt-1|auth\.openai/);
  assert.deepEqual(hub.history, []);
  transport.account = null;
  transport.update();
  assert.equal((await agent.codexStatus()).login, undefined);
});

test('completion before start response, stale read and notification cannot replace a newer result', async t => {
  const {agent, transport} = setup(t);
  const start = agent.login();
  transport.complete(1); // before the start promise resolves
  await start;
  assert.equal((await agent.codexStatus()).login?.phase, 'verifying');
  let resolveRead!: (result: any) => void;
  transport.read = () => new Promise(resolve => { resolveRead = resolve; });
  const stale = agent.codexStatus();
  transport.read = async () => ({account: null, requiresOpenaiAuth: true});
  transport.update();
  resolveRead({account: {type: 'chatgpt', planType: 'pro'}, requiresOpenaiAuth: true});
  assert.equal((await stale).loggedIn, false);
  assert.equal((await agent.codexStatus()).login?.phase, 'verifying');
});

test('device code, cancellation, late success, failed retry and redacted errors', async t => {
  const {agent, transport} = setup(t);
  const link = await agent.login('chatgptDeviceCode');
  assert.equal(link.userCode, 'TEST-ONLY');
  assert.doesNotMatch(JSON.stringify(await agent.status()), /TEST-ONLY|auth\.openai/);
  assert.equal(agent.account.cancel(link.id), true);
  transport.complete(1);
  assert.equal((await agent.codexStatus()).login?.phase, 'canceled');
  await agent.login();
  assert.equal(agent.account.cancel(link.id), false);
  transport.complete(1);
  transport.complete(2, false);
  transport.complete(2);
  const status = await agent.codexStatus();
  assert.equal(status.login?.phase, 'failed');
  assert.doesNotMatch(JSON.stringify(status), /private/);
  transport.url = 'https://auth.openai.com.invalid/fixture';
  await assert.rejects(agent.login('chatgptDeviceCode'), /无法启动设备码/);
  assert.deepEqual(transport.canceled, ['attempt-1', 'attempt-3']);
});

test('timeout cancels by official ID, late callback or account update cannot revive the attempt', async t => {
  t.mock.timers.enable({apis: ['Date', 'setTimeout'], now: 100});
  const {agent, transport} = setup(t);
  await agent.login();
  t.mock.timers.tick(5 * 60_000);
  assert.deepEqual(transport.canceled, ['attempt-1']);
  transport.complete(1);
  transport.update();
  assert.equal((await agent.codexStatus()).login?.phase, 'expired');
  await agent.login();
  transport.complete(1);
  assert.equal((await agent.codexStatus()).login?.phase, 'pending');
});

test('disconnect and read errors are safe, an old attempt cannot confirm a retry', async t => {
  const {agent, transport} = setup(t);
  await agent.login();
  transport.handler({method: 'bridge/disconnected'});
  transport.read = async () => { throw Error('private fixture'); };
  const status = await agent.codexStatus();
  assert.equal(status.available, false);
  assert.equal(status.login?.phase, 'failed');
  assert.doesNotMatch(JSON.stringify(status), /private/);
  await agent.login();
  transport.read = async () => ({account: {type: 'chatgpt', planType: 'team'}, requiresOpenaiAuth: true});
  transport.complete(1);
  transport.update();
  const current = await agent.codexStatus();
  assert.equal(current.loggedIn, true);
  assert.equal(current.login?.phase, 'pending');
});

test('gateway default returns null even after a successful login notification', async t => {
  const {agent, transport} = setup(t);
  transport.requiresOpenaiAuth = false;
  await agent.login();
  transport.complete(1);
  transport.update();
  const result = await agent.codexStatus();
  assert.equal(result.loggedIn, false);
  assert.equal(result.requiresOpenaiAuth, false);
  assert.equal(result.issue, 'providerMismatch');
  assert.equal(result.login?.phase, 'failed');
  assert.match(result.login.message, /不使用 OpenAI 认证/);
  assert.equal(agent.account.pending, false);
  assert.deepEqual(transport.canceled, []);
  transport.account = {type: 'amazonBedrock'};
  assert.equal((await agent.codexStatus()).loggedIn, false);
  transport.read = async () => ({account: {type: 'chatgpt'}});
  assert.equal((await agent.codexStatus()).issue, 'unknownResponse');
});

test('official app-server override and shared session recognize existing login without login/start', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'official-workbench-'));
  const transport = new ManagedFixture();
  const settings = new ModelSettingsStore(dir, () => undefined);
  const adapter = new CodexAdapter(join(dir, 'model-context'), settings, transport);
  const ide = createIde(join(dir, 'ide'), dir, adapter, settings);
  t.after(() => { ide.close(); rmSync(dir, {recursive: true, force: true}); });
  assert.deepEqual(officialServerArgs, ['app-server', '--listen', 'stdio://', '-c', 'model_provider="openai"']);
  transport.account = {type: 'chatgpt', planType: 'plus', email: null, workspaceName: null};
  assert.equal((await ide.agent.codexStatus()).accountType, 'chatgpt');
  assert.equal((await adapter.status()).loggedIn, true);
  assert.equal(transport.count, 0);
  transport.account = null;
  assert.equal((await ide.agent.status()).loggedIn, false);
  assert.equal((await adapter.status()).loggedIn, false);
});

test('shared connection routes only the read-only research thread into the model response', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'shared-transport-'));
  const handlers = new Set<(m: any) => void>();
  const transport: AgentTransport = {
    async call(method, params: any) {
      if (method === 'account/read') return {requiresOpenaiAuth: true, account: {type: 'chatgpt'}};
      if (method === 'thread/start') {
        assert.equal(params.modelProvider, 'openai');
        assert.equal(params.sandbox, 'read-only');
        assert.equal(params.approvalPolicy, 'never');
        assert.equal(params.ephemeral, true);
        return {thread: {id: 'research'}};
      }
      assert.equal(method, 'turn/start');
      assert.equal(params.threadId, 'research');
      assert.equal(params.sandboxPolicy.networkAccess, false);
      for (const notify of handlers) {
        notify({method: 'item/agentMessage/delta', params: {threadId: 'other', delta: 'wrong'}});
        notify({method: 'item/agentMessage/delta', params: {threadId: 'research', delta: 'ok'}});
        notify({method: 'turn/completed', params: {threadId: 'research', turn: {status: 'completed'}}});
      }
      return {turn: {id: 'fixture'}};
    },
    subscribe(fn) { handlers.add(fn); return () => handlers.delete(fn); },
    close() {}, reject() {}, respond() {},
  };
  const adapter = new CodexAdapter(join(dir, 'model-context'), undefined, transport);
  const ide = createIde(join(dir, 'ide'), dir, adapter);
  t.after(() => { ide.close(); rmSync(dir, {recursive: true, force: true}); });
  const count = handlers.size;
  const deltas: string[] = [];
  assert.equal(await adapter.generate('fixture', delta => deltas.push(delta)), 'ok');
  assert.deepEqual(deltas, ['ok']);
  assert.equal(handlers.size, count);
  assert.deepEqual(ide.agent.sessions, []);
});

test('callback triggers bounded retries without a browser or another notification', async t => {
  t.mock.timers.enable({apis: ['Date', 'setTimeout'], now: 100});
  const {agent, transport} = setup(t);
  await agent.login();
  transport.complete(1);
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(transport.reads, 1);
  transport.account = {type: 'chatgpt', planType: 'pro'};
  t.mock.timers.tick(250);
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(transport.reads, 2);
  assert.equal(agent.account.pending, false);
  t.mock.timers.tick(60_000);
  assert.equal(transport.reads, 2);
  assert.equal((await agent.codexStatus()).login?.phase, 'confirmed');
});

test('a real API key account is valid for Codex but never proof of ChatGPT authorization', async t => {
  t.mock.timers.enable({apis: ['Date', 'setTimeout'], now: 100});
  const {agent, transport} = setup(t);
  transport.account = {type: 'apiKey'};
  await agent.login();
  transport.complete(1);
  transport.update();
  const reading = await agent.codexStatus();
  assert.equal(reading.accountType, 'apiKey');
  assert.equal(reading.loggedIn, true);
  assert.equal(reading.planType, undefined);
  t.mock.timers.tick(10_000);
  const result = await agent.codexStatus();
  assert.equal(result.login?.phase, 'failed');
  assert.match(result.login.message, /API key/);
  assert.deepEqual(transport.canceled, []);
});

test('callback verification expires after ten seconds without canceling completed login', async t => {
  t.mock.timers.enable({apis: ['Date', 'setTimeout'], now: 100});
  const {agent, transport} = setup(t);
  await agent.login();
  transport.complete(1);
  const reading = await agent.codexStatus();
  assert.equal(reading.login?.expiresAt, 10100);
  assert.equal(reading.loggedIn, false);
  t.mock.timers.tick(10_000);
  transport.complete(1);
  const result = await agent.codexStatus();
  assert.equal(result.login?.phase, 'failed');
  assert.match(result.login.message, /未返回账号/);
  assert.deepEqual(transport.canceled, []);
  assert.equal(agent.account.pending, false);
  transport.account = {type: 'chatgpt', planType: 'plus'};
  const later = await agent.codexStatus();
  assert.equal(later.loggedIn, true);
  assert.equal(later.login, undefined);
});

test('official authorization leaves custom API selection and saved settings untouched', async t => {
  const {agent, transport, settings} = setup(t);
  const saved = settings.update({mode: 'openai-compatible', presetId: 'ollama', baseUrl: 'http://localhost:11434/v1', model: 'fixture'});
  assert.equal((await agent.status()).providerMode, 'openai-compatible');
  assert.equal(transport.reads, 0);
  await agent.login();
  transport.account = {type: 'chatgpt', planType: 'free'};
  transport.complete(1);
  const current = await agent.status(true);
  assert.equal(current.providerMode, 'openai-compatible');
  assert.equal('codex' in current && current.codex.planType, 'free');
  assert.deepEqual(settings.getPublic(), saved);
  settings.update({mode: 'codex'});
  assert.equal((await agent.status()).loggedIn, true);
  assert.equal(settings.getPublic().model, 'fixture');
});
