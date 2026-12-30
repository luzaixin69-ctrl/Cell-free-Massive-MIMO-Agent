import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync, mkdtempSync, rmSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {SkillStore} from './skills.ts';
import {
  BUILTIN_TRIGGERS,
  buildL1Block,
  buildSkillContext,
  executeLoadSkill,
  executeLoadSkillReference,
  handleForSkill,
  matchSkills,
  resolveSkillByHandle,
  scoreSkill,
  triggerSpecFor,
  AUTO_MATCH_THRESHOLD,
  L1_TOKEN_BUDGET,

} from './skill-loader.ts';
import {SKILL_REFERENCES} from './skill-references.ts';
import {estimateTokenCount} from './knowledge.ts';

function tempDir(prefix: string) {
  const parent = resolve(import.meta.dirname, '../data/ide-tests');
  mkdirSync(parent, {recursive: true});
  const dir = mkdtempSync(join(parent, prefix));
  return {dir, cleanup: () => rmSync(dir, {recursive: true, force: true})};
}

test('L1 catalogue for the five built-in skills stays within the 300-token budget', () => {
  const tmp = tempDir('skill-l1-');
  const store = new SkillStore(tmp.dir);
  try {
    const ctx = buildSkillContext(store.list(), {mode: 'auto', query: '', toolAvailable: true});
    assert.equal(ctx.l1.length, 5, 'five built-in skills contribute one L1 line each');
    assert.ok(
      ctx.l1Tokens <= L1_TOKEN_BUDGET,
      `L1 entries cost ${ctx.l1Tokens} tokens, budget is ${L1_TOKEN_BUDGET}`,
    );
    const block = buildL1Block(ctx.l1, true);
    assert.ok(
      estimateTokenCount(block) <= L1_TOKEN_BUDGET,
      `whole L1 block costs ${estimateTokenCount(block)} tokens`,
    );
    // Every L1 line must be trigger-shaped, not a feature blurb.
    for (const spec of BUILTIN_TRIGGERS) {
      assert.ok(/时用。$|时使用本技能。$/.test(spec.trigger), `trigger not trigger-shaped: ${spec.trigger}`);
      assert.ok(/^Use (when|for)\b/.test(spec.triggerEn), `English trigger not trigger-shaped: ${spec.triggerEn}`);
    }
  } finally {
    store.close();
    tmp.cleanup();
  }
});

test('every built-in SKILL body sits in the 2000-4000 token L2 window', () => {
  const tmp = tempDir('skill-size-');
  const store = new SkillStore(tmp.dir);
  try {
    for (const s of store.list()) {
      const zh = estimateTokenCount(s.translations.zh?.text || s.originalContent);
      assert.ok(zh >= 2000 && zh <= 4000, `${s.name} zh body is ${zh} tokens, expected 2000-4000`);
      const en = s.translations.en?.text;
      assert.ok(en && en.length > 3000, `${s.name} has no substantial English body`);
      // The English text must be independently written, not a transliteration marker dump.
      assert.ok(!/[\u4e00-\u9fff]/.test(en!.replace(/Björnson|Demir/g, '')), `${s.name} English body contains CJK`);
    }
  } finally {
    store.close();
    tmp.cleanup();
  }
});

test('automatic matching selects the right skill for representative tasks', () => {
  const tmp = tempDir('skill-match-');
  const store = new SkillStore(tmp.dir);
  try {
    const skills = store.list();
    const cases: Array<[string, string]> = [
      ['帮我润色这段英文摘要，注意冠词和时态', 'ieee-writing'],
      ['Please polish this paragraph and fix the article usage', 'ieee-writing'],
      ['检查一下我的 cell-free 系统模型假设，导频污染处理对不对', 'cellfree-check'],
      ['Audit the UatF bound and the LSFD weights in this manuscript', 'cellfree-check'],
      ['帮我写一份审稿回复，reviewer 说我们的 scalability 有问题', 'ieee-rebuttal'],
      ['Draft a response letter for this major revision', 'ieee-rebuttal'],
      ['这个公式在双栏里排不下，出现了 Overfull hbox 怎么办', 'latex-twocolumn'],
      ['How do I break this equation with IEEEeqnarray?', 'latex-twocolumn'],
      ['帮我写 Fig. 6 的仿真结果分析段落，解释高 SNR 为什么饱和', 'simulation-analysis'],
    ];
    for (const [query, expected] of cases) {
      const ranked = matchSkills(query, skills);
      assert.ok(ranked.length > 0, `no match at all for: ${query}`);
      assert.equal(ranked[0].handle, expected, `wrong top match for "${query}": got ${ranked[0].handle}`);
      assert.ok(ranked[0].score >= AUTO_MATCH_THRESHOLD, `score too low for "${query}"`);
    }
  } finally {
    store.close();
    tmp.cleanup();
  }
});

test('an unrelated task loads no SKILL body, so only the L1 catalogue is paid for', () => {
  const tmp = tempDir('skill-nomatch-');
  const store = new SkillStore(tmp.dir);
  try {
    const ctx = buildSkillContext(store.list(), {
      mode: 'auto',
      query: '帮我把这个 React 组件的状态提升到父级',
    });
    assert.equal(ctx.loaded.length, 0);
    assert.equal(ctx.totalTokens, ctx.l1Tokens);
    assert.ok(ctx.totalTokens <= L1_TOKEN_BUDGET);
    assert.ok(!ctx.promptBlock.includes('安全边界强制声明'));
  } finally {
    store.close();
    tmp.cleanup();
  }
});

test('auto mode respects the per-turn cap and reports what it skipped', () => {
  const tmp = tempDir('skill-cap-');
  const store = new SkillStore(tmp.dir);
  try {
    const query =
      '润色英文、检查 cell-free 导频污染假设、写审稿回复、修 Overfull hbox、再写仿真结果分析';
    const ctx = buildSkillContext(store.list(), {mode: 'auto', query, maxAutoSkills: 2});
    assert.equal(ctx.loaded.length, 2, 'cap honoured');
    assert.ok(ctx.skipped.length >= 2, 'the rest are reported as skipped, not silently dropped');
    for (const s of ctx.skipped) assert.match(s.reason, /上限|预算|已加载/);
    for (const e of ctx.loaded) {
      assert.equal(e.trigger, 'auto-match');
      assert.ok(e.tokens > 1000, 'a loaded body reports its real token cost');
      assert.ok((e.matched?.length ?? 0) > 0, 'a loaded body explains why it matched');
    }
  } finally {
    store.close();
    tmp.cleanup();
  }
});

test('manual mode ignores matching and injects only what the user forced on', () => {
  const tmp = tempDir('skill-manual-');
  const store = new SkillStore(tmp.dir);
  try {
    const rebuttal = store.list().find((s) => s.id === 'builtin-ieee-rebuttal-response')!;
    store.setEnabled(rebuttal.id, true);
    const ctx = buildSkillContext(store.list(), {
      mode: 'manual',
      query: '帮我润色这段英文摘要，注意冠词和时态',
    });
    assert.equal(ctx.loaded.length, 1);
    assert.equal(ctx.loaded[0].handle, 'ieee-rebuttal');
    assert.equal(ctx.loaded[0].trigger, 'manual-on');
    // Still catalogued at L1 so the model knows the writing skill exists.
    assert.ok(ctx.promptBlock.includes('ieee-writing'));
  } finally {
    store.close();
    tmp.cleanup();
  }
});

test('a forced-on skill also wins in automatic mode and is not double counted', () => {
  const tmp = tempDir('skill-both-');
  const store = new SkillStore(tmp.dir);
  try {
    store.setEnabled('builtin-ieee-academic-writing', true);
    const ctx = buildSkillContext(store.list(), {
      mode: 'auto',
      query: '帮我润色这段英文摘要，注意冠词和时态',
      maxAutoSkills: 2,
    });
    const writing = ctx.loaded.filter((e) => e.handle === 'ieee-writing');
    assert.equal(writing.length, 1, 'loaded exactly once');
    assert.equal(writing[0].trigger, 'manual-on');
  } finally {
    store.close();
    tmp.cleanup();
  }
});

test('the same SKILL is not injected twice within one conversation turn', () => {
  const tmp = tempDir('skill-dedupe-');
  const store = new SkillStore(tmp.dir);
  try {
    const query = '帮我润色这段英文摘要，注意冠词和时态';
    const first = store.buildAgentSkillsPromptBlock(query, {conversationKey: 'p1'});
    assert.equal(first.loaded.length, 1);
    const firstTokens = first.totalTokens;

    // Second pass in the same turn: the body is already in context.
    const again = store.buildAgentSkillsPromptBlock(query, {
      conversationKey: 'p1',
      alreadyLoaded: ['builtin-ieee-academic-writing'],
    });
    assert.equal(again.loaded.length, 0);
    assert.equal(again.totalTokens, again.l1Tokens);
    assert.ok(again.skipped.some((s) => /已加载/.test(s.reason)));
    assert.ok(firstTokens > again.totalTokens);

    // A new turn resets the window.
    const nextTurn = store.buildAgentSkillsPromptBlock(query, {conversationKey: 'p1'});
    assert.equal(nextTurn.loaded.length, 1);
  } finally {
    store.close();
    tmp.cleanup();
  }
});

test('load_skill resolves handles, ids and names, and refuses unknown ones', () => {
  const tmp = tempDir('skill-tool-');
  const store = new SkillStore(tmp.dir);
  try {
    const skills = store.list();
    assert.equal(resolveSkillByHandle(skills, 'latex-twocolumn')?.id, 'builtin-latex-math-typesetting');
    assert.equal(
      resolveSkillByHandle(skills, 'builtin-simulation-results-analysis')?.id,
      'builtin-simulation-results-analysis',
    );
    assert.equal(resolveSkillByHandle(skills, 'IEEE 审稿回复（Rebuttal）')?.id, 'builtin-ieee-rebuttal-response');
    assert.equal(resolveSkillByHandle(skills, 'nope'), undefined);

    const loaded = executeLoadSkill(skills, 'cellfree-check');
    assert.equal(loaded.handle, 'cellfree-check');
    assert.ok(loaded.tokens > 2000);
    assert.ok(loaded.text.includes('导频污染'));
    // The body must advertise its L3 documents without inlining them.
    assert.ok(loaded.text.includes('cellfree-notation'));
    assert.ok(!loaded.text.includes('## 7. 单位'), 'L3 content must not be inlined into L2');

    assert.throws(() => executeLoadSkill(skills, 'does-not-exist'), /未找到 SKILL/);

    const repeat = executeLoadSkill(skills, 'cellfree-check', {
      alreadyLoaded: ['builtin-cell-free-self-check'],
    });
    assert.equal(repeat.tokens, 0);
    assert.ok(repeat.alreadyLoaded);
  } finally {
    store.close();
    tmp.cleanup();
  }
});

test('L3 references load only on request and never ride along with L2', () => {
  const tmp = tempDir('skill-l3-');
  const store = new SkillStore(tmp.dir);
  try {
    const ctx = buildSkillContext(store.list(), {
      mode: 'auto',
      query: '帮我润色这段英文摘要，注意冠词和时态',
    });
    assert.ok(ctx.promptBlock.includes('ieee-journal-abbrev'), 'the pointer is present');
    assert.ok(
      !ctx.promptBlock.includes('IEEE Trans. Cogn. Commun. Netw.'),
      'but the table itself is not injected',
    );

    const ref = executeLoadSkillReference('ieee-journal-abbrev');
    assert.equal(ref.level, 'L3');
    assert.ok(ref.tokens > 800);
    assert.ok(ref.text.includes('IEEE Trans. Wireless Commun.'));
    assert.throws(() => executeLoadSkillReference('nope'), /未找到参考资料/);

    const repeat = executeLoadSkillReference('ieee-journal-abbrev', {
      alreadyLoaded: ['ref:ieee-journal-abbrev'],
    });
    assert.equal(repeat.tokens, 0);

    for (const doc of SKILL_REFERENCES) {
      assert.ok(doc.summary.length > 10, `${doc.id} needs a usable summary`);
      assert.ok(doc.skillIds.length > 0, `${doc.id} must belong to a skill`);
    }
  } finally {
    store.close();
    tmp.cleanup();
  }
});

test('user-imported skills get a derived handle and trigger spec', () => {
  const tmp = tempDir('skill-user-');
  const store = new SkillStore(tmp.dir);
  try {
    const created = store.create({
      content: '# Lab Style Guide\n\nAlways cite the group template.',
      fileName: 'Lab Style Guide.SKILL.md',
      description: '当用户要套用课题组模板时使用本技能。',
      tags: ['课题组模板', 'lab-template'],
      enabled: false,
    });
    const spec = triggerSpecFor(store.get(created.id));
    assert.equal(spec.handle, 'lab-style-guide');
    assert.equal(handleForSkill(store.get(created.id)), 'lab-style-guide');
    assert.equal(spec.trigger, '当用户要套用课题组模板时使用本技能。');
    const scored = scoreSkill('请套用课题组模板改写', spec);
    assert.ok(scored.score >= AUTO_MATCH_THRESHOLD);

    const ctx = buildSkillContext(store.list(), {mode: 'auto', query: '请套用课题组模板改写'});
    assert.ok(ctx.loaded.some((e) => e.handle === 'lab-style-guide'));
  } finally {
    store.close();
    tmp.cleanup();
  }
});

test('token accounting adds up and is reported per skill', () => {
  const tmp = tempDir('skill-tokens-');
  const store = new SkillStore(tmp.dir);
  try {
    const ctx = buildSkillContext(store.list(), {
      mode: 'auto',
      query: '检查 cell-free 的 UatF 界和 LSFD 权重，并润色结论段英文',
      maxAutoSkills: 2,
    });
    const sum = ctx.loaded.reduce((a, e) => a + e.tokens, 0);
    assert.equal(ctx.totalTokens, ctx.l1Tokens + sum);
    assert.ok(ctx.loaded.length >= 1);
    for (const e of ctx.loaded) assert.ok(Number.isInteger(e.tokens) && e.tokens > 0);
  } finally {
    store.close();
    tmp.cleanup();
  }
});

test('the auto token budget stops runaway injection', () => {
  const tmp = tempDir('skill-budget-');
  const store = new SkillStore(tmp.dir);
  try {
    const ctx = buildSkillContext(store.list(), {
      mode: 'auto',
      query: '润色英文、检查 cell-free 假设、写审稿回复、修 Overfull、写仿真分析',
      maxAutoSkills: 5,
      autoTokenBudget: 3200,
    });
    assert.ok(ctx.loaded.reduce((a, e) => a + e.tokens, 0) <= 3200);
    assert.ok(ctx.skipped.some((s) => /预算/.test(s.reason)));
  } finally {
    store.close();
    tmp.cleanup();
  }
});

test('loader settings persist and clamp out-of-range values', () => {
  const tmp = tempDir('skill-settings-');
  const store = new SkillStore(tmp.dir);
  try {
    assert.deepEqual(store.getLoaderSettings(), {
      mode: 'auto',
      maxAutoSkills: 2,
      promptLang: 'original',
    });
    store.updateLoaderSettings({mode: 'manual', maxAutoSkills: 99, promptLang: 'en'});
    assert.deepEqual(store.getLoaderSettings(), {
      mode: 'manual',
      maxAutoSkills: 5,
      promptLang: 'en',
    });
    store.close();
    const reopened = new SkillStore(tmp.dir);
    try {
      assert.equal(reopened.getLoaderSettings().mode, 'manual');
      assert.equal(reopened.getLoaderSettings().promptLang, 'en');
      // promptLang=en must inject the English body.
      const ctx = reopened.buildAgentSkillsPromptBlock('polish this abstract, fix article usage');
      assert.ok(ctx.promptBlock.includes('IEEE 学术写作与润色') === false);
    } finally {
      reopened.close();
    }
  } finally {
    tmp.cleanup();
  }
});

test('catalogue exposes handles, triggers, per-skill token costs and L3 pointers', () => {
  const tmp = tempDir('skill-cat-');
  const store = new SkillStore(tmp.dir);
  try {
    const cat = store.catalogue();
    assert.equal(cat.length, 5);
    const writing = cat.find((c) => c.handle === 'ieee-writing')!;
    assert.ok(writing.l1Tokens > 0 && writing.l1Tokens < 80);
    assert.ok(writing.estimatedTokens > 2000);
    assert.equal(writing.references.length, 2);
    assert.ok(writing.references.every((r) => r.tokens > 500));
  } finally {
    store.close();
    tmp.cleanup();
  }
});

test('HTTP routes: /skills/loader is matched before the generic /skills/:id route', async () => {
  const tmp = tempDir('skill-http-');
  const projectRoot = join(tmp.dir, 'project');
  mkdirSync(projectRoot, {recursive: true});
  const {createIde} = await import('./ide.ts');
  const express = (await import('express')).default;
  const ide = createIde(join(tmp.dir, 'state'), projectRoot, undefined, undefined, undefined, {
    researchDataDir: join(tmp.dir, 'research'),
  });
  const app = express();
  app.use(express.json());
  app.use('/api/ide', ide.router);
  const server = await new Promise<any>((res) => {
    const s = app.listen(0, '127.0.0.1', () => res(s));
  });
  const port = (server.address() as {port: number}).port;
  const base = `http://127.0.0.1:${port}/api/ide`;
  const json = async (path: string, init?: RequestInit) => {
    const r = await fetch(base + path, init);
    return {status: r.status, body: await r.json()};
  };
  const post = (path: string, body: unknown) => ({
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(body),
  });

  try {
    const loader = await json('/skills/loader');
    assert.equal(loader.status, 200);
    assert.equal(loader.body.settings.mode, 'auto');
    assert.equal(loader.body.catalogue.length, 5);
    assert.deepEqual(
      loader.body.tools.map((t: {name: string}) => t.name),
      ['load_skill', 'load_skill_reference'],
    );

    // Regression: PUT /skills/loader must not be swallowed by PUT /skills/:id.
    const put = await json('/skills/loader', {
      method: 'PUT',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({mode: 'manual', maxAutoSkills: 1, promptLang: 'original'}),
    });
    assert.equal(put.status, 200, JSON.stringify(put.body));
    assert.equal(put.body.settings.mode, 'manual');
    assert.equal(put.body.settings.maxAutoSkills, 1);
    await json('/skills/loader', {
      method: 'PUT',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({mode: 'auto', maxAutoSkills: 2, promptLang: 'original'}),
    });

    const preview = await json(
      '/skills/preview',
      post('/skills/preview', {query: '帮我润色这段英文摘要，注意冠词和时态'}),
    );
    assert.equal(preview.status, 200);
    assert.equal(preview.body.loaded.length, 1);
    assert.equal(preview.body.loaded[0].handle, 'ieee-writing');
    assert.ok(preview.body.totalTokens > preview.body.l1Tokens);

    const loaded = await json(
      '/skills/load',
      post('/skills/load', {name: 'cellfree-check', projectId: 'http-test'}),
    );
    assert.equal(loaded.status, 200);
    assert.ok(loaded.body.tokens > 2000);
    const again = await json(
      '/skills/load',
      post('/skills/load', {name: 'cellfree-check', projectId: 'http-test'}),
    );
    assert.equal(again.body.tokens, 0);
    assert.equal(again.body.alreadyLoaded, true);

    const bad = await json('/skills/load', post('/skills/load', {name: 'nope'}));
    assert.equal(bad.status, 404);
    assert.match(bad.body.error, /未找到 SKILL/);

    const ref = await json(
      '/skills/load-reference',
      post('/skills/load-reference', {referenceId: 'cellfree-notation'}),
    );
    assert.equal(ref.status, 200);
    assert.equal(ref.body.level, 'L3');

    // Literature search stays off until the user opts in.
    const lit = await json('/literature/settings');
    assert.equal(lit.body.settings.enabled, false);
    const blocked = await json(
      '/literature/search',
      post('/literature/search', {query: 'cell-free'}),
    );
    assert.equal(blocked.status, 403);
    assert.match(blocked.body.error, /显式开启/);

    // Export runs through HTTP and returns base64 bytes for a browser download.
    const exported = await json(
      '/export',
      post('/export', {title: '体检报告', markdown: '# 标题\n\n正文 $x^2$', format: 'md'}),
    );
    assert.equal(exported.status, 200);
    assert.match(exported.body.fileName, /^体检报告_\d{8}-\d{6}\.md$/);
    assert.ok(Buffer.from(exported.body.base64, 'base64').toString('utf8').includes('正文'));

    const badFormat = await json('/export', post('/export', {title: 't', markdown: 'x', format: 'rtf'}));
    assert.equal(badFormat.status, 400);
  } finally {
    await new Promise<void>((res) => server.close(() => res()));
    ide.close();
    tmp.cleanup();
  }
});

test('a turn emits a skill-context event carrying the per-skill token cost', async () => {
  const tmp = tempDir('skill-event-');
  const projectRoot = join(tmp.dir, 'project');
  mkdirSync(projectRoot, {recursive: true});
  const {createIde} = await import('./ide.ts');
  const ide = createIde(join(tmp.dir, 'state'), projectRoot, undefined, undefined, undefined, {
    researchDataDir: join(tmp.dir, 'research'),
  });
  try {
    const before = ide.hub.history.length;
    const ctx = ide.researchContext.buildTurnContext(
      '帮我润色这段英文摘要，注意冠词和时态',
      'proj-1',
    );
    assert.ok(ctx.skillsBlock.includes('ieee-writing'));
    assert.ok(ctx.skillsBlock.includes('安全边界强制声明'), 'the L2 body carries the safety notice');
    assert.deepEqual(ctx.enabledSkills.map((s) => s.name), ['IEEE 学术写作与润色']);

    const emitted = ide.hub.history.slice(before).filter((e) => e.type === 'skill-context');
    assert.equal(emitted.length, 1);
    const event = emitted[0] as any;
    assert.equal(event.projectId, 'proj-1');
    assert.equal(event.mode, 'auto');
    assert.ok(event.l1Tokens > 0 && event.l1Tokens <= L1_TOKEN_BUDGET);
    assert.equal(event.loaded.length, 1);
    assert.equal(event.loaded[0].handle, 'ieee-writing');
    assert.ok(event.loaded[0].tokens > 2000, 'the UI is told exactly what this skill cost');
    assert.equal(event.totalTokens, event.l1Tokens + event.loaded[0].tokens);
    assert.ok(String(event.query).includes('润色'));

    // An unrelated turn still reports, so the user can see nothing was loaded.
    const plain = ide.researchContext.buildTurnContext('把组件状态提升到父级', 'proj-1');
    const second = ide.hub.history.filter((e) => e.type === 'skill-context').at(-1) as any;
    assert.equal(second.loaded.length, 0);
    assert.equal(second.totalTokens, second.l1Tokens);
    assert.ok(!plain.skillsBlock.includes('安全边界强制声明'));
  } finally {
    ide.close();
    tmp.cleanup();
  }
});
