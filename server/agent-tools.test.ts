import {test} from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type {AddressInfo} from 'node:net';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import {join, resolve} from 'node:path';
import express from 'express';
import {createIde} from './ide.ts';
import {ModelSettingsStore} from './llm-settings.ts';
import {
  executeListDirectory,
  executeReadFile,
  executeSearchFiles,
  prepareEditFile,
  prepareWriteFile,
} from './local-tools.ts';

function makeTempFixture(prefix: string) {
  const parent = resolve(import.meta.dirname, '../data/ide-tests');
  mkdirSync(parent, {recursive: true});
  const dir = mkdtempSync(join(parent, prefix));
  const projectRoot = join(dir, 'project');
  const outsideDir = join(dir, 'outside');
  const stateDir = join(dir, 'state');
  mkdirSync(projectRoot, {recursive: true});
  mkdirSync(join(projectRoot, 'src'), {recursive: true});
  mkdirSync(join(projectRoot, 'node_modules', 'pkg'), {recursive: true});
  mkdirSync(outsideDir, {recursive: true});
  mkdirSync(stateDir, {recursive: true});

  writeFileSync(join(projectRoot, 'Main_Document.tex'), '\\section{Introduction}\nBeta = 1.0\n', 'utf8');
  writeFileSync(join(projectRoot, 'src', 'sim.py'), 'def run():\n    snr_db = 10\n    return snr_db\n', 'utf8');
  writeFileSync(join(projectRoot, 'node_modules', 'pkg', 'index.js'), 'module.exports = "skip";\n', 'utf8');
  writeFileSync(join(projectRoot, '.env'), 'SECRET_KEY=fixture-only\n', 'utf8');
  writeFileSync(join(outsideDir, 'secret.txt'), 'OUTSIDE_PROJECT_DATA\n', 'utf8');

  return {
    dir,
    projectRoot,
    outsideDir,
    stateDir,
    cleanup: () => rmSync(dir, {recursive: true, force: true}),
  };
}

async function startMockOpenAiServer(
  handler: (body: any, req: http.IncomingMessage, res: http.ServerResponse) => void,
) {
  const requests: any[] = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk.toString('utf8');
    });
    req.on('end', () => {
      let parsed: any = {};
      try {
        parsed = raw ? JSON.parse(raw) : {};
      } catch {
        parsed = {};
      }
      requests.push(parsed);
      handler(parsed, req, res);
    });
  });
  await new Promise<void>((res) => server.listen(0, '127.0.0.1', () => res()));
  const port = (server.address() as AddressInfo).port;
  return {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    requests,
    close: () => new Promise<void>((res) => server.close(() => res())),
  };
}

async function waitFor<T>(fn: () => T | Promise<T>, timeoutMs = 8000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const val = await fn();
    if (val) return val;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw Error('waitFor timed out');
}

test('local tools enforce project boundaries, skip node_modules/.env/symlinks, and reject traversal', () => {
  const f = makeTempFixture('tools-bounds-');
  try {
    symlinkSync(f.outsideDir, join(f.projectRoot, 'escape-link'), 'junction');

    const listed = executeListDirectory(f.projectRoot, {maxDepth: 3});
    assert.ok(listed.output.includes('Main_Document.tex'));
    assert.ok(listed.output.includes('sim.py'));
    assert.ok(!listed.output.includes('node_modules'));
    assert.ok(!listed.output.includes('.env'));
    assert.ok(listed.output.includes('符号链接，已跳过'));

    const readRes = executeReadFile(f.projectRoot, {path: './src/sim.py', startLine: 1, endLine: 2});
    assert.match(readRes.output, /1 \| def run\(\):/);
    assert.match(readRes.output, /2 \|     snr_db = 10/);
    assert.equal(readRes.endLine, 2);

    const searchRes = executeSearchFiles(f.projectRoot, {query: 'snr_db'});
    assert.equal(searchRes.matchCount, 2);
    assert.ok(!searchRes.output.includes('node_modules'));

    // Traversal, hidden files, absolute outside paths, and junctions must throw
    for (const badPath of [
      '../outside/secret.txt',
      '.env',
      'escape-link/secret.txt',
      join(f.outsideDir, 'secret.txt'),
    ]) {
      assert.throws(() => executeReadFile(f.projectRoot, {path: badPath}));
      assert.throws(() => prepareWriteFile(f.projectRoot, {path: badPath, content: 'hack'}));
    }
    assert.throws(() =>
      prepareEditFile(f.projectRoot, {
        path: '../outside/secret.txt',
        oldText: 'OUTSIDE',
        newText: 'HACKED',
      }),
    );
  } finally {
    f.cleanup();
  }
});

test('multi-round streaming tool_calls (including missing-index LiteLLM chunks), workspace-write approval accept & decline, and read-only blocking', async () => {
  const f = makeTempFixture('agent-loop-');
  let round = 0;

  const mock = await startMockOpenAiServer((body, _req, res) => {
    const messages: any[] = body.messages || [];
    const lastMsg = messages.at(-1);

    // Scenario A: workspace-write full multi-round loop (list -> read -> edit -> summary)
    if (body.model === 'mock-stream-agent') {
      res.writeHead(200, {'Content-Type': 'text/event-stream; charset=utf-8'});
      if (lastMsg?.role === 'user') {
        round = 1;
        // Split tool_calls delta WITHOUT index (common LiteLLM proxy quirk)
        res.write(
          `data: ${JSON.stringify({
            choices: [{delta: {tool_calls: [{id: 'call_list_1', type: 'function', function: {name: 'list_directory', arguments: '{"max'}}]}}],
          })}\n\n`,
        );
        res.write(
          `data: ${JSON.stringify({
            choices: [{delta: {tool_calls: [{function: {arguments: 'Depth":2}'}}]}, finish_reason: 'tool_calls'}],
          })}\n\n`,
        );
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }
      if (lastMsg?.role === 'tool' && lastMsg.name === 'list_directory') {
        round = 2;
        res.write(
          `data: ${JSON.stringify({
            choices: [{delta: {tool_calls: [{index: 0, id: 'call_read_2', type: 'function', function: {name: 'read_', arguments: '{"path":"Main_'}}]}}],
          })}\n\n`,
        );
        res.write(
          `data: ${JSON.stringify({
            choices: [{delta: {tool_calls: [{index: 0, function: {name: 'file', arguments: 'Document.tex"}'}}]}, finish_reason: 'tool_calls'}],
          })}\n\n`,
        );
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }
      if (lastMsg?.role === 'tool' && lastMsg.name === 'read_file') {
        round = 3;
        res.write(
          `data: ${JSON.stringify({
            choices: [
              {
                delta: {
                  tool_calls: [
                    {
                      index: 0,
                      id: 'call_edit_3',
                      type: 'function',
                      function: {
                        name: 'edit_file',
                        arguments: JSON.stringify({
                          path: 'Main_Document.tex',
                          oldText: 'Beta = 1.0',
                          newText: 'Beta = 2.5',
                        }),
                      },
                    },
                  ],
                },
                finish_reason: 'tool_calls',
              },
            ],
          })}\n\n`,
        );
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }
      round = 4;
      const summary = String(lastMsg?.content || '').includes('已拒绝')
        ? '收到，你已拒绝修改 Main_Document.tex，文件保持原样。'
        : String(lastMsg?.content || '').includes('只读模式')
          ? '当前处于只读模式，请在界面切换到「允许写入」后再修改 Main_Document.tex。'
          : '已完成目录检查、读取并成功将 Beta 更新为 2.5。';
      res.write(`data: ${JSON.stringify({choices: [{delta: {content: summary}, finish_reason: 'stop'}]})}\n\n`);
      res.write('data: [DONE]\n\n');
      res.end();
      return;
    }

    res.writeHead(400, {'Content-Type': 'application/json'});
    res.end(JSON.stringify({error: {message: 'Unexpected model'}}));
  });

  const settings = new ModelSettingsStore(f.stateDir, () => undefined);
  settings.update({
    mode: 'openai-compatible',
    presetId: 'custom',
    baseUrl: mock.baseUrl,
    apiKey: 'sk-mock-local-agent-test',
    model: 'mock-stream-agent',
  });

  const ide = createIde(join(f.stateDir, 'ide'), f.projectRoot, undefined, settings);
  const app = express();
  app.use(express.json());
  app.use('/api/ide', ide.router);
  const httpServer = await new Promise<ReturnType<typeof app.listen>>((res) => {
    const s = app.listen(0, '127.0.0.1', () => res(s));
  });
  const port = (httpServer.address() as AddressInfo).port;
  const base = `http://127.0.0.1:${port}/api/ide`;

  try {
    const proj = await fetch(`${base}/projects`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({root: f.projectRoot}),
    }).then((r) => r.json());

    // 1) read-only mode: allows list_directory & read_file, blocks edit_file without touching disk
    const roSession = await fetch(`${base}/sessions`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({projectId: proj.id, permission: 'read-only'}),
    }).then((r) => r.json());

    await fetch(`${base}/sessions/${roSession.id}/run`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({text: '检查目录并把 Beta 改成 2.5'}),
    });

    const roDone = await waitFor(async () => {
      const s = await fetch(`${base}/sessions/${roSession.id}`).then((r) => r.json());
      return s.status === 'idle' && s.events.some((e: any) => e.type === 'turn-completed') ? s : null;
    });
    assert.equal(readFileSync(join(f.projectRoot, 'Main_Document.tex'), 'utf8'), '\\section{Introduction}\nBeta = 1.0\n');
    assert.ok(roDone.events.some((e: any) => e.type === 'agent-item' && e.item?.toolName === 'edit_file' && e.item?.status === 'blocked'));
    assert.equal(roDone.events.some((e: any) => e.type === 'approval'), false);

    // 2) Switch same session to workspace-write via PUT /sessions/:id/permission, then DECLINE edit
    const switched = await fetch(`${base}/sessions/${roSession.id}/permission`, {
      method: 'PUT',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({permission: 'workspace-write'}),
    }).then((r) => r.json());
    assert.equal(switched.permission, 'workspace-write');

    await fetch(`${base}/sessions/${roSession.id}/run`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({text: '再次修改 Beta 为 2.5'}),
    });

    const pendingDecline = await waitFor(async () => {
      const s = await fetch(`${base}/sessions/${roSession.id}`).then((r) => r.json());
      return s.approvals?.[0] || null;
    });
    assert.equal(pendingDecline.details.path, 'Main_Document.tex');
    assert.match(pendingDecline.details.changes[0].diff, /-Beta = 1\.0/);
    assert.match(pendingDecline.details.changes[0].diff, /\+Beta = 2\.5/);
    // Before decision, file MUST remain untouched
    assert.equal(readFileSync(join(f.projectRoot, 'Main_Document.tex'), 'utf8'), '\\section{Introduction}\nBeta = 1.0\n');

    await fetch(`${base}/approvals/${pendingDecline.id}`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({decision: 'decline'}),
    });

    await waitFor(async () => {
      const s = await fetch(`${base}/sessions/${roSession.id}`).then((r) => r.json());
      return s.status === 'idle' && s.events.filter((e: any) => e.type === 'turn-completed').length >= 2 ? s : null;
    });
    // Declined -> disk still unchanged
    assert.equal(readFileSync(join(f.projectRoot, 'Main_Document.tex'), 'utf8'), '\\section{Introduction}\nBeta = 1.0\n');

    // 3) Run again and ACCEPT approval -> disk file is updated and file-saved event emitted
    const savedEvents: any[] = [];
    const origEmit = ide.hub.emit.bind(ide.hub);
    ide.hub.emit = ((ev: any) => {
      if (ev.type === 'file-saved') savedEvents.push(ev);
      return origEmit(ev);
    }) as typeof ide.hub.emit;

    await fetch(`${base}/sessions/${roSession.id}/run`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({text: '请执行修改并等待我批准'}),
    });

    const pendingAccept = await waitFor(async () => {
      const s = await fetch(`${base}/sessions/${roSession.id}`).then((r) => r.json());
      return s.approvals?.[0] || null;
    });
    await fetch(`${base}/approvals/${pendingAccept.id}`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({decision: 'accept'}),
    });

    const acceptedSession = await waitFor(async () => {
      const s = await fetch(`${base}/sessions/${roSession.id}`).then((r) => r.json());
      return s.status === 'idle' && s.events.filter((e: any) => e.type === 'turn-completed').length >= 3 ? s : null;
    });

    assert.equal(round, 4);
    assert.equal(readFileSync(join(f.projectRoot, 'Main_Document.tex'), 'utf8'), '\\section{Introduction}\nBeta = 2.5\n');
    assert.ok(savedEvents.some((e) => e.path === 'Main_Document.tex' && e.source === 'agent'));
    const lastAgentMsg = [...acceptedSession.events]
      .reverse()
      .find((e: any) => e.type === 'agent-item' && e.item?.type === 'agentMessage');
    assert.match(lastAgentMsg.item.text, /2\.5/);
  } finally {
    ide.close();
    await new Promise<void>((res) => httpServer.close(() => res()));
    await mock.close();
    f.cleanup();
  }
});

test('non-streaming JSON tool_calls, run_command approval, cancel during pending approval, and HTTP 400 tools-unsupported fallback', async () => {
  const f = makeTempFixture('agent-nonstream-');

  const mock = await startMockOpenAiServer((body, _req, res) => {
    const messages: any[] = body.messages || [];
    const lastMsg = messages.at(-1);

    if (body.model === 'mock-no-tools-400') {
      if (Array.isArray(body.tools) && body.tools.length > 0) {
        res.writeHead(400, {'Content-Type': 'application/json'});
        res.end(JSON.stringify({error: {message: 'This model does not support tools'}}));
        return;
      }
      res.writeHead(200, {'Content-Type': 'application/json'});
      res.end(
        JSON.stringify({
          choices: [{message: {role: 'assistant', content: '纯文本降级回复正常。'}, finish_reason: 'stop'}],
        }),
      );
      return;
    }

    if (body.model === 'mock-nonstream-cmd') {
      res.writeHead(200, {'Content-Type': 'application/json'});
      if (lastMsg?.role === 'user') {
        res.end(
          JSON.stringify({
            choices: [
              {
                message: {
                  role: 'assistant',
                  content: null,
                  tool_calls: [
                    {
                      id: 'call_search_1',
                      type: 'function',
                      function: {name: 'search_files', arguments: JSON.stringify({query: 'snr_db'})},
                    },
                  ],
                },
                finish_reason: 'tool_calls',
              },
            ],
          }),
        );
        return;
      }
      if (lastMsg?.role === 'tool' && lastMsg.name === 'search_files') {
        res.end(
          JSON.stringify({
            choices: [
              {
                message: {
                  role: 'assistant',
                  content: null,
                  tool_calls: [
                    {
                      id: 'call_cmd_2',
                      type: 'function',
                      function: {name: 'run_command', arguments: JSON.stringify({command: 'Write-Output "HELLO_AGENT_CMD"'})},
                    },
                  ],
                },
                finish_reason: 'tool_calls',
              },
            ],
          }),
        );
        return;
      }
      res.end(
        JSON.stringify({
          choices: [
            {
              message: {
                role: 'assistant',
                content: `命令输出摘要：${String(lastMsg?.content || '').trim()}`,
              },
              finish_reason: 'stop',
            },
          ],
        }),
      );
      return;
    }

    res.writeHead(500, {'Content-Type': 'application/json'});
    res.end(JSON.stringify({error: {message: 'unknown model'}}));
  });

  const settings = new ModelSettingsStore(f.stateDir, () => undefined);
  settings.update({
    mode: 'openai-compatible',
    presetId: 'custom',
    baseUrl: mock.baseUrl,
    apiKey: 'sk-mock-nonstream-key',
    model: 'mock-nonstream-cmd',
  });

  const ide = createIde(join(f.stateDir, 'ide'), f.projectRoot, undefined, settings);
  const app = express();
  app.use(express.json());
  app.use('/api/ide', ide.router);
  const httpServer = await new Promise<ReturnType<typeof app.listen>>((res) => {
    const s = app.listen(0, '127.0.0.1', () => res(s));
  });
  const port = (httpServer.address() as AddressInfo).port;
  const base = `http://127.0.0.1:${port}/api/ide`;

  try {
    const proj = await fetch(`${base}/projects`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({root: f.projectRoot}),
    }).then((r) => r.json());

    // 1) Non-streaming JSON tool_calls + run_command approval accept
    const session = await fetch(`${base}/sessions`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({projectId: proj.id, permission: 'workspace-write'}),
    }).then((r) => r.json());

    await fetch(`${base}/sessions/${session.id}/run`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({text: '搜索 snr_db 并打印测试输出'}),
    });

    const cmdApproval = await waitFor(async () => {
      const s = await fetch(`${base}/sessions/${session.id}`).then((r) => r.json());
      return s.approvals?.[0] || null;
    });
    assert.equal(cmdApproval.details.command, 'Write-Output "HELLO_AGENT_CMD"');
    await fetch(`${base}/approvals/${cmdApproval.id}`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({decision: 'accept'}),
    });

    const cmdDone = await waitFor(async () => {
      const s = await fetch(`${base}/sessions/${session.id}`).then((r) => r.json());
      return s.status === 'idle' && s.events.some((e: any) => e.type === 'turn-completed') ? s : null;
    });
    const finalMsg = [...cmdDone.events]
      .reverse()
      .find((e: any) => e.type === 'agent-item' && e.item?.type === 'agentMessage');
    assert.match(finalMsg.item.text, /HELLO_AGENT_CMD/);

    // 2) Cancel mid-approval cleanly interrupts the loop
    const cancelSession = await fetch(`${base}/sessions`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({projectId: proj.id, permission: 'workspace-write'}),
    }).then((r) => r.json());
    await fetch(`${base}/sessions/${cancelSession.id}/run`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({text: '准备执行然后中途取消'}),
    });
    await waitFor(async () => {
      const s = await fetch(`${base}/sessions/${cancelSession.id}`).then((r) => r.json());
      return s.approvals?.[0] || null;
    });
    const busyDelete = await fetch(`${base}/sessions/${cancelSession.id}?projectId=${proj.id}`, {method: 'DELETE'});
    assert.equal(busyDelete.status, 409);
    assert.match((await busyDelete.json()).error, /请先停止/);
    await fetch(`${base}/sessions/${cancelSession.id}/cancel`, {method: 'POST'});
    const canceled = await waitFor(async () => {
      const s = await fetch(`${base}/sessions/${cancelSession.id}`).then((r) => r.json());
      return s.status === 'idle' && s.events.some((e: any) => e.type === 'turn-completed') ? s : null;
    });
    assert.equal(canceled.approvals.length, 0);
    assert.ok(canceled.events.some((e: any) => e.type === 'turn-completed' && e.status === 'interrupted'));

    // 3) Model returning HTTP 400 tools unsupported degrades gracefully with clear Chinese status
    settings.update({model: 'mock-no-tools-400'});
    const noToolsSession = await fetch(`${base}/sessions`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({projectId: proj.id, permission: 'read-only'}),
    }).then((r) => r.json());
    await fetch(`${base}/sessions/${noToolsSession.id}/run`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({text: '你好'}),
    });
    const degraded = await waitFor(async () => {
      const s = await fetch(`${base}/sessions/${noToolsSession.id}`).then((r) => r.json());
      return s.status === 'idle' && s.events.some((e: any) => e.type === 'turn-completed') ? s : null;
    });
    assert.ok(
      degraded.events.some(
        (e: any) => e.type === 'agent-status' && /不支持工具调用/.test(String(e.message || '')),
      ),
    );
    assert.ok(
      degraded.events.some(
        (e: any) =>
          e.type === 'agent-item' &&
          e.item?.type === 'agentMessage' &&
          String(e.item.text).includes('纯文本降级回复正常'),
      ),
    );

    // 4) API Key URL foolproof check
    assert.throws(
      () => settings.update({apiKey: 'https://my-proxy.example.com/v1'}),
      /Base URL/,
    );
    const badKeyTest = await settings.testOpenAiCompatible({
      baseUrl: mock.baseUrl,
      model: 'mock-nonstream-cmd',
      apiKey: 'http://127.0.0.1:4000/v1',
    });
    assert.equal(badKeyTest.ok, false);
    assert.match(badKeyTest.message, /Base URL/);
    assert.equal(existsSync(join(f.outsideDir, 'secret.txt')), true);
  } finally {
    ide.close();
    await new Promise<void>((res) => httpServer.close(() => res()));
    await mock.close();
    f.cleanup();
  }
});

test('live SSE streaming delivers incremental chunks with anti-buffering headers and monotonic IDs across restarts', async () => {
  const f = makeTempFixture('sse-stream-');
  const mock = await startMockOpenAiServer((_body, _req, res) => {
    // Deliberately omit text/event-stream Content-Type (mimicking some LiteLLM/proxy setups)
    // and split multi-byte UTF-8 Chinese characters across TCP chunks to verify incremental decoding.
    res.writeHead(200, {'Content-Type': 'text/plain; charset=utf-8'});
    const frames = [
      'data: ' + JSON.stringify({choices: [{delta: {content: '第一段：信道估计 '}}]}) + '\n\n',
      'data: ' + JSON.stringify({choices: [{delta: {content: '$\\hat{\\mathbf{h}}_{kl}$ '}}]}) + '\n\n',
      'data: ' + JSON.stringify({choices: [{delta: {content: '推导完成。'}, finish_reason: 'stop'}]}) + '\n\n',
      'data: [DONE]\n\n',
    ];
    let idx = 0;
    const sendNext = () => {
      if (idx >= frames.length) {
        res.end();
        return;
      }
      const buf = Buffer.from(frames[idx++], 'utf8');
      // Split first frame right in the middle of a multi-byte UTF-8 character
      if (idx === 1 && buf.length > 10) {
        const splitAt = buf.indexOf(0xe7) + 1;
        res.write(buf.subarray(0, splitAt));
        setTimeout(() => {
          res.write(buf.subarray(splitAt));
          setTimeout(sendNext, 80);
        }, 30);
      } else {
        res.write(buf);
        setTimeout(sendNext, 80);
      }
    };
    sendNext();
  });

  const settings = new ModelSettingsStore(f.stateDir, () => undefined);
  settings.update({
    mode: 'openai-compatible',
    presetId: 'custom',
    baseUrl: mock.baseUrl,
    apiKey: 'sk-stream-test',
    model: 'mock-stream-model',
  });

  // Pre-seed a persisted session with legacy IDs (simulating server restart)
  const ideDataDir = join(f.stateDir, 'ide');
  mkdirSync(ideDataDir, {recursive: true});
  const ide1 = createIde(ideDataDir, f.projectRoot, undefined, settings);
  const proj = ide1.files.add(f.projectRoot);
  const seeded = ide1.agent.create(proj.id, 'read-only');
  seeded.events.push({
    id: 999999999999999,
    at: new Date().toISOString(),
    type: 'user-message',
    projectId: proj.id,
    sessionId: seeded.id,
    text: 'legacy turn',
  });
  writeFileSync(join(ideDataDir, 'sessions.json'), JSON.stringify(ide1.agent.sessions));
  ide1.close();

  // Restart a fresh IDE instance reading the persisted session
  const ide2 = createIde(ideDataDir, f.projectRoot, undefined, settings);
  const app = express();
  app.use(express.json());
  app.use('/api/ide', ide2.router);
  const httpServer = await new Promise<ReturnType<typeof app.listen>>((res) => {
    const s = app.listen(0, '127.0.0.1', () => res(s));
  });
  const port = (httpServer.address() as AddressInfo).port;
  const base = `http://127.0.0.1:${port}/api/ide`;

  const sseAbort = new AbortController();
  const receivedEvents: {id: number; type: string; text?: string; at: number}[] = [];

  try {
    const sseResp = await fetch(`${base}/events?projectId=${proj.id}`, {
      signal: sseAbort.signal,
    });
    assert.equal(sseResp.status, 200);
    assert.match(sseResp.headers.get('content-type') || '', /text\/event-stream/);
    assert.equal(sseResp.headers.get('cache-control'), 'no-cache, no-transform');
    assert.equal(sseResp.headers.get('x-accel-buffering'), 'no');

    // Start reading SSE stream in background
    const sseReaderDone = (async () => {
      const reader = sseResp.body!.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      try {
        while (true) {
          const {value, done} = await reader.read();
          if (done) break;
          buf += decoder.decode(value, {stream: true});
          let nl: number;
          while ((nl = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, nl).trim();
            buf = buf.slice(nl + 1);
            if (line.startsWith('data:')) {
              const ev = JSON.parse(line.slice(5).trim());
              receivedEvents.push({id: ev.id, type: ev.type, text: ev.text, at: Date.now()});
            }
          }
        }
      } catch {
        // aborted on cleanup
      }
    })();

    // Trigger live streaming turn on the restarted persisted session
    const runRes = await fetch(`${base}/sessions/${seeded.id}/run`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({text: '流式测试'}),
    });
    assert.equal(runRes.status, 200);

    // Wait for completion over live SSE (without refreshing)
    await waitFor(() => receivedEvents.some((e) => e.type === 'turn-completed'), 6000);

    const deltas = receivedEvents.filter((e) => e.type === 'agent-delta');
    assert.ok(deltas.length >= 3, `Expected >=3 incremental agent-delta events, got ${deltas.length}`);
    assert.equal(deltas.map((d) => d.text).join(''), '第一段：信道估计 $\\hat{\\mathbf{h}}_{kl}$ 推导完成。');

    // Verify incremental delivery timing (first delta arrived meaningfully before turn-completed)
    const completedEv = receivedEvents.find((e) => e.type === 'turn-completed')!;
    assert.ok(
      completedEv.at - deltas[0].at >= 80,
      `Expected incremental streaming gap >= 80ms, got ${completedEv.at - deltas[0].at}ms`,
    );

    // Verify every new event ID is strictly greater than persisted legacy ID 999999999999999
    for (const ev of receivedEvents) {
      assert.ok(ev.id > 999999999999999, `Expected monotonic ID > 999999999999999, got ${ev.id}`);
    }

    sseAbort.abort();
    await sseReaderDone;
  } finally {
    sseAbort.abort();
    ide2.close();
    await new Promise<void>((res) => httpServer.close(() => res()));
    await mock.close();
    f.cleanup();
  }
});
