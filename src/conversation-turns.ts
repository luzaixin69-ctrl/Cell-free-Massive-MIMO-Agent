export type RawSessionEvent = {
  id: number;
  at?: string;
  type: string;
  projectId?: string;
  sessionId?: string;
  [key: string]: any;
};

export type ToolStepEntry = {
  id: string;
  at?: string;
  item: any;
};

export type AssistantMessagePart = {
  id: string;
  text: string;
  at?: string;
};

export type AssistantTurn = {
  kind: 'assistant';
  id: string;
  startedAt?: string;
  completedAt?: string;
  lastEventAt?: string;
  durationSec?: number;
  toolSteps: ToolStepEntry[];
  messages: AssistantMessagePart[];
  notices: {id: string; text: string}[];
  errors: {id: string; text: string}[];
  endStatus?: string;
  interrupted: boolean;
  isRunning: boolean;
  isCanceling: boolean;
};

export type UserTurn = {
  kind: 'user';
  id: string;
  text: string;
  at?: string;
};

export type ConversationTurn = UserTurn | AssistantTurn;

function parseTimestampMs(at?: string): number | null {
  if (!at) return null;
  const ms = Date.parse(at);
  return Number.isFinite(ms) ? ms : null;
}

export function formatTurnClock(at?: string): string {
  const ms = parseTimestampMs(at);
  if (ms === null) return '';
  const d = new Date(ms);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function formatDurationSeconds(sec: number): string {
  const clamped = Math.max(1, Math.round(sec));
  if (clamped < 60) return `${clamped} 秒`;
  const mins = Math.floor(clamped / 60);
  const rem = clamped % 60;
  return rem > 0 ? `${mins} 分 ${rem} 秒` : `${mins} 分钟`;
}

function shortTargetName(item: any): string {
  const raw = String(item?.path || item?.summary || item?.argsSummary || item?.command || '').trim();
  if (!raw) return '';
  const normalized = raw.replaceAll('\\', '/');
  // If looks like a file path, prefer its filename (or short tail)
  if (item?.path) {
    const segs = normalized.split('/').filter(Boolean);
    return segs.at(-1) || normalized;
  }
  return raw.length > 36 ? raw.slice(0, 35) + '…' : raw;
}

export function describeRunningTool(item: any): string {
  const toolName =
    item?.type === 'toolCall'
      ? item.toolName
      : item?.type === 'commandExecution'
        ? 'run_command'
        : item?.type === 'fileChange'
          ? 'edit_file'
          : '';
  const target = shortTargetName(item);
  switch (toolName) {
    case 'read_file':
      return target ? `正在读取 ${target}...` : '正在读取文件...';
    case 'list_directory':
      return target ? `正在浏览 ${target}...` : '正在浏览项目目录...';
    case 'search_files':
      return target ? `正在搜索 ${target}...` : '正在搜索项目...';
    case 'edit_file':
      return target ? `正在修改 ${target}...` : '正在修改文件...';
    case 'write_file':
      return target ? `正在写入 ${target}...` : '正在写入文件...';
    case 'run_command':
      return target ? `正在执行 ${target}...` : '正在执行命令...';
    default:
      return target ? `正在执行 ${target}...` : '正在调用工具...';
  }
}

export function formatTurnHeaderSummary(turn: AssistantTurn, nowMs = Date.now()): string {
  const stepCount = turn.toolSteps.length;

  if (turn.isRunning) {
    if (turn.isCanceling) return '正在取消任务...';
    const activeStep = [...turn.toolSteps].reverse().find((s) => s.item?.status === 'inProgress');
    if (activeStep) {
      const desc = describeRunningTool(activeStep.item);
      return stepCount > 1 ? `${desc} · 第 ${stepCount} 步` : desc;
    }
    const startMs = parseTimestampMs(turn.startedAt);
    const elapsedSec = startMs !== null ? Math.max(0, Math.floor((nowMs - startMs) / 1000)) : 0;
    const hasText = turn.messages.some((m) => m.text.trim().length > 0);
    if (hasText) {
      if (stepCount > 0 && elapsedSec >= 1) {
        return `工作了 ${formatDurationSeconds(elapsedSec)} · ${stepCount} 步工具调用`;
      }
      if (stepCount > 0) return `已执行 ${stepCount} 步工具调用 · 输出中...`;
      return elapsedSec >= 1 ? `输出中 · ${formatDurationSeconds(elapsedSec)}` : '正在生成回复...';
    }
    if (stepCount > 0) {
      return elapsedSec >= 1
        ? `已思考 ${formatDurationSeconds(elapsedSec)} · ${stepCount} 步工具调用`
        : `已执行 ${stepCount} 步工具调用 · 思考中...`;
    }
    return elapsedSec >= 2 ? `正在思考 · ${formatDurationSeconds(elapsedSec)}` : '正在思考...';
  }

  if (turn.interrupted) {
    const dur = turn.durationSec !== undefined ? `${formatDurationSeconds(turn.durationSec)} 后中断` : '已中断';
    return stepCount > 0 ? `${dur} · ${stepCount} 步工具调用` : dur;
  }

  if (turn.errors.length > 0 && turn.messages.length === 0) {
    const dur = turn.durationSec !== undefined ? `${formatDurationSeconds(turn.durationSec)} · ` : '';
    return stepCount > 0 ? `${dur}执行中断 · ${stepCount} 步工具调用` : `${dur}执行异常`;
  }

  const durText = turn.durationSec !== undefined ? `工作了 ${formatDurationSeconds(turn.durationSec)}` : '';
  if (stepCount > 0 && durText) return `${durText} · ${stepCount} 步工具调用`;
  if (stepCount > 0) return `执行了 ${stepCount} 步工具调用`;
  if (durText) return durText;
  return '已完成';
}

export function buildConversationTurns(
  events: RawSessionEvent[],
  sessionStatus?: string,
): ConversationTurn[] {
  const turns: ConversationTurn[] = [];
  const state: {current: AssistantTurn | null} = {current: null};
  let msgById = new Map<string, AssistantMessagePart>();
  let toolById = new Map<string, ToolStepEntry>();
  let pendingStartAt: string | undefined;

  const finalizeTurn = (turn: AssistantTurn) => {
    const startMs = parseTimestampMs(turn.startedAt);
    const endMs = parseTimestampMs(turn.completedAt || turn.lastEventAt);
    if (startMs !== null && endMs !== null && endMs >= startMs) {
      turn.durationSec = Math.max(1, Math.round((endMs - startMs) / 1000));
    }
  };

  const ensureAssistantTurn = (seedId: string, at?: string): AssistantTurn => {
    if (!state.current) {
      state.current = {
        kind: 'assistant',
        id: `asst-${seedId}`,
        startedAt: pendingStartAt || at,
        lastEventAt: at,
        toolSteps: [],
        messages: [],
        notices: [],
        errors: [],
        interrupted: false,
        isRunning: false,
        isCanceling: false,
      };
      msgById = new Map();
      toolById = new Map();
      turns.push(state.current);
    } else if (at) {
      if (!state.current.startedAt) state.current.startedAt = at;
      state.current.lastEventAt = at;
    }
    return state.current;
  };

  for (const e of events) {
    if (e.type === 'user-message') {
      if (state.current) {
        finalizeTurn(state.current);
        state.current = null;
      }
      pendingStartAt = e.at;
      turns.push({
        kind: 'user',
        id: `u-${e.id}`,
        text: String(e.text ?? ''),
        at: e.at,
      });
    } else if (e.type === 'turn-started') {
      pendingStartAt = e.at || pendingStartAt;
      const turn = ensureAssistantTurn(String(e.id), e.at);
      if (e.at && !turn.startedAt) turn.startedAt = e.at;
    } else if (e.type === 'agent-delta') {
      const turn = ensureAssistantTurn(String(e.itemId || e.id), e.at);
      const itemId = String(e.itemId || `delta-${e.id}`);
      let msg = msgById.get(itemId);
      if (!msg) {
        msg = {id: itemId, text: '', at: e.at};
        msgById.set(itemId, msg);
        turn.messages.push(msg);
      }
      msg.text += String(e.text ?? '');
      if (e.at) msg.at = e.at;
    } else if (
      e.type === 'agent-item' &&
      e.item?.type === 'agentMessage' &&
      e.phase === 'completed'
    ) {
      const turn = ensureAssistantTurn(String(e.item.id || e.id), e.at);
      const itemId = String(e.item.id || `msg-${e.id}`);
      const existing = msgById.get(itemId);
      if (existing) {
        existing.text = String(e.item.text ?? '');
        if (e.at) existing.at = e.at;
      } else {
        const msg: AssistantMessagePart = {
          id: itemId,
          text: String(e.item.text ?? ''),
          at: e.at,
        };
        msgById.set(itemId, msg);
        turn.messages.push(msg);
      }
    } else if (
      e.type === 'agent-item' &&
      (e.item?.type === 'toolCall' ||
        e.item?.type === 'commandExecution' ||
        e.item?.type === 'fileChange')
    ) {
      const turn = ensureAssistantTurn(String(e.item.id || e.id), e.at);
      const itemId = String(e.item.id || e.id);
      const existing = toolById.get(itemId);
      if (existing) {
        existing.item = {...existing.item, ...e.item};
        if (e.at) existing.at = e.at;
      } else {
        const step: ToolStepEntry = {id: itemId, at: e.at, item: e.item};
        toolById.set(itemId, step);
        turn.toolSteps.push(step);
      }
    } else if (e.type === 'agent-status' && e.message) {
      const turn = ensureAssistantTurn(String(e.id), e.at);
      turn.notices.push({id: `n-${e.id}`, text: String(e.message)});
    } else if (e.type === 'agent-error' || e.type === 'unsupported-request') {
      const turn = ensureAssistantTurn(String(e.id), e.at);
      turn.errors.push({id: `e-${e.id}`, text: String(e.message || '执行发生未知错误')});
      turn.completedAt = e.at || turn.completedAt;
    } else if (e.type === 'turn-completed') {
      const activeTurn = state.current;
      if (activeTurn) {
        activeTurn.completedAt = e.at || activeTurn.lastEventAt;
        if (e.status && e.status !== 'completed') {
          activeTurn.endStatus = String(e.status);
          if (e.status === 'interrupted' || e.status === 'canceled') {
            activeTurn.interrupted = true;
          }
        }
        finalizeTurn(activeTurn);
      }
    }
  }

  const isSessionRunning = sessionStatus === 'running' || sessionStatus === 'canceling';
  if (isSessionRunning) {
    if (!state.current && turns.length > 0 && turns[turns.length - 1].kind === 'user') {
      const lastUser = turns[turns.length - 1] as UserTurn;
      state.current = {
        kind: 'assistant',
        id: `pending-${lastUser.id}`,
        startedAt: pendingStartAt || lastUser.at,
        toolSteps: [],
        messages: [],
        notices: [],
        errors: [],
        interrupted: false,
        isRunning: true,
        isCanceling: sessionStatus === 'canceling',
      };
      turns.push(state.current);
    } else if (state.current) {
      state.current.isRunning = true;
      state.current.isCanceling = sessionStatus === 'canceling';
    }
  } else if (state.current && state.current.durationSec === undefined) {
    finalizeTurn(state.current);
  }

  return turns;
}
