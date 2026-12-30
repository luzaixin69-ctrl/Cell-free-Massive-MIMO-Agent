import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {mkdtempSync, rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {CodexCodingAgent, type AgentTransport} from './agent.ts';
import {FileWorkspace} from './files.ts';
import {EventHub} from './events.ts';
import {ModelSettingsStore} from './llm-settings.ts';

class ManagedFixture implements AgentTransport {
  handler = (_msg: any) => {};
  account: any = null;
  count = 0;
  reads = 0;
  canceled: string[] = [];
  url = 'https://auth.openai.com/fixture';
  read = async () => ({account: this.account});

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
  transport.read = async () => ({account: null});
  transport.update();
  resolveRead({account: {type: 'chatgpt', planType: 'pro'}});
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
  transport.read = async () => ({account: {type: 'chatgpt', planType: 'team'}});
  transport.complete(1);
  transport.update();
  const current = await agent.codexStatus();
  assert.equal(current.loggedIn, true);
  assert.equal(current.login?.phase, 'pending');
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
