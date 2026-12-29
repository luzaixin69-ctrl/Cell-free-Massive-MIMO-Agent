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
    note: '任意支持 /chat/completions 的 OpenAI 兼容中转或自建网关。',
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

export type ChatMessage = {
  role: 'system' | 'user' | 'assistant';
  content: string;
};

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
        ? `已激活 ${presetName}（${this.state.model}），对话、润色与领域问答已统一生效。`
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
    const apiKey = this.effectiveApiKey(draft);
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

  async chatCompletion(
    params: {
      messages: ChatMessage[];
      onDelta?: (text: string) => void;
      signal?: AbortSignal;
      temperature?: number;
    },
    fetchImpl: typeof fetch = fetch,
  ): Promise<string> {
    const check = this.isOpenAiCompatibleReady();
    if (!check.ready) {
      throw Error(`自定义 API 未就绪：${check.reason}`);
    }
    const baseUrl = normalizeBaseUrl(this.state.baseUrl);
    const endpoint = `${baseUrl}/chat/completions`;
    const apiKey = this.effectiveApiKey();
    const headers: Record<string, string> = {'Content-Type': 'application/json'};
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

    const resp = await fetchImpl(endpoint, {
      method: 'POST',
      headers,
      signal: params.signal,
      body: JSON.stringify({
        model: this.state.model,
        messages: params.messages,
        stream: !!params.onDelta,
        temperature: params.temperature ?? 0.2,
      }),
    });

    if (!resp.ok) {
      const errBody = await resp.text().catch(() => '');
      let detail = '';
      try {
        const parsed = JSON.parse(errBody);
        detail = parsed?.error?.message || parsed?.message || '';
      } catch {
        detail = errBody.slice(0, 200);
      }
      throw Error(`API 请求失败 (HTTP ${resp.status})${detail ? '：' + detail : ''}`);
    }

    const contentType = resp.headers.get('content-type') || '';
    if (params.onDelta && contentType.includes('text/event-stream') && resp.body) {
      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let full = '';
      while (true) {
        const {value, done} = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, {stream: true});
        let idx: number;
        while ((idx = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, idx).trim();
          buffer = buffer.slice(idx + 1);
          if (!line.startsWith('data:')) continue;
          const payload = line.slice(5).trim();
          if (!payload || payload === '[DONE]') continue;
          try {
            const chunk = JSON.parse(payload);
            const delta = chunk?.choices?.[0]?.delta?.content;
            if (typeof delta === 'string' && delta) {
              full += delta;
              params.onDelta(delta);
            }
          } catch {
            // ignore malformed sse chunk
          }
        }
      }
      return full;
    }

    const data: any = await resp.json();
    const content = data?.choices?.[0]?.message?.content;
    if (typeof content !== 'string') {
      throw Error('API 返回结构中缺少 choices[0].message.content。');
    }
    if (params.onDelta && content) params.onDelta(content);
    return content;
  }
}
