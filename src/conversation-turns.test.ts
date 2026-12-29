import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildConversationTurns,
  formatTurnHeaderSummary,
  formatTurnClock,
  type AssistantTurn,
} from './conversation-turns.ts';

test('buildConversationTurns groups tools, deltas, and final reply into a single assistant turn with duration', () => {
  const events = [
    {id: 1, at: '2026-12-29T10:30:00.000Z', type: 'user-message', text: '请读取论文并分析'},
    {id: 2, at: '2026-12-29T10:30:00.200Z', type: 'turn-started'},
    {
      id: 3,
      at: '2026-12-29T10:30:01.000Z',
      type: 'agent-item',
      phase: 'started',
      item: {id: 'tc-1', type: 'toolCall', toolName: 'list_directory', path: '.', status: 'inProgress'},
    },
    {
      id: 4,
      at: '2026-12-29T10:30:02.000Z',
      type: 'agent-item',
      phase: 'completed',
      item: {id: 'tc-1', type: 'toolCall', toolName: 'list_directory', path: '.', status: 'completed', summary: '.'},
    },
    {
      id: 5,
      at: '2026-12-29T10:30:03.000Z',
      type: 'agent-item',
      phase: 'completed',
      item: {id: 'tc-2', type: 'toolCall', toolName: 'read_file', path: 'Main_Document.tex', status: 'completed'},
    },
    {id: 6, at: '2026-12-29T10:30:08.000Z', type: 'agent-delta', itemId: 'msg-1', text: '第一段 '},
    {id: 7, at: '2026-12-29T10:30:10.000Z', type: 'agent-delta', itemId: 'msg-1', text: '第二段'},
    {
      id: 8,
      at: '2026-12-29T10:30:12.000Z',
      type: 'agent-item',
      phase: 'completed',
      item: {id: 'msg-1', type: 'agentMessage', text: '第一段 第二段'},
    },
    {id: 9, at: '2026-12-29T10:30:12.200Z', type: 'turn-completed', status: 'completed'},
  ];

  const turns = buildConversationTurns(events, 'idle');
  assert.equal(turns.length, 2);
  assert.equal(turns[0].kind, 'user');
  assert.equal(turns[1].kind, 'assistant');

  const asst = turns[1] as AssistantTurn;
  assert.equal(asst.toolSteps.length, 2);
  assert.equal(asst.messages.length, 1);
  assert.equal(asst.messages[0].text, '第一段 第二段');
  assert.equal(asst.durationSec, 12);
  assert.equal(asst.isRunning, false);
  assert.equal(formatTurnHeaderSummary(asst), '工作了 12 秒 · 2 步工具调用');
  assert.match(formatTurnClock(asst.completedAt), /^\d{2}:\d{2}$/);
});

test('buildConversationTurns shows live breathing tool status while running and handles interrupted turns', () => {
  const runningEvents = [
    {id: 1, at: '2026-12-29T10:31:00.000Z', type: 'user-message', text: '读一下主文档'},
    {id: 2, at: '2026-12-29T10:31:00.100Z', type: 'turn-started'},
    {
      id: 3,
      at: '2026-12-29T10:31:01.000Z',
      type: 'agent-item',
      phase: 'started',
      item: {id: 'tc-9', type: 'toolCall', toolName: 'read_file', path: 'sections/Main_Document.tex', status: 'inProgress'},
    },
  ];
  const runningTurns = buildConversationTurns(runningEvents, 'running');
  assert.equal(runningTurns.length, 2);
  const runningAsst = runningTurns[1] as AssistantTurn;
  assert.equal(runningAsst.isRunning, true);
  assert.equal(formatTurnHeaderSummary(runningAsst), '正在读取 Main_Document.tex...');

  const interruptedEvents = [
    {id: 1, at: '2026-12-29T10:32:00.000Z', type: 'user-message', text: '取消测试'},
    {id: 2, at: '2026-12-29T10:32:00.000Z', type: 'turn-started'},
    {id: 3, at: '2026-12-29T10:32:02.000Z', type: 'turn-completed', status: 'interrupted'},
  ];
  const interruptedTurns = buildConversationTurns(interruptedEvents, 'idle');
  const interruptedAsst = interruptedTurns[1] as AssistantTurn;
  assert.equal(interruptedAsst.interrupted, true);
  assert.equal(formatTurnHeaderSummary(interruptedAsst), '2 秒 后中断');
});

test('buildConversationTurns creates pending assistant turn immediately after user message while waiting', () => {
  const events = [{id: 1, at: '2026-12-29T10:35:00.000Z', type: 'user-message', text: '你好'}];
  const turns = buildConversationTurns(events, 'running');
  assert.equal(turns.length, 2);
  const asst = turns[1] as AssistantTurn;
  assert.equal(asst.isRunning, true);
  assert.equal(formatTurnHeaderSummary(asst, Date.parse('2026-12-29T10:35:01.000Z')), '正在思考...');
});
