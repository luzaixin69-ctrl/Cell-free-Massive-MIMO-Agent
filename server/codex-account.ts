import {randomUUID} from 'node:crypto';
import type {AgentTransport} from './agent.ts';
import {homeError, homeFileError, policyError, protocolError, storageError, type CodexStorage} from './codex-storage.ts';

type LoginType = 'chatgpt' | 'chatgptDeviceCode';
type Phase = 'pending' | 'verifying' | 'confirmed' | 'failed' | 'canceled' | 'expired';
type Attempt = {
  id: string;
  type: LoginType;
  expiresAt: number;
  phase: Phase;
  message: string;
};

const lifetime = 5 * 60_000;
const verificationWindow = 10_000;

const readonlyError = {
  system: '本机原有存储的凭据文件只读，登录未保存。若非组织限制，请先切换并确认显示“工作台独立”后再授权。',
  private: '工作台独立存储的凭据文件只读，登录未保存。请先检查独立目录是否可写，或联系管理员。',
};
const persistError = '官方登录无法保存到本机。请检查所选存储是否可用，或联系管理员。';
type Completion = {success: boolean; failure?: string};

// Classify errors at the boundary, never store or relay CLI error text.
export function loginFailure(error: unknown, storage: CodexStorage = 'system') {
  if (typeof error !== 'string') return;
  if ([policyError, protocolError, homeError, homeFileError, storageError, readonlyError[storage], persistError].includes(error)) return error;
  if (/managed policy|administrator|organization policy|forced_login_method|login method .*not allowed/i.test(error)) return policyError;
  if (/read[ -]?only|EROFS/i.test(error)) return readonlyError[storage];
  if (/persist_failed|credentials could not be saved|failed to (?:persist|save) credentials/i.test(error)) return persistError;
}

// account/read is scoped to the active model provider. It is not equivalent to
// the CLI's system-wide login status. Discard identity fields at the RPC boundary.
export async function readOfficialAccount(transport: AgentTransport) {
  let failure: string | undefined;
  const r = await transport.call('account/read', {refreshToken: false}).catch(e => {
    failure = loginFailure(e?.message, transport.storage);
    return undefined;
  });
  const requiresOpenaiAuth = typeof r?.requiresOpenaiAuth === 'boolean'
    ? r.requiresOpenaiAuth as boolean : undefined;
  const type = r?.account?.type;
  const accountType: 'chatgpt' | 'apiKey' | undefined =
    requiresOpenaiAuth === true && (type === 'chatgpt' || type === 'apiKey') ? type : undefined;
  const planType: string | undefined = accountType === 'chatgpt' &&
    typeof r.account.planType === 'string' && /^[a-z0-9_]{1,48}$/.test(r.account.planType)
    ? r.account.planType : undefined;
  const issue = !r ? 'readFailed'
    : requiresOpenaiAuth === false ? 'providerMismatch'
    : requiresOpenaiAuth === undefined || (!accountType && r.account !== null) ? 'unknownResponse'
    : !accountType ? 'noAccount' : undefined;
  const mode = accountType === 'chatgpt' ? 'ChatGPT · ' + (planType || '套餐未知')
    : accountType === 'apiKey' ? 'Codex API key'
    : issue === 'providerMismatch' ? '提供方不匹配'
    : issue === 'noAccount' ? '未登录' : '无法核实';
  const message = issue === 'providerMismatch'
    ? '当前 Codex 提供方不使用 OpenAI 认证，无法核实 ChatGPT。请检查 CLI 是否允许使用官方 OpenAI 提供方，无需重复网页登录。'
    : issue === 'readFailed' ? failure || '无法读取官方 Codex 账号，请检查 CODEX_BIN 和本机服务连接后重新核实。'
    : issue === 'unknownResponse' ? '无法识别账号响应，请核对 Codex CLI 版本并重新核实。'
    : issue === 'noAccount' ? '当前 Codex 存储尚未识别到登录。'
    : '已识别本机官方登录。模型权限和额度以实际发送任务时的结果为准。';
  return {
    available: issue !== 'readFailed' && issue !== 'unknownResponse',
    loggedIn: !!accountType, accountType, requiresOpenaiAuth, issue, mode, message, planType,
    providerMode: 'codex' as const, version: transport.version, storage: transport.storage,
  };
}

type Snapshot = Awaited<ReturnType<typeof readOfficialAccount>>;

function officialLink(value: unknown) {
  if (typeof value !== 'string') throw Error();
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.port ||
      !['auth.openai.com', 'auth0.openai.com', 'chatgpt.com'].includes(url.hostname)) throw Error();
  return url.href;
}

// Only the initiating response carries the link/code. Never retain the raw
// completion error, account identity, or browser material in session history.
export class CodexAccount {
  private starting?: Map<string, Completion>;
  private attempt?: Attempt;
  private loginId?: string;
  private timer?: NodeJS.Timeout;
  private reading?: Promise<Snapshot>;
  private retry?: NodeJS.Timeout;
  private verificationError = '';
  // A successful account/read only verifies the current store. It says nothing
  // about the failed switch. Keep that failure across clients and page reloads.
  private storageFailure?: {id: string; message: string};
  private readOnlyAttempts = new Map<CodexStorage, Attempt>();
  private revision = 0;

  private invalidate() {
    this.revision++;
    this.reading = undefined;
  }

  constructor(private transport: AgentTransport, private changed: () => void) {}

  get pending() { return !!this.loginId || !!this.starting; }

  storageFailed(message: string) {
    this.storageFailure = {id: randomUUID(), message};
    this.changed();
  }

  dismissStorageFailure(id: unknown) {
    if (!this.storageFailure || id !== this.storageFailure.id || this.transport.switching) return false;
    this.storageFailure = undefined;
    this.changed();
    return true;
  }

  storageChanged() {
    this.invalidate();
    this.storageFailure = undefined;
    this.attempt = this.readOnlyAttempts.get(this.transport.storage ?? 'system');
    this.verificationError = '';
    this.changed();
  }

  async start(type: LoginType) {
    this.expire();
    if (this.pending) {
      throw Object.assign(Error('已有授权正在进行，请先取消再重试。'), {status: 409});
    }
    const early = this.starting = new Map<string, Completion>();
    this.readOnlyAttempts.delete(this.transport.storage ?? 'system');
    this.attempt = undefined;
    this.verificationError = '';
    this.invalidate();
    let loginId: string | undefined;
    try {
      const r = await this.transport.call('account/login/start', {type});
      if (typeof r?.loginId !== 'string' || !r.loginId.trim()) throw Error();
      loginId = r.loginId as string;
      if (r.type !== type || this.starting !== early) throw Error();
      const device = type === 'chatgptDeviceCode';
      const url = officialLink(device ? r.verificationUrl : r.authUrl);
      if (device && (typeof r.userCode !== 'string' || !/^[A-Za-z0-9-]{4,32}$/.test(r.userCode))) throw Error();
      const id = randomUUID();
      this.attempt = {
        id, type, expiresAt: Date.now() + lifetime, phase: 'pending',
        message: '授权中，请在官方页面完成登录。返回后会自动核实。',
      };
      this.loginId = loginId;
      this.invalidate();
      this.timer = setTimeout(() => this.expire(), lifetime).unref();
      if (early.has(loginId)) this.complete(early.get(loginId)!);
      else this.changed();
      return {id, url, userCode: device ? r.userCode as string : undefined};
    } catch (e) {
      if (loginId) this.stopRemote(loginId);
      const failure = loginFailure((e as Error)?.message, this.transport.storage);
      if (failure) {
        this.attempt = {id: randomUUID(), type, expiresAt: Date.now(), phase: 'failed', message: failure};
        this.rememberReadOnly(this.attempt);
        this.changed();
        throw Error(failure);
      }
      throw Error(type === 'chatgptDeviceCode'
        ? '无法启动设备码授权。请检查 Codex 版本、网络及账号权限，或改用网页登录。'
        : '无法启动官方网页登录。请检查 Codex 版本、网络和本机回调端口，或尝试设备码。');
    } finally {
      if (this.starting === early) this.starting = undefined;
    }
  }

  private stopRemote(loginId: string) {
    // Cancellation is best effort (the server can already report notFound).
    void this.transport.call('account/login/cancel', {loginId}).catch(() => {});
  }

  private rememberReadOnly(attempt: Attempt) {
    const storage = this.transport.storage ?? 'system';
    if (attempt.message === readonlyError[storage]) this.readOnlyAttempts.set(storage, attempt);
  }

  private finish(phase: Phase, message: string) {
    clearTimeout(this.timer);
    clearTimeout(this.retry);
    this.loginId = undefined;
    this.invalidate();
    this.attempt = {...this.attempt!, phase, message};
    this.rememberReadOnly(this.attempt);
    this.changed();
  }

  private expire() {
    if (this.loginId && Date.now() >= this.attempt!.expiresAt) {
      if (this.attempt?.phase === 'verifying') {
        this.finish('failed', this.verificationError);
        return;
      }
      const id = this.loginId;
      this.finish('expired', '授权核实超时，已停止等待。请重新获取链接或设备码。');
      this.stopRemote(id);
    }
  }

  cancel(id: string) {
    this.expire();
    if (!this.loginId || id !== this.attempt?.id) return false;
    const loginId = this.loginId;
    const awaitingCallback = this.attempt.phase === 'pending';
    this.finish('canceled', '已取消本次授权等待。此操作不会退出已有账号。');
    if (awaitingCallback) this.stopRemote(loginId);
    return true;
  }

  private complete({success, failure}: Completion) {
    if (this.attempt?.phase !== 'pending') return;
    if (!success || failure) {
      this.finish('failed', failure || '官方授权失败或已失效。请检查网络及账号权限后重试，或更换登录方式。');
    } else {
      clearTimeout(this.timer);
      this.verificationError = '已收到回调，但本机账号读取超时。请检查 Codex 服务连接并点击“重新核实授权”。';
      this.attempt = {
        ...this.attempt, phase: 'verifying', expiresAt: Date.now() + verificationWindow,
        message: '已收到授权回调，正在核实本机 ChatGPT 账号（最多 10 秒）…',
      };
      this.timer = setTimeout(() => this.expire(), verificationWindow).unref();
      this.invalidate();
      this.changed();
      void this.verify(this.attempt.id, 0);
      return;
    }
    void this.status();
  }

  private async verify(id: string, index: number) {
    await this.status();
    if (this.attempt?.id !== id || this.attempt.phase !== 'verifying') return;
    const delay = [250, 750, 1500, 2500, 3000][index];
    if (delay) this.retry = setTimeout(() => void this.verify(id, index + 1), delay).unref();
  }

  receive(method: string, params: any) {
    this.expire();
    if (method === 'account/login/completed') {
      const {loginId, success} = params ?? {};
      if (typeof loginId !== 'string' || !loginId || typeof success !== 'boolean') return;
      const completion = {success, failure: loginFailure(params.error, this.transport.storage)};
      if (this.starting && this.starting.size < 16 && !this.starting.has(loginId)) this.starting.set(loginId, completion);
      else if (loginId === this.loginId) this.complete(completion);
    } else if (method === 'account/updated') {
      // No loginId on this event. It invalidates the account, never confirms an attempt.
      this.invalidate();
      this.changed();
      void this.status();
    } else if (method === 'bridge/disconnected') {
      this.starting = undefined;
      if (this.loginId) this.finish('failed', 'Codex 连接已中断，请重新授权。');
    }
  }

  async status() {
    // Readers share a request until a notification/start/cancel invalidates it.
    // A stale reply must never confirm a newer attempt, even for the same account.
    this.expire();
    let snapshot: Snapshot;
    for (;;) {
      const revision = this.revision;
      const read = this.reading ??= readOfficialAccount(this.transport);
      snapshot = await read;
      this.expire();
      if (this.reading === read) this.reading = undefined;
      if (this.revision === revision) break;
    }

    const chatgpt = snapshot.accountType === 'chatgpt';
    if (this.attempt?.phase === 'verifying') {
      if (chatgpt) {
        this.finish('confirmed', '本次 ChatGPT 授权已核实。');
      } else if (snapshot.issue === 'providerMismatch' || snapshot.issue === 'unknownResponse') {
        this.finish('failed', snapshot.message);
      } else {
        this.verificationError = snapshot.accountType === 'apiKey'
          ? '本机仍使用 Codex API key，尚未切换到 ChatGPT。请确认登录方式并重新核实授权。'
          : snapshot.issue === 'readFailed' ? snapshot.message
          : '已收到回调，但官方提供方未返回账号。请确认所选存储与授权时一致，点击“重新核实授权”。';
      }
    }
    // A later manual check may find a valid login after verification timed out.
    // Clear the obsolete warning without attributing the account to that attempt.
    if ((!chatgpt && this.attempt?.phase === 'confirmed') ||
        (chatgpt && this.attempt?.phase === 'failed' && this.verificationError)) {
      this.attempt = undefined;
    }
    const readOnly = this.attempt?.message === readonlyError[snapshot.storage ?? 'system'];
    return {...snapshot, login: this.attempt, readOnly, storageFailure: this.storageFailure};
  }

  close() {
    clearTimeout(this.timer);
    clearTimeout(this.retry);
    this.loginId = undefined;
    this.attempt = undefined;
  }
}
