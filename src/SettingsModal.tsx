import {useEffect, useState} from 'react';
import type {ModelConnection} from './useModelConnection';
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Palette,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import {
  ACCENT_OPTIONS,
  DEFAULT_PREFS,
  FONT_SIZE_OPTIONS,
  THEME_OPTIONS,
  type UiPreferences,
} from './theme';

export type SettingsTab = 'appearance' | 'model' | 'profile';

export type ProviderPreset = {
  id: 'openai' | 'deepseek' | 'openrouter' | 'ollama' | 'custom';
  name: string;
  baseUrl: string;
  defaultModel: string;
  requiresKey: boolean;
  note: string;
};

export type PublicModelSettings = {
  mode: 'codex' | 'openai-compatible';
  presetId: ProviderPreset['id'];
  baseUrl: string;
  model: string;
  hasApiKey: boolean;
  apiKeyMasked: string;
  envApiKeyConfigured: boolean;
  updatedAt?: string;
  presets: ProviderPreset[];
};


async function apiJson<T = any>(path: string, body?: unknown, method?: string): Promise<T> {
  const r = await fetch('/api' + path, {
    method: method || (body === undefined ? 'GET' : 'POST'),
    headers: {'Content-Type': 'application/json'},
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await r.json();
  if (!r.ok) throw Error(data.error || '请求失败');
  return data;
}

export default function SettingsModal({
  initialTab,
  prefs,
  onChangePrefs,
  connection,
  profile,
  onProfileChange,
  onSaveProfile,
  onNotify,
  onClose,
}: {
  initialTab: SettingsTab;
  prefs: UiPreferences;
  onChangePrefs: (next: UiPreferences) => void;
  connection: ModelConnection;
  profile: {name: string; focus: string; terms: string; notes?: string} | undefined;
  onProfileChange: (next: any) => void;
  onSaveProfile: () => Promise<void>;
  onNotify: (msg: string) => void;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<SettingsTab>(initialTab);
  const [settings, setSettings] = useState<PublicModelSettings>();
  const [mode, setMode] = useState<'codex' | 'openai-compatible'>('codex');
  const [presetId, setPresetId] = useState<ProviderPreset['id']>('openai');
  const [baseUrl, setBaseUrl] = useState('https://api.openai.com/v1');
  const [modelName, setModelName] = useState('gpt-4o-mini');
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [clearApiKey, setClearApiKey] = useState(false);

  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ok: boolean; message: string; detail?: string; latencyMs?: number}>();
  const [formError, setFormError] = useState('');
  const [writableAttempt, setWritableAttempt] = useState<string>();
  const {model, codex, login, waiting, link, authorizing, refresh} = connection;
  const switchError = codex?.storageFailure?.message;
  const readOnly = codex?.readOnly && (!login || login.id !== writableAttempt);
  const independent = codex?.storage === 'private';
  const usingCodexKey = codex?.accountType === 'apiKey';
  const codexMessage = usingCodexKey && !switchError && !codex?.readOnly
    ? '本机 Codex 正使用 API key，尚未识别 ChatGPT 订阅。要改用订阅，请通过官方链接或设备码授权，确认显示 ChatGPT 和套餐后再使用。'
    : codex?.message;
  const loginAction = async (action: Parameters<ModelConnection['authorize']>[0]) => {
    if (action === 'storage' && !window.confirm(
      (independent ? '切回本机原有 Codex 存储？' : '切换到工作台独立存储？首次使用需重新授权。若组织要求只读，请取消并联系管理员。') +
      '这会切换整个工作台的 Codex 连接并记住选择。已有登录不会被复制或退出，旧对话保留，切回原存储可继续原线程。'
    )) return;
    if (action === 'api' && codex?.accountType === 'chatgpt' &&
        !window.confirm('这会将当前存储中的 Codex 从 ChatGPT 登录切换为后端 API key。确认切换吗？')) return;
    if (action === 'storage') setWritableAttempt(undefined);
    setFormError('');
    setTestResult(undefined);
    try {
      await connection.authorize(action);
    } catch (e) {
      setFormError((e as Error).message);
    }
  };

  const loadSettings = async (signal: AbortSignal) => {
    try {
      const data = await apiJson<PublicModelSettings>('/ide/settings/model');
      if (signal.aborted) return;
      setSettings(data);
      setMode(data.mode);
      setPresetId(data.presetId);
      setBaseUrl(data.baseUrl);
      setModelName(data.model);
      setApiKeyInput('');
      setClearApiKey(false);
    } catch (e) {
      setFormError((e as Error).message);
    }
  };

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    const controller = new AbortController();
    void loadSettings(controller.signal);
    return () => controller.abort();
  }, []);

  const applyPreset = (p: ProviderPreset) => {
    setPresetId(p.id);
    if (p.baseUrl) setBaseUrl(p.baseUrl);
    if (p.defaultModel) setModelName(p.defaultModel);
    setTestResult(undefined);
    setFormError('');
  };

  const apiKeyLooksLikeUrl = /^https?:\/\//i.test(apiKeyInput.trim());

  const handleSaveModel = async () => {
    if (mode === 'openai-compatible' && apiKeyLooksLikeUrl) {
      setFormError('这里看起来填成了 Base URL，请填写 sk- 开头的密钥。');
      return;
    }
    setBusy(true);
    setFormError('');
    try {
      const res = await apiJson<{settings: PublicModelSettings}>(
        '/ide/settings/model',
        mode === 'codex' ? {mode} : {
          mode,
          presetId,
          baseUrl,
          model: modelName,
          apiKey: apiKeyInput.trim() || undefined,
          clearApiKey,
        },
        'PUT',
      );
      setSettings(res.settings);
      if (mode === 'openai-compatible') {
        setApiKeyInput('');
        setClearApiKey(false);
      }
      await refresh(true);
      onNotify(
        mode === 'openai-compatible'
          ? `已保存并激活自定义 API（${res.settings.model}），本地文件工具、对话、润色与问答已同步生效。`
          : '已切换为 Codex 本机订阅模式。',
      );
    } catch (e) {
      setFormError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleTestConnection = async () => {
    if (mode === 'openai-compatible' && apiKeyLooksLikeUrl) {
      setTestResult({
        ok: false,
        message: '这里看起来填成了 Base URL，请填写 sk- 开头的密钥。',
      });
      return;
    }
    setTesting(true);
    setFormError('');
    setTestResult(undefined);
    try {
      if (mode === 'codex') {
        await refresh(true);
        return;
      }
      setTestResult(await apiJson('/ide/settings/model/test', {
        mode, presetId, baseUrl, model: modelName,
        apiKey: apiKeyInput.trim() || undefined, clearApiKey,
      }));
    } catch (e) {
      setTestResult({ok: false, message: (e as Error).message});
    } finally {
      setTesting(false);
    }
  };

  const currentPreset = settings?.presets.find((p) => p.id === presetId);

  return (
    <div className="modal-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <section className="settings-modal" role="dialog" aria-modal="true" aria-labelledby="settings-heading">
        <div className="settings-header">
          <div>
            <h2 id="settings-heading">工作台设置</h2>
            <p>自定义界面配色、编辑器与终端主题，以及 Codex / OpenAI 兼容 API 连接。</p>
          </div>
          <button className="icon-close" onClick={onClose} aria-label="关闭设置">
            <X size={20} />
          </button>
        </div>

        <div className="settings-body">
          <nav className="settings-nav" aria-label="设置分类">
            <button
              className={tab === 'appearance' ? 'active' : ''}
              onClick={() => setTab('appearance')}
            >
              <Palette size={17} />
              <span>外观与配色</span>
            </button>
            <button
              className={tab === 'model' ? 'active' : ''}
              onClick={() => setTab('model')}
            >
              <Cpu size={17} />
              <span>模型与 API</span>
            </button>
            <button
              className={tab === 'profile' ? 'active' : ''}
              onClick={() => setTab('profile')}
            >
              <SlidersHorizontal size={17} />
              <span>研究画像</span>
            </button>
          </nav>

          <div className="settings-content">
            {tab === 'appearance' && (
              <div className="settings-pane">
                <div className="settings-section-head">
                  <div>
                    <h3>界面配色主题</h3>
                    <p>实时生效并同步联动 Monaco 代码编辑器与底部终端配色，刷新页面自动保留。</p>
                  </div>
                  <button
                    className="ghost-btn"
                    onClick={() => {
                      onChangePrefs(DEFAULT_PREFS);
                      onNotify('已恢复默认外观配色与字号。');
                    }}
                  >
                    <RotateCcw size={14} /> 恢复默认
                  </button>
                </div>

                <div className="theme-grid">
                  {THEME_OPTIONS.map((t) => {
                    const selected = prefs.theme === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        className={`theme-card ${selected ? 'selected' : ''}`}
                        onClick={() => onChangePrefs({...prefs, theme: t.id})}
                        aria-pressed={selected}
                      >
                        <div
                          className="theme-swatch"
                          style={{
                            background: t.preview.bg,
                            borderColor: t.preview.border,
                          }}
                        >
                          <span
                            className="swatch-side"
                            style={{background: t.preview.sidebar, borderRightColor: t.preview.border}}
                          />
                          <span className="swatch-main">
                            <i style={{background: t.preview.text, width: '62%'}} />
                            <i style={{background: t.preview.muted, width: '84%', opacity: 0.65}} />
                            <i style={{background: 'var(--accent)', width: '42%'}} />
                          </span>
                        </div>
                        <div className="theme-meta">
                          <strong>{t.name}</strong>
                          <small>{t.desc}</small>
                        </div>
                      </button>
                    );
                  })}
                </div>

                <div className="settings-block">
                  <h3>强调色</h3>
                  <div className="accent-row">
                    {ACCENT_OPTIONS.map((a) => {
                      const active = prefs.accent === a.id;
                      return (
                        <button
                          key={a.id}
                          type="button"
                          className={`accent-pill ${active ? 'selected' : ''}`}
                          onClick={() => onChangePrefs({...prefs, accent: a.id})}
                          aria-pressed={active}
                        >
                          <span
                            className="accent-dot"
                            style={{background: prefs.theme === 'dark' ? a.darkSwatch : a.swatch}}
                          />
                          <span>{a.name}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="settings-block">
                  <h3>正文字号</h3>
                  <div className="fontsize-row">
                    {FONT_SIZE_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        className={`size-pill ${prefs.fontSize === opt.value ? 'selected' : ''}`}
                        onClick={() => onChangePrefs({...prefs, fontSize: opt.value})}
                        aria-pressed={prefs.fontSize === opt.value}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {tab === 'model' && (
              <div className="settings-pane">
                <div className="active-model-strip">
                  <span className={`status-led ${model.loggedIn ? 'ok' : 'warn'}`} />
                  <div>
                    <strong>当前激活：{model.mode}</strong>
                    <small>{model.providerMode === 'codex' ? codexMessage : model.message}</small>
                    {mode === 'openai-compatible' && model.providerMode === 'openai-compatible' && codex && (
                      <small>官方 Codex · {codex.mode}。{login?.message || codexMessage} 如需使用，请选择并保存 Codex 模式。</small>
                    )}
                  </div>
                </div>

                <h3>运行模式</h3>
                <div className="mode-cards">
                  <button
                    type="button"
                    disabled={!settings || busy || testing}
                    className={`mode-card ${mode === 'codex' ? 'selected' : ''}`}
                    onClick={() => {
                      setMode('codex');
                      setTestResult(undefined);
                      setFormError('');
                    }}
                  >
                    <strong>Codex 本机订阅模式</strong>
                    <small>使用本机 Codex 的官方 OpenAI 提供方，不更改 CLI 默认配置。</small>
                  </button>
                  <button
                    type="button"
                    disabled={!settings || busy || testing}
                    className={`mode-card ${mode === 'openai-compatible' ? 'selected' : ''}`}
                    onClick={() => {
                      setMode('openai-compatible');
                      setTestResult(undefined);
                      setFormError('');
                    }}
                  >
                    <strong>自定义 OpenAI 兼容 API</strong>
                    <small>支持 OpenAI、LiteLLM、DeepSeek、OpenRouter、本地 Ollama 等，完整支持本地读写与审批。</small>
                  </button>
                </div>

                {formError && formError !== login?.message && formError !== switchError && <div className="tool-alert error">{formError}</div>}

                {connection.error && <div className="tool-alert error" role="alert">{connection.error}</div>}
                {mode === 'codex' ? (
                  <div className="provider-box">
                    {codex?.storage && (
                      <div className="codex-action-list">
                        <strong>登录存储 · {independent ? '工作台独立' : '本机原有'}</strong>
                        <small>{independent
                          ? '官方 CLI 在当前用户的工作台专用目录保存登录。可新建对话，原线程需切回原存储继续。'
                          : '若凭据只读，请先确认已切换到“工作台独立”再授权。组织限制请联系管理员。'}</small>
                        {switchError && <div role="alert" className="tool-alert error">{switchError}</div>}
                        <button type="button" disabled={authorizing || waiting || busy || testing}
                          onClick={() => loginAction('storage')}>
                          {switchError ? (independent ? '重试切回本机原有存储' : '重试切换到工作台独立存储')
                            : independent ? '切回本机原有存储' : '使用工作台独立存储'}
                        </button>
                        {switchError && <button type="button" disabled={authorizing || waiting || busy || testing}
                          onClick={() => loginAction('storage/dismiss')}>
                          放弃切换，继续使用{independent ? '工作台独立存储' : '本机原有存储'}
                        </button>}
                      </div>
                    )}
                    <div role="status">
                      <strong>官方 Codex · {codex?.mode ?? '正在检测'}</strong>
                      {login?.phase !== 'verifying' && login?.message !== codexMessage && <p>{codexMessage}</p>}
                      {codex?.version && <small>{codex.version}</small>}
                    </div>
                    {model.providerMode === 'openai-compatible' && !switchError && !codex?.readOnly && (
                      <small>当前仍使用自定义 API。{codex?.accountType === 'chatgpt' ? '已识别 ChatGPT，无需重复登录。' : '核实授权后'}请点“保存并切换至 Codex 模式”，已保存的 API 配置会保留。</small>
                    )}
                    {login && (
                      <div role="status" className={`tool-alert ${login.phase === 'confirmed' ? 'ok' : waiting ? '' : 'error'}`}>
                        {login.message}
                        {waiting && ' 本次等待截至 ' + new Date(login.expiresAt).toLocaleTimeString() + '。'}
                      </div>
                    )}
                    <div className="codex-action-list">
                      {authorizing ? <span role="status">正在联系官方 Codex…</span> : waiting && login ? (
                        <>
                          {link && link.id === login.id && login.phase === 'pending' && (
                            <>
                              <a className="inline-ext-link" href={link.url} target="_blank" rel="noopener noreferrer">
                                前往官方页面完成登录 <ExternalLink size={14} />
                              </a>
                              {link.userCode && <div>一次性设备码 <strong className="device-code">{link.userCode}</strong>，仅在官方页面输入，切勿转发。</div>}
                            </>
                          )}
                          {!link && login.phase === 'pending' && <small>请继续在原授权页操作。若已关闭，请取消后重试。</small>}
                          <button type="button" onClick={() => loginAction('cancel')}>
                            {login.phase === 'verifying' ? '停止核实' : '取消授权'}
                          </button>
                        </>
                      ) : switchError ? (
                        <small>重新核实授权只检查当前账号。请重试切换或明确放弃切换，暂不向当前存储发起登录。</small>
                      ) : connection.error || !codex?.available ? (
                        <small>请先确认存储可用，再点“重新核实授权”。</small>
                      ) : codex?.issue === 'providerMismatch' ? (
                        <small>请先解决提供方不匹配，再点“重新核实授权”。</small>
                      ) : readOnly ? (
                        <button type="button" disabled={busy || testing} onClick={() => setWritableAttempt(login?.id)}>
                          已确认当前存储恢复可写，显示登录选项
                        </button>
                      ) : (
                        <>
                          <button type="button" disabled={!settings || busy} onClick={() => loginAction('chatgpt')}>
                            {usingCodexKey ? '获取 ChatGPT 官方登录链接，改用订阅' : login || codex?.loggedIn ? '重新获取 ChatGPT 官方登录链接' : '获取 ChatGPT 官方登录链接'}
                          </button>
                          <button type="button" disabled={!settings || busy} onClick={() => loginAction('chatgptDeviceCode')}>
                            使用官方设备码登录
                          </button>
                          {settings?.envApiKeyConfigured && (
                            <button type="button" disabled={busy} onClick={() => loginAction('api')}>
                              改用后端 OPENAI_API_KEY 登录 Codex（切换当前存储的登录方式）
                            </button>
                          )}
                        </>
                      )}
                    </div>
                    <small>仅识别工作台的官方 Codex 连接。Orca 托管账号与系统登录可能不同。
                      {!switchError && !codex?.readOnly && codex?.available &&
                        '若浏览器回调失败，可尝试设备码，需 CLI 支持并在 ChatGPT 安全设置中启用，工作区账号需管理员允许。'}
                    </small>
                  </div>
                ) : (
                  <div className="provider-box">
                    <label className="field-label">常用服务商一键预设</label>
                    <div className="preset-row">
                      {(settings?.presets || []).map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          className={`preset-chip ${presetId === p.id ? 'selected' : ''}`}
                          onClick={() => applyPreset(p)}
                        >
                          {p.name}
                        </button>
                      ))}
                    </div>
                    {currentPreset && <small className="preset-note">{currentPreset.note}</small>}

                    <div className="api-form-grid">
                      <label>
                        <span>Base URL</span>
                        <input
                          value={baseUrl}
                          onChange={(e) => {
                            setBaseUrl(e.target.value);
                            setTestResult(undefined);
                          }}
                          placeholder="例如 https://api.openai.com/v1"
                          spellCheck={false}
                        />
                      </label>

                      <label>
                        <span>Model 名称</span>
                        <input
                          value={modelName}
                          onChange={(e) => {
                            setModelName(e.target.value);
                            setTestResult(undefined);
                          }}
                          placeholder="例如 gpt-4o-mini / deepseek-chat / qwen2.5:14b"
                          spellCheck={false}
                        />
                      </label>

                      <label className="full-span">
                        <span className="key-label-row">
                          <span>API Key {presetId === 'ollama' ? '（本地 Ollama 可留空）' : ''}</span>
                          {settings?.hasApiKey && !clearApiKey && (
                            <span className="masked-badge">
                              <KeyRound size={12} /> 已配置：{settings.apiKeyMasked}
                            </span>
                          )}
                          {!settings?.hasApiKey &&
                            !clearApiKey &&
                            presetId === 'openai' &&
                            settings?.envApiKeyConfigured && (
                              <span className="masked-badge">
                                <KeyRound size={12} /> 已检测到后端环境变量 OPENAI_API_KEY
                              </span>
                            )}
                          {clearApiKey && <span className="masked-badge cleared">保存后将清空已存密钥</span>}
                        </span>
                        <div className="key-input-row">
                          <input
                            type={showKey ? 'text' : 'password'}
                            className={apiKeyLooksLikeUrl ? 'input-invalid' : ''}
                            value={apiKeyInput}
                            onChange={(e) => {
                              setApiKeyInput(e.target.value);
                              if (e.target.value) setClearApiKey(false);
                              setTestResult(undefined);
                              setFormError('');
                            }}
                            placeholder={
                              settings?.hasApiKey && !clearApiKey
                                ? '留空表示保持当前已保存密钥，或输入新密钥覆盖'
                                : '输入 sk-... 密钥（仅保存在本机 data 目录）'
                            }
                            autoComplete="off"
                            spellCheck={false}
                          />
                          <button
                            type="button"
                            className="icon-inline-btn"
                            aria-label={showKey ? '隐藏输入' : '显示输入'}
                            onClick={() => setShowKey(!showKey)}
                          >
                            {showKey ? <EyeOff size={16} /> : <Eye size={16} />}
                          </button>
                          {settings?.hasApiKey && (
                            <button
                              type="button"
                              className="icon-inline-btn danger"
                              title="清空已保存的 API Key"
                              onClick={() => {
                                setApiKeyInput('');
                                setClearApiKey(true);
                                setTestResult(undefined);
                              }}
                            >
                              <Trash2 size={15} /> 清空
                            </button>
                          )}
                        </div>
                        {apiKeyLooksLikeUrl && (
                          <div className="api-key-warning" role="alert">
                            <AlertTriangle size={15} />
                            <span>这里看起来填成了 Base URL，请填写 sk- 开头的密钥</span>
                          </div>
                        )}
                      </label>
                    </div>
                  </div>
                )}

                {testResult && (
                  <div className={`tool-alert ${testResult.ok ? 'ok' : 'error'}`}>
                    <div className="test-res-row">
                      {testResult.ok ? <CheckCircle2 size={16} /> : <XCircle size={16} />}
                      <div>
                        <strong>{testResult.message}</strong>
                        {testResult.detail && <div className="test-detail">{testResult.detail}</div>}
                      </div>
                    </div>
                  </div>
                )}

                <div className="settings-footer-bar">
                  <button type="button" onClick={handleTestConnection} disabled={!settings || testing || busy || authorizing}>
                    <RefreshCw size={15} className={testing ? 'spin' : ''} />
                    {testing ? '正在检查…' : mode === 'codex' ? '重新核实授权' : '测试连接'}
                  </button>
                  <button type="button" className="primary" onClick={handleSaveModel} disabled={!settings || busy || testing || authorizing}>
                    {busy ? '正在保存…' : mode === 'openai-compatible' ? '保存并激活 API 模式' : '保存并切换至 Codex 模式'}
                  </button>
                </div>

                <div className="security-note">
                  <ShieldCheck size={16} />
                  <span>
                    安全说明：API 配置保存在本地 <code>data/model-settings.json</code>（已加入 <code>.gitignore</code>，绝不提交到 Git）。界面仅展示脱敏标识，不回显完整密钥。
                  </span>
                </div>
              </div>
            )}

            {tab === 'profile' && (
              <div className="settings-pane">
                <h3>Cell-free 研究画像</h3>
                <p>用于记录你的研究主题、关注方向与常用术语约定，仅保存在本机应用数据目录。</p>
                {profile && (
                  <div className="profile-form">
                    <label>
                      <span>研究项目名称</span>
                      <input
                        value={profile.name}
                        onChange={(e) => onProfileChange({...profile, name: e.target.value})}
                      />
                    </label>
                    <label>
                      <span>研究关注点</span>
                      <textarea
                        value={profile.focus}
                        onChange={(e) => onProfileChange({...profile, focus: e.target.value})}
                      />
                    </label>
                    <label>
                      <span>术语约定</span>
                      <textarea
                        value={profile.terms}
                        onChange={(e) => onProfileChange({...profile, terms: e.target.value})}
                      />
                    </label>
                    <div className="settings-footer-bar">
                      <button
                        type="button"
                        className="primary"
                        disabled={busy}
                        onClick={async () => {
                          setBusy(true);
                          try {
                            await onSaveProfile();
                          } finally {
                            setBusy(false);
                          }
                        }}
                      >
                        保存研究画像
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
