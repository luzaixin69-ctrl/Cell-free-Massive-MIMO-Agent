import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync, mkdtempSync, rmSync} from 'node:fs';
import {join, resolve} from 'node:path';
import type {AddressInfo} from 'node:net';
import http from 'node:http';
import {SkillStore} from './skills.ts';
import {createKnowledgeModelRunner} from './knowledge.ts';
import {ModelSettingsStore} from './llm-settings.ts';
import {FileWorkspace} from './files.ts';
import {EventHub} from './events.ts';
import {CodexCodingAgent, type AgentTransport} from './agent.ts';

function tempDir(prefix: string) {
  const parent = resolve(import.meta.dirname, '../data/ide-tests');
  mkdirSync(parent, {recursive: true});
  const dir = mkdtempSync(join(parent, prefix));
  return {dir, cleanup: () => rmSync(dir, {recursive: true, force: true})};
}

class MockNoopTransport implements AgentTransport {
  async call() {
    return {};
  }
  respond() {}
  reject() {}
  subscribe() {
    return () => {};
  }
  close() {}
}

test('built-in bilingual skills, user import, toggle, delete, SQLite persistence, and immutable original translation', async () => {
  const tmp = tempDir('skills-');
  const settings = new ModelSettingsStore(tmp.dir, () => undefined);
  const runner = createKnowledgeModelRunner(settings);
  const store = new SkillStore(tmp.dir, runner);

  const mockServer = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      res.writeHead(200, {'Content-Type': 'application/json'});
      res.end(
        JSON.stringify({
          id: 'mock-trans-1',
          model: 'mock-translator',
          choices: [
            {
              index: 0,
              message: {
                role: 'assistant',
                content: '# 审稿回复写作指南（译文）\n\n保持礼貌、逐条回应并标注修改位置。',
              },
              finish_reason: 'stop',
            },
          ],
        }),
      );
    });
  });
  await new Promise<void>((res) => mockServer.listen(0, '127.0.0.1', () => res()));
  const mockPort = (mockServer.address() as AddressInfo).port;

  try {
    assert.equal(store.storageEngine, 'sqlite');

    // 1. Built-in 5 skills have explicit sample badge, tags, token estimate, and complete zh/en bilingual text
    const initial = store.list();
    assert.equal(initial.length, 5);
    assert.ok(initial.every((s) => s.source === 'builtin' && s.sourceBadge === '内置'));
    // Progressive loading: built-ins start un-forced, so no body is injected unless matched.
    assert.ok(initial.every((s) => s.enabled === false));
    assert.ok(initial.every((s) => Boolean(s.translations.zh?.text) && Boolean(s.translations.en?.text)));
    assert.ok(initial.every((s) => Array.isArray(s.tags) && s.tags.length >= 2 && s.estimatedTokens > 0));
    assert.throws(() => store.delete(initial[0].id), /不支持删除/);
    assert.throws(() => store.update(initial[0].id, {name: 'Hacked'}), /复制为可编辑副本/);

    // 1b. Duplicate built-in SKILL into editable user copy and edit it
    const cloned = store.duplicate(initial[2].id);
    assert.equal(cloned.source, 'user');
    assert.equal(cloned.sourceBadge, '基于内置副本');
    assert.equal(cloned.enabled, true);
    const edited = store.update(cloned.id, {
      name: '课题组定制 Rebuttal SKILL',
      tags: ['审稿回复', '课题组定制'],
      content: cloned.originalContent + '\n\n## 补充规则\n- 所有改动用蓝色字体高亮。',
    });
    assert.equal(edited.name, '课题组定制 Rebuttal SKILL');
    assert.ok(edited.tags.includes('课题组定制'));
    assert.ok(edited.originalContent.includes('蓝色字体高亮'));
    store.delete(cloned.id);

    // 2. Import custom English SKILL.md
    const rawOriginal = `---
name: Reviewer Response Guide
description: Concise IEEE response letter rules
---
# Reviewer Response Guide

Always quote the reviewer comment verbatim and highlight exact revision lines.
`;
    const created = store.create({
      content: rawOriginal,
      fileName: 'reviewer-response.SKILL.md',
      enabled: true,
    });
    assert.equal(created.name, 'Reviewer Response Guide');
    assert.equal(created.originalLanguage, 'en');
    assert.equal(created.originalContent, rawOriginal);
    assert.equal(created.translations.zh, undefined);

    // 3. Before model config, estimate shows modelReady=false and translate fails cleanly
    const estBefore = await store.estimateTranslation(created.id, 'zh');
    assert.equal(estBefore.alreadyCached, false);
    assert.equal(estBefore.modelReady, false);
    await assert.rejects(() => store.translate(created.id, 'zh', {confirm: false}), /确认/);
    await assert.rejects(
      () => store.translate(created.id, 'zh', {confirm: true}),
      (err: any) => err?.code === 'MODEL_NOT_CONFIGURED',
    );

    // 4. Configure local mock server and translate -> caches zh without EVER altering originalContent!
    settings.update({
      mode: 'openai-compatible',
      presetId: 'custom',
      baseUrl: `http://127.0.0.1:${mockPort}/v1`,
      model: 'mock-translator',
      apiKey: 'sk-local-mock-test-only',
    });

    const translated = await store.translate(created.id, 'zh', {confirm: true});
    assert.equal(translated.originalContent, rawOriginal, 'Original content MUST NEVER be overwritten!');
    assert.ok(translated.translations.zh?.text.includes('审稿回复写作指南'));

    // 5. Verify Agent prompt injection includes ONLY enabled skills with security boundary
    store.setEnabled(initial[0].id, false);
    const block = store.buildAgentSkillsPromptBlock('');
    assert.ok(block.promptBlock.includes('安全边界强制声明'));
    assert.ok(block.promptBlock.includes('Reviewer Response Guide'));
    assert.ok(!block.promptBlock.includes(initial[0].name));

    const files = new FileWorkspace(join(tmp.dir, 'ide'));
    const projRoot = join(tmp.dir, 'proj');
    mkdirSync(projRoot, {recursive: true});
    const proj = files.add(projRoot);
    const agent = new CodexCodingAgent(
      files,
      new EventHub(),
      new MockNoopTransport(),
      () => undefined,
      undefined,
      {
        buildTurnContext: () => ({
          knowledgeBlock: '',
          skillsBlock: store.buildAgentSkillsPromptBlock('').promptBlock,
          mountedTopics: [],
          knowledgeHitCount: 0,
          enabledSkills: store.getEnabled().map((s) => ({id: s.id, name: s.name})),
        }),
      },
    );
    const sess = agent.create(proj.id, 'read-only');
    const msgs = agent.buildOpenAiCompatibleMessages(sess, proj.name, proj.root, true, 'Polish abstract');
    const sysPrompt = String(msgs[0].content || '');
    assert.ok(sysPrompt.includes('Reviewer Response Guide'));
    assert.ok(sysPrompt.includes('绝不授予任何额外系统或宿主执行权限'));

    // 6. Reload from SQLite and verify persistence + delete
    store.close();
    const reopened = new SkillStore(tmp.dir, runner);
    try {
      const found = reopened.get(created.id);
      assert.equal(found.originalContent, rawOriginal);
      assert.ok(found.translations.zh?.text.includes('审稿回复写作指南'));
      reopened.delete(created.id);
      assert.throws(() => reopened.get(created.id));
    } finally {
      reopened.close();
    }
  } finally {
    store.close();
    await new Promise<void>((res) => mockServer.close(() => res()));
    tmp.cleanup();
  }
});

test('smoothly upgrades legacy SQLite skills table without losing user custom skills or enabled flags', async () => {
  const tmp = tempDir('skills-legacy-');
  const {createRequire} = await import('node:module');
  const req = createRequire(import.meta.url);
  const {DatabaseSync} = req('node:sqlite');
  const dbPath = join(tmp.dir, 'research-workbench.db');
  const legacyDb = new DatabaseSync(dbPath);
  // Create old schema WITHOUT tags_json / category columns and ONLY 2 built-in rows + 1 user row
  legacyDb.exec(`
    CREATE TABLE skills (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      name_en TEXT,
      description TEXT NOT NULL,
      description_en TEXT,
      source TEXT NOT NULL,
      source_badge TEXT NOT NULL,
      file_name TEXT,
      enabled INTEGER NOT NULL,
      original_language TEXT NOT NULL,
      original_content TEXT NOT NULL,
      translations_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
  legacyDb
    .prepare(
      `INSERT INTO skills (id, name, name_en, description, description_en, source, source_badge, file_name, enabled, original_language, original_content, translations_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      'builtin-ieee-academic-writing',
      'Old IEEE Skill',
      null,
      'Old desc',
      null,
      'builtin',
      '内置自编示例',
      'old.md',
      0, // User had explicitly disabled it!
      'zh',
      '# old',
      '{}',
      '2026-01-01T00:00:00.000Z',
      '2026-01-02T00:00:00.000Z',
    );
  legacyDb
    .prepare(
      `INSERT INTO skills (id, name, name_en, description, description_en, source, source_badge, file_name, enabled, original_language, original_content, translations_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      'skill-user-keep-1',
      '我的课题组专属规范',
      null,
      '不可丢失的用户技能',
      null,
      'user',
      '用户导入',
      'lab.md',
      1,
      'zh',
      '# 我的课题组专属规范\n保留原文。',
      '{}',
      '2026-01-03T00:00:00.000Z',
      '2026-01-03T00:00:00.000Z',
    );
  legacyDb.close();

  const store = new SkillStore(tmp.dir);
  try {
    const all = store.list();
    // 5 upgraded built-ins + 1 preserved user skill = 6 total!
    assert.equal(all.length, 6);
    const ieee = store.get('builtin-ieee-academic-writing');
    assert.equal(ieee.enabled, false, 'Must preserve user disabled preference on existing builtin');
    const keptUser = store.get('skill-user-keep-1');
    assert.equal(keptUser.name, '我的课题组专属规范');
    assert.equal(keptUser.originalContent, '# 我的课题组专属规范\n保留原文。');
    assert.equal(keptUser.enabled, true);
  } finally {
    store.close();
    tmp.cleanup();
  }
});
