import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync, mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {ModelSettingsStore, maskApiKey, normalizeBaseUrl} from './llm-settings.ts';
import {FileWorkspace} from './files.ts';
import {EventHub} from './events.ts';
import {CodexCodingAgent, type AgentTransport} from './agent.ts';
import {CodexAdapter} from './model.ts';

function tempDir(prefix: string) {
  const parent = resolve(import.meta.dirname, '../data/tests');
  mkdirSync(parent, {recursive: true});
  return mkdtempSync(join(parent, prefix));
}

test('maskApiKey and ModelSettingsStore persist safely without leaking raw secret', () => {
  const dir = tempDir('llm-settings-');
  try {
    assert.equal(maskApiKey('sk-fixture-1234567890abcd'), 'sk-fix...abcd');
    assert.equal(maskApiKey(''), '');

    const store = new ModelSettingsStore(dir, () => undefined);
    assert.equal(store.getPublic().mode, 'codex');
    assert.equal(store.getPublic().hasApiKey, false);

    const saved = store.update({
      mode: 'openai-compatible',
      presetId: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1/',
      apiKey: 'sk-test-fixture-secret-9988',
      model: 'deepseek-chat',
    });
    assert.equal(saved.mode, 'openai-compatible');
    assert.equal(saved.baseUrl, 'https://api.deepseek.com/v1');
    assert.equal(saved.hasApiKey, true);
    assert.equal(saved.apiKeyMasked, 'sk-tes...9988');
    assert.ok(!JSON.stringify(saved).includes('sk-test-fixture-secret-9988'));

    // Reload from disk preserves settings
    const reloaded = new ModelSettingsStore(dir, () => undefined);
    assert.equal(reloaded.getPublic().model, 'deepseek-chat');
    assert.equal(reloaded.getPublic().apiKeyMasked, 'sk-tes...9988');

    // Updating model without apiKey keeps existing secret
    const updatedModel = reloaded.update({model: 'deepseek-reasoner'});
    assert.equal(updatedModel.model, 'deepseek-reasoner');
    assert.equal(updatedModel.hasApiKey, true);

    // Clearing apiKey removes stored secret
    const cleared = reloaded.update({clearApiKey: true, mode: 'codex'});
    assert.equal(cleared.hasApiKey, false);
    assert.equal(cleared.apiKeyMasked, '');
    assert.ok(!readFileSync(join(dir, 'model-settings.json'), 'utf8').includes('sk-test-fixture-secret-9988'));

    // Invalid URL rejected
    assert.throws(() => normalizeBaseUrl('ftp://invalid.local'));
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test('Ollama preset works without API key and testOpenAiCompatible returns clear Chinese diagnostics', async () => {
  const dir = tempDir('llm-test-');
  try {
    const store = new ModelSettingsStore(dir, () => undefined);
    store.update({
      mode: 'openai-compatible',
      presetId: 'ollama',
      baseUrl: 'http://127.0.0.1:11434/v1',
      model: 'qwen2.5:14b',
    });
    assert.equal(store.isOpenAiCompatibleReady().ready, true);

    const okFetch = (async () =>
      new Response(JSON.stringify({model: 'qwen2.5:14b', choices: [{message: {content: 'OK'}}]}), {
        status: 200,
        headers: {'Content-Type': 'application/json'},
      })) as unknown as typeof fetch;
    const okRes = await store.testOpenAiCompatible(undefined, okFetch);
    assert.equal(okRes.ok, true);
    assert.match(okRes.message, /连接成功/);

    const err401Fetch = (async () =>
      new Response(JSON.stringify({error: {message: 'Invalid key'}}), {status: 401})) as unknown as typeof fetch;
    const errRes = await store.testOpenAiCompatible(
      {presetId: 'openai', baseUrl: 'https://api.openai.com/v1', apiKey: 'sk-invalid-1234', model: 'gpt-4o-mini'},
      err401Fetch,
    );
    assert.equal(errRes.ok, false);
    assert.match(errRes.message, /401/);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test('Unified provider mode syncs across CodexCodingAgent and CodexAdapter', async () => {
  const dir = tempDir('llm-sync-');
  try {
    const projRoot = join(dir, 'proj');
    mkdirSync(projRoot, {recursive: true});
    const settings = new ModelSettingsStore(dir, () => undefined);
    const files = new FileWorkspace(join(dir, 'ide'));
    const hub = new EventHub();

    const transport: AgentTransport = {
      version: 'fixture',
      async call(method) {
        if (method === 'account/read') return {account: null, requiresOpenaiAuth: true};
        return {};
      },
      respond() {},
      reject() {},
      subscribe() {
        return () => {};
      },
      close() {},
    };

    const agent = new CodexCodingAgent(files, hub, transport, () => undefined, settings);
    const adapter = new CodexAdapter(join(dir, 'model-ctx'), settings);

    // Initially codex mode (unauthenticated fixture)
    const stCodex = await agent.status();
    assert.equal(stCodex.loggedIn, false);
    assert.equal(stCodex.providerMode, 'codex');

    // Switch to openai-compatible -> both agent and adapter immediately report loggedIn=true
    settings.update({
      mode: 'openai-compatible',
      presetId: 'ollama',
      baseUrl: 'http://127.0.0.1:11434/v1',
      model: 'qwen2.5:14b',
    });
    const stAgent = await agent.status();
    const stAdapter = await adapter.status();
    assert.equal(stAgent.loggedIn, true);
    assert.equal(stAgent.providerMode, 'openai-compatible');
    assert.equal(stAdapter.loggedIn, true);
    assert.equal(stAdapter.providerMode, 'openai-compatible');
    assert.match(stAgent.mode, /qwen2\.5:14b/);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});
