import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {dirname, join} from 'node:path';

export type ProviderMode = 'codex' | 'openai-compatible';
export type PresetId = 'openai' | 'deepseek' | 'openrouter' | 'ollama' | 'custom';

export type ProviderPreset = {
  id: PresetId;
  name: string;
  baseUrl: string;
  defaultModel: string;
  requiresKey: boolean;
  note: string;
};

export const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    id: 'openai',
    name: 'OpenAI 官方',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    requiresKey: true,
    note: 'OpenAI 官方 API，需填写 sk- 开头的 API Key。',
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    requiresKey: true,
    note: '支持 deepseek-chat / deepseek-reasoner，兼容 OpenAI 协议。',
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'openai/gpt-4o-mini',
    requiresKey: true,
    note: '聚合多家大模型，Model 填写如 openai/gpt-4o-mini 或 anthropic/claude-3.5-sonnet。',
  },
  {
    id: 'ollama',
    name: '本地 Ollama',
    baseUrl: 'http://127.0.0.1:11434/v1',
    defaultModel: 'qwen2.5:14b',
    requiresKey: false,
    note: '本机离线推理，无需 API Key；请先确保本机 Ollama 已启动。',
  },
  {
    id: 'custom',
    name: '自定义兼容 API',
    baseUrl: '',
    defaultModel: '',
    requiresKey: true,
    note: '任意支持 /chat/completions 的 OpenAI / LiteLLM 兼容中转或自建网关。',
  },
];

export type StoredModelSettings = {
  mode: ProviderMode;
  presetId: PresetId;
  baseUrl: string;
  apiKey: string;
  model: string;
  updatedAt?: string;
};

export type PublicModelSettings = {
  mode: ProviderMode;
  presetId: PresetId;
  baseUrl: string;
  model: string;
  hasApiKey: boolean;
  apiKeyMasked: string;
  envApiKeyConfigured: boolean;
  updatedAt?: string;
  presets: ProviderPreset[];
};

export type ToolDefinition = {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
};

export type ToolCall = {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string;
  };
};

export type ChatMessage =
  | {role: 'system' | 'user'; content: string}
  | {role: 'assistant'; content: string | null; tool_calls?: ToolCall[]}
  | {role: 'tool'; tool_call_id: string; name?: string; content: string};

export type ChatCompletionTurnResult = {
  content: string;
  toolCalls: ToolCall[];
  finishReason?: string;
};

export class ToolsUnsupportedError extends Error {
  readonly status: number;
  readonly detail: string;
  constructor(status: number, detail: string) {
    super(
      `当前模型或 API 中转站不支持工具调用 / Function Calling (HTTP ${status})${detail ? '：' + detail : ''}。`,
    );
    this.name = 'ToolsUnsupportedError';
    this.status = status;
    this.detail = detail;
  }
}

export function looksLikeUrlApiKey(raw: string): boolean {
  return /^https?:\/\//i.test((raw || '').trim());
}

export function maskApiKey(key: string): string {
  const trimmed = (key || '').trim();
  if (!trimmed) return '';
  if (trimmed.length <= 8) return `${trimmed.slice(0, 2)}***${trimmed.slice(-2)}`;
  const prefix = trimmed.startsWith('sk-') ? trimmed.slice(0, 6) : trimmed.slice(0, 4);
  return `${prefix}...${trimmed.slice(-4)}`;
}

export function normalizeBaseUrl(raw: string): string {
  const trimmed = (raw || '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw Error('Base URL 格式无效，请输入以 http:// 或 https:// 开头的完整地址。');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw Error('Base URL 仅支持 http:// 或 https:// 协议。');
  }
  return trimmed;
}

export function isLocalUrl(url: string): boolean {
  try {
    const h = new URL(url).hostname.toLowerCase();
    return h === '127.0.0.1' || h === 'localhost' || h === '::1';
  } catch {
    return false;
  }
}

function defaultSettings(): StoredModelSettings {
  return {
    mode: 'codex',
    presetId: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    apiKey: '',
    model: process.env.RESEARCH_MODEL || 'gpt-4o-mini',
  };
}

export class ModelSettingsStore {
  private filePath: string;
  private state: StoredModelSettings;

  constructor(dataDir: string, private envKeySource: () => string | undefined = () => process.env.OPENAI_API_KEY) {
    mkdirSync(dataDir, {recursive: true});
    this.filePath = join(dataDir, 'model-settings.json');
    this.state = this.load();
  }

  private load(): StoredModelSettings {
    const fallback = defaultSettings();
    if (!existsSync(this.filePath)) return fallback;
    try {
      const raw = JSON.parse(readFileSync(this.filePath, 'utf8'));
      const mode: ProviderMode = raw.mode === 'openai-compatible' ? 'openai-compatible' : 'codex';
      const presetId: PresetId = PROVIDER_PRESETS.some((p) => p.id === raw.presetId) ? raw.presetId : 'custom';
      return {
        mode,
        presetId,
        baseUrl: typeof raw.baseUrl === 'string' ? raw.baseUrl : fallback.baseUrl,
        apiKey: typeof raw.apiKey === 'string' ? raw.apiKey : '',
        model: typeof raw.model === 'string' ? raw.model : fallback.model,
        updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : undefined,
      };
    } catch {
      return fallback;
    }
  }

  private save() {
    mkdirSync(dirname(this.filePath), {recursive: true});
    writeFileSync(this.filePath, JSON.stringify(this.state, null, 2), 'utf8');
  }

  getInternal(): StoredModelSettings {
    return {...this.state};
  }

  effectiveApiKey(override?: {apiKey?: string; clearApiKey?: boolean}): string {
    if (override?.clearApiKey) return '';
    if (typeof override?.apiKey === 'string' && override.apiKey.trim()) return override.apiKey.trim();
    if (this.state.apiKey.trim()) return this.state.apiKey.trim();
    // If preset is OpenAI and user configured backend OPENAI_API_KEY env var, allow seamless fallback
    if (this.state.presetId === 'openai' && this.envKeySource()) return this.envKeySource()!.trim();
    return '';
  }

  getPublic(): PublicModelSettings {
    const savedKey = this.state.apiKey.trim();
    const envConfigured = !!this.envKeySource();
    return {
      mode: this.state.mode,
      presetId: this.state.presetId,
      baseUrl: this.state.baseUrl,
      model: this.state.model,
      hasApiKey: !!savedKey,
      apiKeyMasked: savedKey ? maskApiKey(savedKey) : '',
      envApiKeyConfigured: envConfigured,
      updatedAt: this.state.updatedAt,
      presets: PROVIDER_PRESETS,
    };
  }

  update(patch: {
    mode?: ProviderMode;
    presetId?: PresetId;
    baseUrl?: string;
    apiKey?: string;
    clearApiKey?: boolean;
    model?: string;
  }): PublicModelSettings {
    const nextMode: ProviderMode =
      patch.mode === 'openai-compatible' || patch.mode === 'codex' ? patch.mode : this.state.mode;
    const nextPreset: PresetId =
      patch.presetId && PROVIDER_PRESETS.some((p) => p.id === patch.presetId)
        ? patch.presetId
        : this.state.presetId;

    let nextBaseUrl = this.state.baseUrl;
    if (typeof patch.baseUrl === 'string') {
      nextBaseUrl = patch.baseUrl.trim() ? normalizeBaseUrl(patch.baseUrl) : '';
    }
    const nextModel = typeof patch.model === 'string' ? patch.model.trim() : this.state.model;

    let nextApiKey = this.state.apiKey;
    if (patch.clearApiKey === true) {
      nextApiKey = '';
    } else if (typeof patch.apiKey === 'string' && patch.apiKey.trim()) {
      if (looksLikeUrlApiKey(patch.apiKey)) {
        throw Error('API Key 看起来填成了 Base URL（以 http:// 或 https:// 开头），请填写 sk- 开头的密钥。');
      }
      nextApiKey = patch.apiKey.trim();
    }

    if (nextMode === 'openai-compatible') {
      if (!nextBaseUrl) throw Error('启用自定义 API 模式前，请先填写有效的 Base URL。');
      if (!nextModel) throw Error('启用自定义 API 模式前，请先填写 Model 名称。');
    }

    this.state = {
      mode: nextMode,
      presetId: nextPreset,
      baseUrl: nextBaseUrl,
      apiKey: nextApiKey,
      model: nextModel,
      updatedAt: new Date().toISOString(),
    };
    this.save();
    return this.getPublic();
  }

  isOpenAiCompatibleReady(): {ready: boolean; reason?: string} {
    if (this.state.mode !== 'openai-compatible') return {ready: false, reason: '当前为 Codex 订阅模式'};
    if (!this.state.baseUrl.trim()) return {ready: false, reason: '未配置 Base URL'};
    if (!this.state.model.trim()) return {ready: false, reason: '未配置 Model 名称'};
    const key = this.effectiveApiKey();
    const keyOptional = this.state.presetId === 'ollama' || isLocalUrl(this.state.baseUrl);
    if (!key && !keyOptional) return {ready: false, reason: '尚未填写 API Key'};
    return {ready: true};
  }

  buildOpenAiCompatibleStatus() {
    const check = this.isOpenAiCompatibleReady();
    const presetName = PROVIDER_PRESETS.find((p) => p.id === this.state.presetId)?.name || '自定义 API';
    return {
      available: true,
      loggedIn: check.ready,
      providerMode: 'openai-compatible' as const,
      presetId: this.state.presetId,
      modelName: this.state.model,
      baseUrl: this.state.baseUrl,
      mode: check.ready ? `API · ${this.state.model}` : 'API 待配置',
      message: check.ready
        ? `已激活 ${presetName}（${this.state.model}），支持本地文件工具、审批修改、润色与领域问答。`
        : `自定义 API 尚未就绪：${check.reason}。请在“设置 -> 模型与 API”中完善配置。`,
      version: presetName,
    };
  }

  async testOpenAiCompatible(
    draft?: {presetId?: PresetId; baseUrl?: string; apiKey?: string; clearApiKey?: boolean; model?: string},
    fetchImpl: typeof fetch = fetch,
  ): Promise<{ok: boolean; latencyMs: number; message: string; detail?: string}> {
    const started = Date.now();
    const rawBase = typeof draft?.baseUrl === 'string' ? draft.baseUrl : this.state.baseUrl;
    const baseUrl = normalizeBaseUrl(rawBase);
    if (!baseUrl) {
      return {ok: false, latencyMs: 0, message: '请先填写 Base URL 再测试连接。'};
    }
    const model = (typeof draft?.model === 'string' ? draft.model : this.state.model).trim();
    if (!model) {
      return {ok: false, latencyMs: 0, message: '请先填写 Model 名称再测试连接。'};
    }
    const presetId = draft?.presetId || this.state.presetId;
    if (typeof draft?.apiKey === 'string' && looksLikeUrlApiKey(draft.apiKey)) {
      return {
        ok: false,
        latencyMs: 0,
        message: 'API Key 看起来填成了 Base URL，请填写 sk- 开头的密钥。',
      };
    }
    const apiKey = this.effectiveApiKey(draft);
    if (looksLikeUrlApiKey(apiKey)) {
      return {
        ok: false,
        latencyMs: 0,
        message: '当前保存的 API Key 看起来是 Base URL，请重新填写 sk- 开头的密钥。',
      };
    }
    const keyOptional = presetId === 'ollama' || isLocalUrl(baseUrl);
    if (!apiKey && !keyOptional) {
      return {ok: false, latencyMs: 0, message: '未填写 API Key（本地 Ollama 除外，云端接口需要有效密钥）。'};
    }

    const endpoint = `${baseUrl}/chat/completions`;
    const headers: Record<string, string> = {'Content-Type': 'application/json'};
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const resp = await fetchImpl(endpoint, {
        method: 'POST',
        headers,
        signal: controller.signal,
        body: JSON.stringify({
          model,
          messages: [{role: 'user', content: 'Reply with OK'}],
          max_tokens: 8,
          temperature: 0,
        }),
      });
      const latencyMs = Date.now() - started;
      const rawText = await resp.text();
      if (!resp.ok) {
        let errMsg = '';
        try {
          const parsed = JSON.parse(rawText);
          errMsg = parsed?.error?.message || parsed?.message || '';
        } catch {
          errMsg = rawText.slice(0, 160);
        }
        const hint =
          resp.status === 401
            ? '认证失败 (HTTP 401)：请检查 API Key 是否正确或已过期。'
            : resp.status === 404
              ? `接口或模型不存在 (HTTP 404)：请检查 Base URL（${baseUrl}）与 Model（${model}）。`
              : resp.status === 429
                ? '请求被限流或余额不足 (HTTP 429)：请检查账户配额。'
                : `服务返回错误 (HTTP ${resp.status})。`;
        return {ok: false, latencyMs, message: hint, detail: errMsg ? errMsg.slice(0, 220) : undefined};
      }
      let replyModel = model;
      try {
        const data = JSON.parse(rawText);
        if (data?.model) replyModel = String(data.model);
      } catch {
        // non-json ok
      }
      return {
        ok: true,
        latencyMs,
        message: `连接成功！模型 ${replyModel} 响应正常（耗时 ${latencyMs} ms）。`,
      };
    } catch (e) {
      const latencyMs = Date.now() - started;
      const msg = (e as Error).name === 'AbortError' ? '连接超时（超过 15 秒未响应）' : (e as Error).message;
      const localHint = isLocalUrl(baseUrl) ? ' 请确认本地 Ollama / 模型服务已经启动并监听该端口。' : '';
      return {
        ok: false,
        latencyMs,
        message: `网络请求失败：${msg}。${localHint}`,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  async chatCompletionWithTools(
    params: {
      messages: ChatMessage[];
      tools?: ToolDefinition[];
      toolChoice?: 'auto' | 'none';
      onDelta?: (text: string) => void;
      signal?: AbortSignal;
      temperature?: number;
      stream?: boolean;
    },
    fetchImpl: typeof fetch = fetch,
  ): Promise<ChatCompletionTurnResult> {
    const check = this.isOpenAiCompatibleReady();
    if (!check.ready) {
      throw Error(`自定义 API 未就绪：${check.reason}`);
    }
    const baseUrl = normalizeBaseUrl(this.state.baseUrl);
    const endpoint = `${baseUrl}/chat/completions`;
    const apiKey = this.effectiveApiKey();
    if (looksLikeUrlApiKey(apiKey)) {
      throw Error('API Key 看起来填成了 Base URL，请前往“设置 -> 模型与 API”改为 sk- 开头的密钥。');
    }
    const wantStream = params.stream !== undefined ? params.stream : !!params.onDelta;
    const headers: Record<string, string> = {'Content-Type': 'application/json'};
    if (wantStream) headers.Accept = 'text/event-stream';
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

    const payload: Record<string, unknown> = {
      model: this.state.model,
      messages: params.messages,
      stream: wantStream,
      temperature: params.temperature ?? 0.2,
    };
    if (params.tools && params.tools.length > 0) {
      payload.tools = params.tools;
      payload.tool_choice = params.toolChoice ?? 'auto';
    }

    const resp = await fetchImpl(endpoint, {
      method: 'POST',
      headers,
      signal: params.signal,
      body: JSON.stringify(payload),
    });

    if (!resp.ok) {
      const errBody = await resp.text().catch(() => '');
      let detail = '';
      try {
        const parsed = JSON.parse(errBody);
        detail = parsed?.error?.message || parsed?.message || '';
      } catch {
        detail = errBody.slice(0, 240);
      }
      if (
        params.tools &&
        params.tools.length > 0 &&
        (resp.status === 400 || resp.status === 422) &&
        /tool|function|unsupported|not support|does not support|unrecognized|extra_forbidden/i.test(
          detail || errBody,
        )
      ) {
        throw new ToolsUnsupportedError(resp.status, detail);
      }
      throw Error(`API 请求失败 (HTTP ${resp.status})${detail ? '：' + detail : ''}`);
    }

    const contentType = (resp.headers.get('content-type') || '').toLowerCase();
    const isSse = contentType.includes('text/event-stream');

    if (wantStream && resp.body) {
      return parseAutoStreamingResponse(resp.body, isSse, params.onDelta);
    }

    const rawText = await resp.text();
    // Some proxies omit text/event-stream Content-Type even when returning SSE data: lines
    if (rawText.trimStart().startsWith('data:')) {
      return parseSseChatCompletionText(rawText, params.onDelta);
    }

    let data: any;
    try {
      data = JSON.parse(rawText);
    } catch {
      throw Error(`API 返回了非 JSON 响应：${rawText.slice(0, 200)}`);
    }
    return extractNonStreamingCompletion(data, params.onDelta);
  }

  async chatCompletion(
    params: {
      messages: ChatMessage[];
      onDelta?: (text: string) => void;
      signal?: AbortSignal;
      temperature?: number;
    },
    fetchImpl: typeof fetch = fetch,
  ): Promise<string> {
    const res = await this.chatCompletionWithTools(params, fetchImpl);
    return res.content;
  }
}

type PartialToolCall = {
  index?: number;
  id: string;
  name: string;
  arguments: string;
};

function mergeStreamToolCallDelta(calls: PartialToolCall[], deltaTc: any) {
  if (!deltaTc || typeof deltaTc !== 'object') return;
  const hasIndex = typeof deltaTc.index === 'number' && Number.isInteger(deltaTc.index) && deltaTc.index >= 0;
  const incomingId = typeof deltaTc.id === 'string' && deltaTc.id.trim() ? deltaTc.id.trim() : '';
  const incomingName =
    typeof deltaTc.function?.name === 'string' ? deltaTc.function.name : '';
  const incomingArgsRaw = deltaTc.function?.arguments;
  const incomingArgs =
    typeof incomingArgsRaw === 'string'
      ? incomingArgsRaw
      : incomingArgsRaw !== undefined && incomingArgsRaw !== null
        ? JSON.stringify(incomingArgsRaw)
        : '';

  let slot: PartialToolCall | undefined;
  if (hasIndex) {
    slot = calls.find((c) => c.index === deltaTc.index);
  }
  if (!slot && incomingId) {
    slot = calls.find((c) => c.id === incomingId);
  }
  if (!slot && !hasIndex && !incomingId && calls.length > 0) {
    const last = calls[calls.length - 1];
    // If a proxy omits both index and id on continuation chunks, attach to last slot unless a new tool name clearly starts after valid JSON
    const lastLooksComplete = last.name.length > 0 && looksLikeCompleteJsonObject(last.arguments);
    if (!(incomingName && lastLooksComplete)) {
      slot = last;
    }
  }

  if (!slot) {
    slot = {
      index: hasIndex ? deltaTc.index : calls.length,
      id: incomingId || `call_${calls.length + 1}`,
      name: '',
      arguments: '',
    };
    calls.push(slot);
  }

  if (incomingId) slot.id = incomingId;
  if (incomingName) {
    if (!slot.name) {
      slot.name = incomingName;
    } else if (slot.name !== incomingName && !incomingName.startsWith(slot.name)) {
      // Handles chunked function names without duplicating proxies that repeat the full name
      slot.name += incomingName;
    } else if (incomingName.length > slot.name.length && incomingName.startsWith(slot.name)) {
      slot.name = incomingName;
    }
  }
  if (incomingArgs) {
    slot.arguments += incomingArgs;
  }
}

function looksLikeCompleteJsonObject(raw: string): boolean {
  const s = raw.trim();
  if (!s.startsWith('{') || !s.endsWith('}')) return false;
  try {
    const parsed = JSON.parse(s);
    return parsed !== null && typeof parsed === 'object';
  } catch {
    return false;
  }
}

function normalizeContentField(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part: any) => (typeof part === 'string' ? part : typeof part?.text === 'string' ? part.text : ''))
      .join('');
  }
  return '';
}

function finalizeToolCalls(calls: PartialToolCall[]): ToolCall[] {
  return calls
    .filter((c) => c.name.trim().length > 0)
    .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
    .map((c, idx) => ({
      id: c.id || `call_${idx + 1}`,
      type: 'function',
      function: {
        name: c.name.trim(),
        arguments: c.arguments || '{}',
      },
    }));
}

function processSseLine(
  line: string,
  state: {content: string; calls: PartialToolCall[]; finishReason?: string},
  onDelta?: (text: string) => void,
) {
  const trimmed = line.trim();
  if (!trimmed.startsWith('data:')) return;
  const payload = trimmed.slice(5).trim();
  if (!payload || payload === '[DONE]') return;
  let chunk: any;
  try {
    chunk = JSON.parse(payload);
  } catch {
    return;
  }
  const choice = chunk?.choices?.[0];
  if (!choice) return;
  if (typeof choice.finish_reason === 'string' && choice.finish_reason) {
    state.finishReason = choice.finish_reason;
  }

  const delta = choice.delta;
  if (delta && typeof delta === 'object') {
    const text = normalizeContentField(delta.content);
    if (text) {
      state.content += text;
      onDelta?.(text);
    }
    if (Array.isArray(delta.tool_calls)) {
      for (const tc of delta.tool_calls) {
        mergeStreamToolCallDelta(state.calls, tc);
      }
    } else if (delta.function_call && typeof delta.function_call === 'object') {
      mergeStreamToolCallDelta(state.calls, {index: 0, id: 'call_legacy_0', function: delta.function_call});
    }
    return;
  }

  // Some proxies send a non-delta message object inside an SSE frame
  if (choice.message && typeof choice.message === 'object') {
    const text = normalizeContentField(choice.message.content);
    if (text && !state.content) {
      state.content += text;
      onDelta?.(text);
    }
    if (Array.isArray(choice.message.tool_calls)) {
      for (let i = 0; i < choice.message.tool_calls.length; i++) {
        const tc = choice.message.tool_calls[i];
        mergeStreamToolCallDelta(state.calls, {index: i, ...tc});
      }
    } else if (choice.message.function_call) {
      mergeStreamToolCallDelta(state.calls, {
        index: 0,
        id: 'call_legacy_0',
        function: choice.message.function_call,
      });
    }
  }
}

async function parseAutoStreamingResponse(
  body: ReadableStream<Uint8Array>,
  declaredSse: boolean,
  onDelta?: (text: string) => void,
): Promise<ChatCompletionTurnResult> {
  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let mode: 'sse' | 'json' | 'detecting' = declaredSse ? 'sse' : 'detecting';
  const state: {content: string; calls: PartialToolCall[]; finishReason?: string} = {
    content: '',
    calls: [],
  };

  const drainSseLines = () => {
    let idx: number;
    while ((idx = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, idx).replace(/\r$/, '');
      buffer = buffer.slice(idx + 1);
      processSseLine(line, state, onDelta);
    }
  };

  while (true) {
    const {value, done} = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, {stream: true});

    if (mode === 'detecting') {
      const trimmed = buffer.trimStart();
      if (!trimmed) continue;
      if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
        mode = 'json';
      } else if (
        trimmed.startsWith('data:') ||
        trimmed.startsWith('event:') ||
        trimmed.startsWith(':')
      ) {
        mode = 'sse';
      } else if (trimmed.length >= 16) {
        mode = trimmed.includes('data:') ? 'sse' : 'json';
      }
    }

    if (mode === 'sse') {
      drainSseLines();
    }
  }

  buffer += decoder.decode();

  if (mode === 'detecting') {
    const trimmed = buffer.trimStart();
    mode = trimmed.startsWith('data:') || trimmed.startsWith('event:') || trimmed.startsWith(':')
      ? 'sse'
      : 'json';
  }

  if (mode === 'sse') {
    drainSseLines();
    if (buffer.trim()) {
      processSseLine(buffer.replace(/\r$/, ''), state, onDelta);
    }
    return {
      content: state.content,
      toolCalls: finalizeToolCalls(state.calls),
      finishReason: state.finishReason,
    };
  }

  if (buffer.trimStart().startsWith('data:')) {
    return parseSseChatCompletionText(buffer, onDelta);
  }

  let data: any;
  try {
    data = JSON.parse(buffer);
  } catch {
    throw Error(`API 返回了非 JSON 响应：${buffer.slice(0, 200)}`);
  }
  return extractNonStreamingCompletion(data, onDelta);
}

function parseSseChatCompletionText(
  rawText: string,
  onDelta?: (text: string) => void,
): ChatCompletionTurnResult {
  const state: {content: string; calls: PartialToolCall[]; finishReason?: string} = {
    content: '',
    calls: [],
  };
  for (const line of rawText.split(/\r?\n/)) {
    processSseLine(line, state, onDelta);
  }
  return {
    content: state.content,
    toolCalls: finalizeToolCalls(state.calls),
    finishReason: state.finishReason,
  };
}

function extractNonStreamingCompletion(
  data: any,
  onDelta?: (text: string) => void,
): ChatCompletionTurnResult {
  const choice = data?.choices?.[0];
  const msg = choice?.message;
  if (!msg || typeof msg !== 'object') {
    throw Error('API 返回结构中缺少 choices[0].message。');
  }
  const content = normalizeContentField(msg.content);
  const calls: PartialToolCall[] = [];
  if (Array.isArray(msg.tool_calls)) {
    for (let i = 0; i < msg.tool_calls.length; i++) {
      const tc = msg.tool_calls[i];
      mergeStreamToolCallDelta(calls, {index: i, ...tc});
    }
  } else if (msg.function_call && typeof msg.function_call === 'object') {
    mergeStreamToolCallDelta(calls, {index: 0, id: 'call_legacy_0', function: msg.function_call});
  }
  const toolCalls = finalizeToolCalls(calls);
  if (content && onDelta) onDelta(content);
  return {
    content,
    toolCalls,
    finishReason: typeof choice?.finish_reason === 'string' ? choice.finish_reason : undefined,
  };
}
