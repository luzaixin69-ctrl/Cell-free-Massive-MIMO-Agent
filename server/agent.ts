import {spawn, execFileSync, type ChildProcessWithoutNullStreams} from 'node:child_process';
import {createInterface} from 'node:readline';
import {existsSync, readFileSync, renameSync, rmSync, writeFileSync} from 'node:fs';
import {join, resolve, relative} from 'node:path';
import {randomUUID} from 'node:crypto';
import type {ServerRequest, ThreadStartParams, TurnStartParams, ThreadItem} from './protocol.ts';
import {officialProvider, officialServerArgs} from './protocol.ts';
import {FileWorkspace, inside, safePath} from './files.ts';
import {EventHub, type IdeEvent} from './events.ts';
import {CodexAccount, loginFailure} from './codex-account.ts';
import {childEnvironment, verifyCodexHome, storageBusy, type CodexStorage} from './codex-storage.ts';
import {
  ToolsUnsupportedError,
  type ModelSettingsStore,
  type ChatMessage,
  type ToolCall,
} from './llm-settings.ts';
import {
  LOCAL_AGENT_TOOLS,
  commitPreparedFileEdit,
  executeListDirectory,
  executeReadFile,
  executeRunCommand,
  executeSearchFiles,
  normalizeProjectRelPath,
  prepareEditFile,
  prepareWriteFile,
  resolveWritablePath,
} from './local-tools.ts';

export type Permission = 'read-only' | 'workspace-write';
export type AgentSession = {
  id: string;
  projectId: string;
  title: string;
  permission: Permission;
  actualPermission?: string;
  threadId?: string;
  threadStorage?: CodexStorage;
  turnId?: string;
  status: string;
  events: IdeEvent[];
};

export interface AgentTransport {
  readonly storage?: CodexStorage;
  readonly switching?: boolean;
  selectStorage?(scope: CodexStorage): Promise<void>;
  call(method: string, params: unknown): Promise<any>;
  respond(id: number | string, result: unknown): void;
  reject(id: number | string, message: string): void;
  subscribe(handler: (message: any) => void): () => void;
  close(): void;
  version?: string;
}

export type AgentResearchContextProvider = {
  buildTurnContext: (userText: string, projectId?: string) => {
    knowledgeBlock: string;
    skillsBlock: string;
    symbolsBlock?: string;
    mountedTopics: Array<{id: string; name: string}>;
    knowledgeHitCount: number;
    enabledSkills: Array<{id: string; name: string}>;
    injectedSymbolCount?: number;
  };
};

export interface CodingAgentAdapter {
  status(): Promise<{
    available: boolean;
    loggedIn: boolean;
    mode: string;
    message: string;
    version?: string;
    providerMode?: string;
    modelName?: string;
    baseUrl?: string;
    presetId?: string;
  }>;
  login(): Promise<{url: string}>;
  create(projectId: string, permission: Permission): AgentSession;
  deleteSession(projectId: string, id: string): void;
  setPermission(id: string, permission: Permission): AgentSession;
  run(id: string, text: string): Promise<void>;
  cancel(id: string): Promise<void>;
  approve(id: string, decision: 'accept' | 'decline' | 'cancel'): void;
}

const MAX_TOOL_ROUNDS = 12;

export class CodexTransport implements AgentTransport {
  version = '';
  private proc?: ChildProcessWithoutNullStreams;
  private initialization?: Promise<void>;
  private sequence = 1;
  private pending = new Map<
    number,
    {method: string; resolve: (x: any) => void; reject: (e: Error) => void; timer: NodeJS.Timeout}
  >();
  private handlers = new Set<(msg: any) => void>();

  constructor(private cwd: string, private home?: string) {}

  private send(message: unknown) {
    if (!this.proc || this.proc.killed) throw Error('官方 Codex 连接已关闭。');
    this.proc.stdin.write(JSON.stringify(message) + '\n');
  }

  private request(method: string, params: unknown) {
    const id = this.sequence++;
    return new Promise<any>((resolvePromise, rejectPromise) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        rejectPromise(Error(`官方 Codex 请求超时：${method}，未自动重试。`));
      }, method === 'account/read' ? 5000 : 30000);
      this.pending.set(id, {method, resolve: resolvePromise, reject: rejectPromise, timer});
      try {
        this.send({id, method, params});
      } catch (e) {
        clearTimeout(timer);
        this.pending.delete(id);
        rejectPromise(e as Error);
      }
    });
  }

  private ensure() {
    if (this.initialization) return this.initialization;
    this.initialization = (async () => {
      const exe = process.env.CODEX_BIN || 'codex';
      const env = this.home ? childEnvironment(this.home) : undefined;
      try {
        this.version = execFileSync(exe, ['--version'], {
          env,
          stdio: ['ignore', 'pipe', 'ignore'],
          encoding: 'utf8',
          windowsHide: true,
          timeout: 10000,
        }).trim();
      } catch {
        throw Error('未找到官方 Codex，请配置后端 CODEX_BIN 或通过 start.ps1 启动。');
      }
      this.proc = spawn(exe, officialServerArgs, {
        env,
        cwd: this.cwd,
        windowsHide: true,
        stdio: 'pipe',
      });
      const proc = this.proc;
      proc.stderr.on('data', () => {});
      const failed = () => {
        if (this.proc !== proc) return;
        this.proc = undefined;
        this.initialization = undefined;
        for (const p of this.pending.values()) {
          clearTimeout(p.timer);
          p.reject(Error('官方 Codex 连接已退出。'));
        }
        this.pending.clear();
        for (const h of this.handlers) h({method: 'bridge/disconnected', params: {}});
      };
      proc.stdin.on('error', failed);
      this.proc.on('error', failed);
      this.proc.on('exit', failed);
      createInterface({input: this.proc.stdout}).on('line', (line) => {
        if (proc !== this.proc) return;
        let m: any;
        try {
          m = JSON.parse(line);
        } catch {
          return;
        }
        if (m.method) {
          for (const h of this.handlers) h(m);
        } else {
          const p = this.pending.get(m.id);
          if (p) {
            clearTimeout(p.timer);
            this.pending.delete(m.id);
            if (m.error) {
              const failure = (p.method === 'account/login/start' || p.method === 'account/read') &&
                loginFailure(m.error.message, this.home ? 'private' : 'system');
              p.reject(Error(failure || '官方 Codex 请求失败，请检查登录状态或版本。'));
            } else p.resolve(m.result);
          }
        }
      });
      const initialized = await this.request('initialize', {
        clientInfo: {
          name: 'local_project_agent_ide',
          title: 'Local Project Agent IDE',
          version: '0.2.0',
        },
      });
      if (this.home) verifyCodexHome(this.home, initialized?.codexHome);
      this.send({method: 'initialized', params: {}});
    })();
    const initializing = this.initialization;
    void initializing.catch(() => {
      if (this.initialization !== initializing) return;
      this.initialization = undefined;
      this.proc?.kill();
    });
    return initializing;
  }

  async call(method: string, params: unknown) {
    await this.ensure();
    return this.request(method, params);
  }
  respond(id: number | string, result: unknown) {
    this.send({id, result});
  }
  reject(id: number | string, message: string) {
    this.send({id, error: {code: -32601, message}});
  }
  subscribe(h: (m: any) => void) {
    this.handlers.add(h);
    return () => this.handlers.delete(h);
  }
  close() {
    this.proc?.kill();
  }
}

type PendingApproval = {
  id: string;
  requestId: number | string;
  method: string;
  sessionId: string;
  projectId: string;
  details: any;
};

export class CodexCodingAgent implements CodingAgentAdapter {
  sessions: AgentSession[];
  readonly account: CodexAccount;
  approvals = new Map<string, PendingApproval>();
  private localApprovalResolvers = new Map<
    string,
    (decision: 'accept' | 'decline' | 'cancel') => void
  >();
  private activeThreads = new Set<string>();
  private starting = new Set<string>();
  private apiAborts = new Map<string, AbortController>();

  constructor(
    private files: FileWorkspace,
    private hub: EventHub,
    private transport: AgentTransport,
    private apiKeySource: () => string | undefined = () => process.env.OPENAI_API_KEY,
    private modelSettings?: ModelSettingsStore,
    private researchContext?: AgentResearchContextProvider,
  ) {
    const file = join(files.data, 'sessions.json');
    this.sessions = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [];
    let maxPersistedId = 0;
    for (const s of this.sessions) {
      s.status = 'idle';
      delete s.turnId;
      for (const ev of s.events || []) {
        if (typeof ev.id === 'number' && ev.id > maxPersistedId) maxPersistedId = ev.id;
      }
    }
    this.account = new CodexAccount(transport, () => hub.accountChanged());
    this.hub.seedSequence(maxPersistedId);
    transport.subscribe((m) => this.receive(m));
  }

  private save() {
    writeFileSync(join(this.files.data, 'sessions.json'), JSON.stringify(this.sessions));
  }

  private event(s: AgentSession, event: Record<string, unknown> & {type: string}) {
    // A late callback (e.g. an interrupt response) must not repopulate SSE history.
    if (!this.sessions.includes(s)) return;
    const e = this.hub.emit({...event, projectId: s.projectId, sessionId: s.id});
    if (e.type === 'agent-delta' && typeof e.itemId === 'string' && typeof e.text === 'string') {
      const last = s.events[s.events.length - 1];
      if (last && last.type === 'agent-delta' && last.itemId === e.itemId) {
        last.text = String(last.text || '') + e.text;
        last.id = e.id;
        last.at = e.at;
        return;
      }
    }
    if (
      e.type === 'agent-item' &&
      e.phase === 'completed' &&
      (e.item as any)?.type === 'agentMessage' &&
      typeof (e.item as any)?.id === 'string'
    ) {
      const targetId = (e.item as any).id;
      for (let i = s.events.length - 1; i >= 0; i--) {
        if (s.events[i].type === 'agent-delta' && s.events[i].itemId === targetId) {
          s.events.splice(i, 1);
        }
      }
    }
    // Delta coalescing updates the stored copy, never the original replay event.
    s.events.push(e.type === 'agent-delta' ? {...e} : e);
    if (s.events.length > 1500) s.events.splice(0, s.events.length - 1500);
    if (event.type !== 'agent-delta' && event.type !== 'command-output') this.save();
  }

  session(id: string) {
    const s = this.sessions.find((x) => x.id === id);
    if (!s) throw Object.assign(Error('会话不存在。'), {status: 404});
    return s;
  }

  deleteSession(projectId: string, id: string) {
    this.files.project(projectId);
    const session = this.sessions.find((s) => s.projectId === projectId && s.id === id);
    if (!session) throw Object.assign(Error('该项目中没有此对话。'), {status: 404});
    if (
      session.status !== 'idle' || this.starting.has(id) || this.apiAborts.has(id) ||
      [...this.approvals.values()].some((approval) => approval.sessionId === id)
    ) {
      throw Object.assign(Error('对话任务尚未结束，请先停止任务，等待结束后再删除。'), {status: 409});
    }

    // Keep the check and replacement synchronous with run() and event writes.
    const remaining = this.sessions.filter((s) => s !== session);
    const target = join(this.files.data, 'sessions.json');
    const temp = target + '.' + randomUUID() + '.tmp';
    try {
      writeFileSync(temp, JSON.stringify(remaining), {flag: 'wx'});
      renameSync(temp, target);
    } catch {
      rmSync(temp, {force: true});
      throw Object.assign(Error('无法保存本地对话列表，请检查磁盘空间和写入权限。'), {status: 500});
    }
    this.sessions = remaining;
    if (session.threadId) this.activeThreads.delete(session.threadId);
    this.hub.forgetSession(projectId, id);
  }

  create(projectId: string, permission: Permission): AgentSession {
    this.files.project(projectId);
    if (!['read-only', 'workspace-write'].includes(permission)) throw Error('权限模式无效。');
    const s: AgentSession = {
      id: randomUUID(),
      projectId,
      title: '新会话',
      permission,
      actualPermission: permission,
      status: 'idle',
      events: [],
    };
    this.sessions.push(s);
    this.save();
    this.event(s, {type: 'session-created', permission});
    return s;
  }

  setPermission(id: string, permission: Permission): AgentSession {
    const s = this.session(id);
    if (!['read-only', 'workspace-write'].includes(permission)) throw Error('权限模式无效。');
    if (this.starting.has(id) || ['running', 'canceling'].includes(s.status)) {
      throw Error('当前会话正在执行任务，请等待完成或取消后再切换权限。');
    }
    if (s.permission !== permission) {
      s.permission = permission;
      s.actualPermission = permission;
      if (s.threadId) {
        this.activeThreads.delete(s.threadId);
        delete s.threadId;
      }
      this.save();
      this.event(s, {
        type: 'session-permission',
        permission,
        actualPermission: permission,
      });
    }
    return s;
  }

  codexStatus() {
    return this.account.status();
  }

  async selectStorage(scope: CodexStorage) {
    if (!this.transport.selectStorage) throw Error('此版本暂不支持独立存储。');
    if (this.account.pending || this.starting.size || this.approvals.size ||
        this.sessions.some(s => s.status !== 'idle')) throw Error(storageBusy);
    await this.transport.selectStorage(scope);
    this.activeThreads.clear();
    this.account.storageChanged();
  }

  async status(includeCodex = false) {
    const custom = () => this.modelSettings?.getInternal().mode === 'openai-compatible';
    if (custom() && !includeCodex) {
      return this.modelSettings!.buildOpenAiCompatibleStatus();
    }
    const codex = await this.codexStatus();
    // Recheck after the RPC. The user may have saved a different provider.
    return custom() ? {...this.modelSettings!.buildOpenAiCompatibleStatus(), codex} : codex;
  }

  login(type: 'chatgpt' | 'chatgptDeviceCode' = 'chatgpt') {
    if (this.transport.switching) throw Error(storageBusy);
    return this.account.start(type);
  }

  apiConfiguration() {
    return {
      agent: '官方 Codex app-server',
      apiConfigured: !!this.apiKeySource(),
      model: process.env.RESEARCH_MODEL || '官方默认模型',
      apiKeyLocation: '仅后端 OPENAI_API_KEY 环境变量',
      supports: '官方 Codex 订阅 / OpenAI 兼容 API（OpenAI、LiteLLM、DeepSeek、OpenRouter、本地 Ollama 等）',
    };
  }

  async loginApi() {
    if (this.account.pending) throw Error('请先取消正在进行的 ChatGPT 授权。');
    const key = this.apiKeySource();
    if (!key) {
      throw Error('未配置后端 OPENAI_API_KEY；请设置后重启服务，或在设置面板中配置自定义 API。');
    }
    await this.transport.call('account/login/start', {type: 'apiKey', apiKey: key});
    return {ok: true};
  }

  buildOpenAiCompatibleMessages(
    s: AgentSession,
    projectName: string,
    projectRoot: string,
    toolsEnabled = true,
    latestUserQuery?: string,
  ): ChatMessage[] {
    const permDesc =
      s.permission === 'workspace-write'
        ? 'workspace-write（允许写入：可以浏览、读取、搜索项目文件；调用 edit_file / write_file / run_command 时会弹出审批卡片，由用户点击“批准”后才会真正落盘或执行）'
        : 'read-only（只读模式：可以浏览、读取、搜索项目文件；禁止直接写入文件或执行终端命令，如用户要求改文件请提示用户在界面切换到“允许写入”权限）';

    let systemContent = toolsEnabled
      ? [
          `你是 Cell-free Massive MIMO 科研工作台的本地 Coding Agent。`,
          `你已经直接接入用户本机的项目目录：`,
          `- 项目名称：${projectName}`,
          `- 项目根目录（project.root）：${projectRoot}`,
          `- 当前会话权限：${permDesc}`,
          ``,
          `你拥有真实的本地工具，可以直接调用：`,
          `1. list_directory(path?, maxDepth?)：查看项目目录结构与文件大小。`,
          `2. read_file(path, startLine?, endLine?)：按行号读取项目内文本文件。`,
          `3. search_files(query, path?)：在项目内搜索关键词或代码符号。`,
          `4. edit_file(path, oldText, newText)：精准替换项目内已有文件的片段（workspace-write 下经用户审批后落盘）。`,
          `5. write_file(path, content)：新建或覆盖项目内文本文件（workspace-write 下经用户审批后落盘）。`,
          `6. run_command(command)：在项目根目录执行 PowerShell 命令（workspace-write 下经用户审批后执行）。`,
          ``,
          `【重要规则】`,
          `- 绝对不要说“无法直接访问本地文件系统”或“看不到你的项目目录”！每当用户询问当前项目有哪些文件、代码/论文内容或要求修改文件时，必须直接调用上述工具获取真实内容。`,
          `- 所有工具的 path 参数使用相对项目根目录的路径（如 "."、"Main_Document.tex"、"src/app.ts"），严格限制在项目目录内，不读取隐藏凭据或私钥文件。`,
          `- 修改文件前请先调用 read_file 阅读上下文，优先使用 edit_file 做小范围精确改动。`,
          `- 若工具返回只读拦截或用户拒绝审批，请尊重用户决定，清晰反馈情况并说明切换权限的方法。`,
          `- 科研回答须严谨准确，严禁编造文件内容、仿真数值或文献引用。`,
        ].join('\n')
      : `你是 Cell-free Massive MIMO 科研工作台的对话助手。当前打开的项目为「${projectName}」（目录：${projectRoot}）。当前所选模型不支持工具调用，已降级为纯文本对话模式，无法直接读写磁盘文件。请严谨回答用户问题，不编造数据或引用。`;

    if (this.researchContext) {
      const effectiveQuery =
        latestUserQuery ||
        [...s.events]
          .reverse()
          .find((e) => e.type === 'user-message' && typeof e.text === 'string')?.text ||
        '';
      const ctx = this.researchContext.buildTurnContext(String(effectiveQuery), s.projectId);
      if (ctx.skillsBlock) {
        systemContent += `\n\n${ctx.skillsBlock}`;
      }
      if (ctx.symbolsBlock) {
        systemContent += `\n\n${ctx.symbolsBlock}`;
      }
      if (ctx.knowledgeBlock) {
        systemContent += `\n\n${ctx.knowledgeBlock}`;
      }
    }

    const msgs: ChatMessage[] = [{role: 'system', content: systemContent}];
    for (const e of s.events.slice(-60)) {
      if (e.type === 'user-message' && typeof e.text === 'string') {
        msgs.push({role: 'user', content: e.text});
      } else if (
        e.type === 'agent-item' &&
        (e.item as any)?.type === 'agentMessage' &&
        e.phase === 'completed' &&
        typeof (e.item as any)?.text === 'string' &&
        (e.item as any).text.trim()
      ) {
        msgs.push({role: 'assistant', content: (e.item as any).text});
      }
    }
    return msgs;
  }

  private waitForLocalApproval(
    s: AgentSession,
    kind: 'file' | 'command',
    method: string,
    details: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<'accept' | 'decline' | 'cancel'> {
    if (signal.aborted) return Promise.resolve('cancel');
    const approvalId = randomUUID();
    const pending: PendingApproval = {
      id: approvalId,
      requestId: `local-${approvalId}`,
      method,
      sessionId: s.id,
      projectId: s.projectId,
      details,
    };
    this.approvals.set(approvalId, pending);

    return new Promise<'accept' | 'decline' | 'cancel'>((resolveDecision) => {
      let settled = false;
      const finish = (decision: 'accept' | 'decline' | 'cancel', emitResolved = false) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        this.localApprovalResolvers.delete(approvalId);
        this.approvals.delete(approvalId);
        if (emitResolved) {
          this.event(s, {type: 'approval-resolved', approvalId, decision});
        }
        resolveDecision(decision);
      };

      const onAbort = () => finish('cancel', true);
      signal.addEventListener('abort', onAbort, {once: true});

      this.localApprovalResolvers.set(approvalId, (decision) => finish(decision, false));
      this.event(s, {type: 'approval', approvalId, kind, details});
    });
  }

  private async runOpenAiCompatibleLoop(
    s: AgentSession,
    projectName: string,
    projectRoot: string,
    controller: AbortController,
    store: ModelSettingsStore,
  ) {
    const signal = controller.signal;
    const messages = this.buildOpenAiCompatibleMessages(s, projectName, projectRoot, true);
    let finishedNaturally = false;

    try {
      for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
        if (signal.aborted) break;
        const msgItemId = 'msg-' + randomUUID().slice(0, 12);
        let result;
        try {
          result = await store.chatCompletionWithTools({
            messages,
            tools: LOCAL_AGENT_TOOLS,
            signal,
            onDelta: (delta) => {
              this.event(s, {type: 'agent-delta', itemId: msgItemId, text: delta});
            },
          });
        } catch (err) {
          if (err instanceof ToolsUnsupportedError && round === 0) {
            const fallbackNotice =
              `当前模型或 API 中转站不支持工具调用（HTTP ${err.status}${err.detail ? '：' + err.detail : ''}），无法直接读写本地项目文件。` +
              `已自动降级为纯文本对话回复；如需在 Web 端直接读写本地文件，请在「设置 -> 模型与 API」切换支持 Function Calling 的模型（如 gpt-4o、claude、deepseek-chat、qwen2.5）。`;
            this.event(s, {type: 'agent-status', level: 'warning', message: fallbackNotice});

            const fallbackMsgId = 'msg-' + randomUUID().slice(0, 12);
            const fallbackMessages = this.buildOpenAiCompatibleMessages(
              s,
              projectName,
              projectRoot,
              false,
            );
            const plainResult = await store.chatCompletionWithTools({
              messages: fallbackMessages,
              signal,
              onDelta: (delta) => {
                this.event(s, {type: 'agent-delta', itemId: fallbackMsgId, text: delta});
              },
            });
            this.event(s, {
              type: 'agent-item',
              phase: 'completed',
              item: {id: fallbackMsgId, type: 'agentMessage', text: plainResult.content},
            });
            finishedNaturally = true;
            break;
          }
          throw err;
        }

        if (signal.aborted) break;

        if (result.toolCalls.length === 0) {
          const finalText = result.content || '（模型未返回文本内容）';
          this.event(s, {
            type: 'agent-item',
            phase: 'completed',
            item: {id: msgItemId, type: 'agentMessage', text: finalText},
          });
          finishedNaturally = true;
          break;
        }

        if (result.content.trim()) {
          this.event(s, {
            type: 'agent-item',
            phase: 'completed',
            item: {id: msgItemId, type: 'agentMessage', text: result.content},
          });
        }

        messages.push({
          role: 'assistant',
          content: result.content || null,
          tool_calls: result.toolCalls,
        });

        for (const tc of result.toolCalls) {
          if (signal.aborted) break;
          const toolContent = await this.executeLocalToolCall(s, projectRoot, tc, controller);
          messages.push({
            role: 'tool',
            tool_call_id: tc.id,
            name: tc.function.name,
            content: toolContent,
          });
          if (signal.aborted) break;
        }
      }

      if (!finishedNaturally && !signal.aborted) {
        const limitMsg = `已达到单次任务最多 ${MAX_TOOL_ROUNDS} 轮工具调用上限，为避免死循环已自动停止。如需继续，请回复“继续”。`;
        this.event(s, {type: 'agent-status', level: 'warning', message: limitMsg});
      }

      this.apiAborts.delete(s.id);
      s.status = 'idle';
      delete s.turnId;
      this.event(s, {
        type: 'turn-completed',
        status: signal.aborted ? 'interrupted' : 'completed',
      });
      this.save();
    } catch (err) {
      this.apiAborts.delete(s.id);
      const aborted = signal.aborted;
      s.status = 'idle';
      delete s.turnId;
      for (const [approvalId, a] of this.approvals) {
        if (a.sessionId === s.id) {
          const resolver = this.localApprovalResolvers.get(approvalId);
          if (resolver) {
            this.localApprovalResolvers.delete(approvalId);
            this.approvals.delete(approvalId);
            this.event(s, {type: 'approval-resolved', approvalId, decision: 'expired'});
            resolver('cancel');
          }
        }
      }
      if (aborted) {
        this.event(s, {type: 'turn-completed', status: 'interrupted'});
      } else {
        this.event(s, {type: 'agent-error', message: (err as Error).message});
        this.event(s, {type: 'turn-completed', status: 'failed'});
      }
      this.save();
    }
  }

  private async executeLocalToolCall(
    s: AgentSession,
    projectRoot: string,
    tc: ToolCall,
    controller: AbortController,
  ): Promise<string> {
    const toolName = tc.function.name;
    const toolItemId = 'tool-' + randomUUID().slice(0, 12);
    let args: Record<string, any> = {};
    const rawArgs = (tc.function.arguments || '').trim();
    if (rawArgs) {
      try {
        const parsed = JSON.parse(rawArgs);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          args = parsed;
        }
      } catch (e) {
        const msg = `工具 ${toolName} 的参数 JSON 解析失败：${(e as Error).message}`;
        this.event(s, {
          type: 'agent-item',
          phase: 'completed',
          item: {
            id: toolItemId,
            type: 'toolCall',
            toolName,
            argsSummary: rawArgs.slice(0, 120),
            status: 'error',
            summary: msg,
            outputPreview: msg,
          },
        });
        return msg + '，请返回合法的 JSON 参数重试。';
      }
    }

    const argsSummary = summarizeToolArgs(toolName, args);
    this.event(s, {
      type: 'agent-item',
      phase: 'started',
      item: {
        id: toolItemId,
        type: 'toolCall',
        toolName,
        argsSummary,
        path: typeof args.path === 'string' ? args.path : undefined,
        command: typeof args.command === 'string' ? args.command : undefined,
        status: 'inProgress',
      },
    });

    try {
      if (toolName === 'list_directory') {
        const res = executeListDirectory(projectRoot, {
          path: args.path,
          maxDepth: args.maxDepth,
        });
        this.event(s, {
          type: 'agent-item',
          phase: 'completed',
          item: {
            id: toolItemId,
            type: 'toolCall',
            toolName,
            argsSummary,
            path: res.relPath,
            status: 'completed',
            summary: res.summary,
            outputPreview: res.output.slice(0, 3000),
          },
        });
        return res.output;
      }

      if (toolName === 'read_file') {
        const res = executeReadFile(projectRoot, {
          path: args.path,
          startLine: args.startLine,
          endLine: args.endLine,
        });
        this.event(s, {
          type: 'agent-item',
          phase: 'completed',
          item: {
            id: toolItemId,
            type: 'toolCall',
            toolName,
            argsSummary,
            path: res.relPath,
            startLine: res.startLine,
            endLine: res.endLine,
            status: 'completed',
            summary: res.summary,
            outputPreview: res.output.slice(0, 2400),
          },
        });
        return res.output;
      }

      if (toolName === 'search_files') {
        const res = executeSearchFiles(projectRoot, {
          query: args.query,
          path: args.path,
        });
        this.event(s, {
          type: 'agent-item',
          phase: 'completed',
          item: {
            id: toolItemId,
            type: 'toolCall',
            toolName,
            argsSummary,
            path: res.relPath,
            status: 'completed',
            summary: res.summary,
            outputPreview: res.output.slice(0, 3000),
          },
        });
        return res.output;
      }

      if (toolName === 'edit_file' || toolName === 'write_file') {
        // Always enforce project boundary check first, even in read-only mode
        const rel = normalizeProjectRelPath(projectRoot, args.path);
        if (!rel) throw Error('请指定项目内的有效文件路径。');
        resolveWritablePath(projectRoot, rel);

        if (s.permission === 'read-only') {
          const blockedMsg = `当前会话权限为只读模式（read-only），禁止写入或修改文件「${rel}」。请提示用户在界面切换到「允许写入」权限后再重试。`;
          this.event(s, {
            type: 'agent-item',
            phase: 'completed',
            item: {
              id: toolItemId,
              type: 'toolCall',
              toolName,
              argsSummary,
              path: rel,
              status: 'blocked',
              summary: `只读模式已阻断写入：${rel}`,
              outputPreview: blockedMsg,
            },
          });
          return blockedMsg;
        }

        const prepared =
          toolName === 'edit_file'
            ? prepareEditFile(projectRoot, {
                path: rel,
                oldText: args.oldText,
                newText: args.newText,
              })
            : prepareWriteFile(projectRoot, {
                path: rel,
                content: args.content,
              });

        if (prepared.noChange) {
          const msg = `文件「${prepared.relPath}」内容未发生变化，无需写入磁盘。`;
          this.event(s, {
            type: 'agent-item',
            phase: 'completed',
            item: {
              id: toolItemId,
              type: 'toolCall',
              toolName,
              argsSummary,
              path: prepared.relPath,
              status: 'completed',
              summary: `无改动：${prepared.relPath}`,
              outputPreview: msg,
            },
          });
          return msg;
        }

        const decision = await this.waitForLocalApproval(
          s,
          'file',
          'item/fileChange/requestApproval',
          {
            reason:
              toolName === 'write_file'
                ? prepared.isNewFile
                  ? `模型请求在项目中新建文件：${prepared.relPath}`
                  : `模型请求覆盖写入文件：${prepared.relPath}`
                : `模型请求修改本地文件：${prepared.relPath}`,
            cwd: projectRoot,
            path: prepared.relPath,
            isNewFile: prepared.isNewFile,
            addedLines: prepared.addedLines,
            removedLines: prepared.removedLines,
            changes: [
              {
                path: prepared.relPath,
                diff: prepared.unifiedDiff,
                isNewFile: prepared.isNewFile,
              },
            ],
          },
          controller.signal,
        );

        if (decision === 'accept') {
          commitPreparedFileEdit(projectRoot, this.files.data, prepared);
          this.hub.emit({
            type: 'file-saved',
            projectId: s.projectId,
            path: prepared.relPath,
            source: 'agent',
            isNewFile: prepared.isNewFile,
          });
          this.event(s, {
            type: 'agent-item',
            phase: 'completed',
            item: {
              id: toolItemId,
              type: 'toolCall',
              toolName,
              argsSummary,
              path: prepared.relPath,
              diff: prepared.unifiedDiff,
              addedLines: prepared.addedLines,
              removedLines: prepared.removedLines,
              isNewFile: prepared.isNewFile,
              status: 'completed',
              summary: `${prepared.isNewFile ? '已新建' : '已修改'} ${prepared.relPath} (+${prepared.addedLines} / -${prepared.removedLines})`,
            },
          });
          return `用户已批准，文件「${prepared.relPath}」已成功写入磁盘（+${prepared.addedLines} / -${prepared.removedLines} 行）。`;
        }

        if (decision === 'decline') {
          this.event(s, {
            type: 'agent-item',
            phase: 'completed',
            item: {
              id: toolItemId,
              type: 'toolCall',
              toolName,
              argsSummary,
              path: prepared.relPath,
              diff: prepared.unifiedDiff,
              status: 'declined',
              summary: `用户已拒绝修改 ${prepared.relPath}`,
            },
          });
          return `用户已拒绝此次文件写入请求（${prepared.relPath}），磁盘文件未被修改。`;
        }

        this.event(s, {
          type: 'agent-item',
          phase: 'completed',
          item: {
            id: toolItemId,
            type: 'toolCall',
            toolName,
            argsSummary,
            path: prepared.relPath,
            status: 'canceled',
            summary: `已取消修改 ${prepared.relPath}`,
          },
        });
        controller.abort();
        return `用户已取消任务，未写入文件「${prepared.relPath}」。`;
      }

      if (toolName === 'run_command') {
        const command = typeof args.command === 'string' ? args.command.trim() : '';
        if (!command || command.length > 12000) {
          throw Error('请提供 12000 字符内的有效 PowerShell 命令。');
        }

        if (s.permission === 'read-only') {
          const blockedMsg =
            '当前会话权限为只读模式（read-only），禁止执行本机终端命令。请提示用户在界面切换到「允许写入」权限后再重试。';
          this.event(s, {
            type: 'agent-item',
            phase: 'completed',
            item: {
              id: toolItemId,
              type: 'toolCall',
              toolName,
              argsSummary,
              command,
              status: 'blocked',
              summary: '只读模式已阻断命令执行',
              outputPreview: blockedMsg,
            },
          });
          return blockedMsg;
        }

        const decision = await this.waitForLocalApproval(
          s,
          'command',
          'item/commandExecution/requestApproval',
          {
            reason: '模型请求在当前项目根目录执行 PowerShell 命令',
            command,
            cwd: projectRoot,
          },
          controller.signal,
        );

        if (decision === 'accept') {
          const res = await executeRunCommand(projectRoot, command, {
            signal: controller.signal,
            onOutput: (chunk) => {
              this.event(s, {type: 'command-output', itemId: toolItemId, text: chunk});
            },
          });
          this.hub.emit({
            type: 'workspace-refresh',
            projectId: s.projectId,
            source: 'agent-command',
          });
          const ok = res.exitCode === 0 && !res.timedOut && !res.aborted;
          this.event(s, {
            type: 'agent-item',
            phase: 'completed',
            item: {
              id: toolItemId,
              type: 'toolCall',
              toolName,
              argsSummary,
              command,
              exitCode: res.exitCode,
              status: res.aborted ? 'canceled' : ok ? 'completed' : 'error',
              summary: res.timedOut
                ? '命令执行超时已中止'
                : `命令执行结束（退出码 ${res.exitCode ?? '无'}）`,
              outputPreview: res.combined.slice(0, 4000),
            },
          });
          return `命令执行完成（退出码：${res.exitCode ?? '无'}${res.timedOut ? '，超时中止' : ''}）\n${res.combined}`;
        }

        if (decision === 'decline') {
          this.event(s, {
            type: 'agent-item',
            phase: 'completed',
            item: {
              id: toolItemId,
              type: 'toolCall',
              toolName,
              argsSummary,
              command,
              status: 'declined',
              summary: '用户已拒绝执行命令',
            },
          });
          return `用户已拒绝执行命令：${command}`;
        }

        this.event(s, {
          type: 'agent-item',
          phase: 'completed',
          item: {
            id: toolItemId,
            type: 'toolCall',
            toolName,
            argsSummary,
            command,
            status: 'canceled',
            summary: '已取消命令执行',
          },
        });
        controller.abort();
        return `用户已取消任务，未执行命令：${command}`;
      }

      throw Error(
        `未知工具「${toolName}」。仅支持 list_directory、read_file、search_files、edit_file、write_file、run_command。`,
      );
    } catch (err) {
      const errMsg = (err as Error).message || '工具执行失败';
      this.event(s, {
        type: 'agent-item',
        phase: 'completed',
        item: {
          id: toolItemId,
          type: 'toolCall',
          toolName,
          argsSummary,
          path: typeof args.path === 'string' ? args.path : undefined,
          command: typeof args.command === 'string' ? args.command : undefined,
          status: 'error',
          summary: errMsg,
          outputPreview: errMsg,
        },
      });
      return `工具 ${toolName} 执行失败：${errMsg}`;
    }
  }

  async run(id: string, text: string) {
    if (this.transport.switching) throw Error(storageBusy);
    const s = this.session(id);
    if (this.starting.has(id) || ['running', 'canceling'].includes(s.status)) {
      throw Error('当前会话已有任务，请先取消或等待完成。');
    }
    if (typeof text !== 'string' || !text.trim() || text.length > 100000) {
      throw Error('请输入 100000 字符内的任务。');
    }
    this.starting.add(id);
    try {
      const status = await this.status();
      if (!status.loggedIn) throw Error(status.message);
      const p = this.files.project(s.projectId);

      if (this.modelSettings && this.modelSettings.getInternal().mode === 'openai-compatible') {
        s.title = s.title === '新会话' ? text.slice(0, 32) : s.title;
        s.status = 'running';
        s.actualPermission = s.permission;
        const turnId = 'api-' + randomUUID().slice(0, 12);
        s.turnId = turnId;
        this.event(s, {type: 'user-message', text});
        this.event(s, {type: 'turn-started', turnId});
        this.save();

        const controller = new AbortController();
        this.apiAborts.set(id, controller);
        const store = this.modelSettings;
        void this.runOpenAiCompatibleLoop(s, p.name, p.root, controller, store);
        return;
      }

      const scope = this.transport.storage ?? 'system';
      if (s.threadId && (s.threadStorage ?? 'system') !== scope) {
        throw Error('此对话属于另一处 Codex 存储。请在设置中切回原存储继续，或新建对话。');
      }
      const turnCtx = this.researchContext?.buildTurnContext(text, s.projectId);
      const baseInstructions =
        '你是本地项目 coding agent。工作目录是用户选定的项目。可按用户任务读取文件、执行命令和修改文件；遵守官方沙箱和审批。默认不要读取隐藏文件、凭据、认证文件、私钥，不访问项目外数据，除非用户明确请求并完成相应审批。不要把科研知识库示例当成事实来源。Cell-free Massive MIMO 是用户研究画像的默认领域。';
      const turnInputParts: string[] = [];
      if (turnCtx?.skillsBlock) turnInputParts.push(turnCtx.skillsBlock);
      if (turnCtx?.symbolsBlock) turnInputParts.push(turnCtx.symbolsBlock);
      if (turnCtx?.knowledgeBlock) turnInputParts.push(turnCtx.knowledgeBlock);
      const effectiveTurnText =
        turnInputParts.length > 0
          ? `${turnInputParts.join('\n\n')}\n\n【用户问题/指令】\n${text}`
          : text;
      if (!s.threadId) {
        const params: ThreadStartParams = {
          modelProvider: officialProvider,
          model: process.env.RESEARCH_MODEL || undefined,
          cwd: p.root,
          sandbox: s.permission,
          approvalPolicy: 'on-request',
          baseInstructions,
        };
        const r = await this.transport.call('thread/start', params);
        s.threadId = r.thread.id;
        s.threadStorage = scope;
        s.actualPermission = r.sandbox?.type || s.permission;
        this.activeThreads.add(s.threadId!);
        if (r.sandbox?.type === 'dangerFullAccess') {
          throw Error('官方返回完全访问权限，与本客户端权限选择不一致；任务未发送。');
        }
        this.event(s, {
          type: 'session-permission',
          permission: s.permission,
          actualPermission: s.actualPermission,
          cwd: p.root,
        });
      } else if (!this.activeThreads.has(s.threadId)) {
        await this.transport.call('thread/resume', {
          modelProvider: officialProvider,
          threadId: s.threadId,
          cwd: p.root,
          sandbox: s.permission,
          approvalPolicy: 'on-request',
          baseInstructions,
        });
        this.activeThreads.add(s.threadId);
      }
      s.title = s.title === '新会话' ? text.slice(0, 32) : s.title;
      s.status = 'running';
      this.event(s, {type: 'user-message', text});
      const params: TurnStartParams = {
        threadId: s.threadId!,
        cwd: p.root,
        approvalPolicy: 'on-request',
        sandboxPolicy:
          s.permission === 'read-only'
            ? {type: 'readOnly', networkAccess: false}
            : {
                type: 'workspaceWrite',
                writableRoots: [p.root],
                networkAccess: false,
                excludeTmpdirEnvVar: true,
                excludeSlashTmp: true,
              },
        input: [{type: 'text', text: effectiveTurnText, text_elements: []}],
      };
      const r = await this.transport.call('turn/start', params);
      s.turnId = r.turn.id;
      this.save();
      this.event(s, {type: 'turn-started', turnId: s.turnId});
    } catch (e) {
      s.status = 'idle';
      this.event(s, {type: 'agent-error', message: (e as Error).message});
      throw e;
    } finally {
      this.starting.delete(id);
    }
  }

  async cancel(id: string) {
    const s = this.session(id);
    const apiAbort = this.apiAborts.get(id);
    if (apiAbort) {
      s.status = 'canceling';
      this.event(s, {type: 'turn-canceling'});
      for (const [key, a] of this.approvals) {
        if (a.sessionId === id) this.approve(key, 'cancel');
      }
      apiAbort.abort();
      return;
    }
    if (!s.threadId || !s.turnId) {
      if (this.starting.has(id)) throw Error('任务正在建立连接，请在开始后取消。');
      return;
    }
    s.status = 'canceling';
    this.event(s, {type: 'turn-canceling'});
    for (const [key, a] of this.approvals) {
      if (a.sessionId === id) this.approve(key, 'cancel');
    }
    try {
      await this.transport.call('turn/interrupt', {threadId: s.threadId, turnId: s.turnId});
    } catch (e) {
      s.status = 'running';
      this.event(s, {type: 'agent-error', message: (e as Error).message});
      throw e;
    }
  }

  approve(id: string, decision: 'accept' | 'decline' | 'cancel') {
    if (!['accept', 'decline', 'cancel'].includes(decision)) throw Error('审批决定无效。');
    const a = this.approvals.get(id);
    if (!a) throw Error('审批已结束或不存在。');
    const s = this.session(a.sessionId);
    const localResolver = this.localApprovalResolvers.get(id);

    if (decision === 'accept') {
      const root = this.files.project(s.projectId).root;
      const d = a.details;
      if (s.permission === 'read-only' && a.method === 'item/fileChange/requestApproval') {
        throw Error('只读会话不允许批准文件写入，请建立工作区可写会话。');
      }
      if (s.permission === 'read-only' && localResolver && a.method === 'item/commandExecution/requestApproval') {
        throw Error('只读会话不允许批准命令执行，请切换到允许写入权限。');
      }
      if (localResolver) {
        if (d.cwd) {
          const absCwd = resolve(root, d.cwd);
          if (!inside(root, absCwd)) throw Error('审批涉及项目外路径，本版不允许扩展项目边界。');
        }
        for (const c of d.changes || []) {
          if (c?.path) resolveWritablePath(root, c.path);
        }
      } else {
        for (const p of [
          d.cwd,
          d.grantRoot,
          ...(d.changes || []).map((c: any) => c.path),
          ...(d.commandActions || []).map((c: any) => c.path),
        ]) {
          if (p) {
            const absolute = resolve(root, p);
            if (!inside(root, absolute)) throw Error('审批涉及项目外路径，本版不允许扩展项目边界。');
            safePath(root, relative(root, absolute), true);
          }
        }
      }
    }

    this.approvals.delete(id);
    if (localResolver) {
      this.localApprovalResolvers.delete(id);
      this.event(s, {type: 'approval-resolved', approvalId: id, decision});
      localResolver(decision);
      return;
    }

    this.transport.respond(a.requestId, {decision});
    this.event(s, {type: 'approval-resolved', approvalId: id, decision});
  }

  receive(message: any) {
    if (message.id === undefined &&
        ['account/login/completed', 'account/updated'].includes(message.method)) {
      this.account.receive(message.method, message.params);
      return;
    }
    if (message.method === 'bridge/disconnected') {
      this.activeThreads.clear();
      this.account.receive(message.method, message.params);
      for (const s of this.sessions) {
        if (!this.apiAborts.has(s.id) && ['running', 'canceling'].includes(s.status)) {
          s.status = 'idle';
          this.event(s, {
            type: 'agent-error',
            message: '官方 Codex 连接已退出，任务状态无法继续确认。',
          });
        }
      }
      for (const [key] of this.approvals) {
        if (!this.localApprovalResolvers.has(key)) this.approvals.delete(key);
      }
      return;
    }
    const threadId = message.params?.threadId;
    const s = threadId ? this.sessions.find(x => x.threadId === threadId &&
      (x.threadStorage ?? 'system') === (this.transport.storage ?? 'system')) : undefined;
    if (message.id !== undefined) {
      const request = message as ServerRequest;
      if (!s) {
        this.transport.reject(request.id, 'Thread is not owned by this client.');
        return;
      }
      if (
        request.method === 'item/commandExecution/requestApproval' ||
        request.method === 'item/fileChange/requestApproval'
      ) {
        const id = randomUUID();
        const item = [...s.events]
          .reverse()
          .find((e) => e.type === 'agent-item' && (e.item as any)?.id === request.params.itemId)
          ?.item as any;
        const details = {...request.params, changes: item?.changes || []};
        this.approvals.set(id, {
          id,
          requestId: request.id,
          method: request.method,
          sessionId: s.id,
          projectId: s.projectId,
          details,
        });
        this.event(s, {
          type: 'approval',
          approvalId: id,
          kind: request.method.includes('commandExecution') ? 'command' : 'file',
          details,
        });
      } else {
        this.transport.reject(
          request.id,
          'This client supports command and file approvals only; no external credential or token flow.',
        );
        this.event(s, {
          type: 'unsupported-request',
          message: '官方 Agent 请求了本版尚不支持的交互，已拒绝；请调整任务。',
        });
      }
      return;
    }
    if (!s) return;
    const m = message.method;
    const p = message.params || {};
    if (m === 'item/agentMessage/delta') {
      this.event(s, {type: 'agent-delta', itemId: p.itemId, text: p.delta});
    } else if (m === 'item/commandExecution/outputDelta') {
      this.event(s, {type: 'command-output', itemId: p.itemId, text: p.delta});
    } else if (m === 'item/started' || m === 'item/completed') {
      const item = p.item as ThreadItem;
      if (!item || item.type === 'reasoning') return;
      this.event(s, {type: 'agent-item', phase: m === 'item/started' ? 'started' : 'completed', item});
    } else if (m === 'turn/diff/updated') {
      this.event(s, {type: 'agent-diff', diff: p.diff});
    } else if (m === 'turn/started') {
      s.turnId = p.turn?.id;
      s.status = 'running';
      this.event(s, {type: 'turn-started', turnId: s.turnId});
    } else if (m === 'turn/completed') {
      s.status = 'idle';
      delete s.turnId;
      for (const [id, a] of this.approvals) {
        if (a.sessionId === s.id) {
          this.approvals.delete(id);
          this.event(s, {type: 'approval-resolved', approvalId: id, decision: 'expired'});
        }
      }
      this.event(s, {
        type: 'turn-completed',
        status: p.turn?.status,
        error: p.turn?.error ? '官方任务返回错误，请查看执行事件。' : undefined,
      });
    } else if (m === 'error') {
      this.event(s, {type: 'agent-error', message: '官方 Agent 返回执行错误，请检查任务与登录状态。'});
    }
  }

  removeProject(projectId: string) {
    const removedSessions = this.sessions.filter((s) => s.projectId === projectId);
    const removedIds = new Set(removedSessions.map((s) => s.id));
    for (const s of removedSessions) {
      const abort = this.apiAborts.get(s.id);
      if (abort) {
        abort.abort();
        this.apiAborts.delete(s.id);
      }
      this.starting.delete(s.id);
      if (s.threadId) this.activeThreads.delete(s.threadId);
    }
    for (const [key, a] of this.approvals) {
      if (a.projectId === projectId || removedIds.has(a.sessionId)) {
        const localResolver = this.localApprovalResolvers.get(key);
        if (localResolver) {
          this.localApprovalResolvers.delete(key);
          localResolver('cancel');
        } else {
          try {
            this.transport.respond(a.requestId, {decision: 'cancel'});
          } catch {
            // ignore
          }
        }
        this.approvals.delete(key);
      }
    }
    if (removedSessions.length > 0) {
      this.sessions = this.sessions.filter((s) => s.projectId !== projectId);
      this.save();
    }
    return removedSessions.length;
  }

  close() {
    for (const [key, resolver] of this.localApprovalResolvers) {
      this.approvals.delete(key);
      resolver('cancel');
    }
    this.localApprovalResolvers.clear();
    for (const c of this.apiAborts.values()) c.abort();
    this.apiAborts.clear();
    this.account.close();
    this.transport.close();
  }
}

function summarizeToolArgs(toolName: string, args: Record<string, any>): string {
  switch (toolName) {
    case 'list_directory': {
      const p = typeof args.path === 'string' && args.path.trim() ? args.path.trim() : '.';
      const depth = args.maxDepth ? ` (深度 ${args.maxDepth})` : '';
      return `${p}${depth}`;
    }
    case 'read_file': {
      const p = typeof args.path === 'string' ? args.path : '';
      const range =
        args.startLine || args.endLine
          ? `:L${args.startLine || 1}-${args.endLine || ''}`
          : '';
      return `${p}${range}`;
    }
    case 'search_files': {
      const q = typeof args.query === 'string' ? args.query : '';
      const scope = typeof args.path === 'string' && args.path.trim() ? ` @ ${args.path.trim()}` : '';
      return `"${q}"${scope}`;
    }
    case 'edit_file':
    case 'write_file':
      return typeof args.path === 'string' ? args.path : '';
    case 'run_command':
      return typeof args.command === 'string' ? args.command.slice(0, 100) : '';
    default:
      return JSON.stringify(args).slice(0, 100);
  }
}
