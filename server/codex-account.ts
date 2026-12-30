import {randomUUID} from 'node:crypto';
import type {AgentTransport} from './agent.ts';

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
  private starting?: Map<string, boolean>;
  private attempt?: Attempt;
  private loginId?: string;
  private timer?: NodeJS.Timeout;
  private reading?: Promise<any>;
  private revision = 0;

  private invalidate() {
    this.revision++;
    this.reading = undefined;
  }

  constructor(private transport: AgentTransport, private changed: () => void) {}

  get pending() { return !!this.loginId || !!this.starting; }

  async start(type: LoginType) {
    this.expire();
    if (this.pending) {
      throw Object.assign(Error('已有授权正在进行，请先取消再重试。'), {status: 409});
    }
    const early = this.starting = new Map<string, boolean>();
    this.attempt = undefined;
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
    } catch {
      if (loginId) this.stopRemote(loginId);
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

  private finish(phase: Phase, message: string) {
    clearTimeout(this.timer);
    this.loginId = undefined;
    this.invalidate();
    this.attempt = {...this.attempt!, phase, message};
    this.changed();
  }

  private expire() {
    if (this.loginId && Date.now() >= this.attempt!.expiresAt) {
      const id = this.loginId;
      this.finish('expired', '授权核实超时，已停止等待。请重新获取链接或设备码。');
      this.stopRemote(id);
    }
  }

  cancel(id: string) {
    this.expire();
    if (!this.loginId || id !== this.attempt?.id) return false;
    const loginId = this.loginId;
    this.finish('canceled', '已取消本次授权等待。此操作不会退出已有账号。');
    this.stopRemote(loginId);
    return true;
  }

  private complete(success: boolean) {
    if (this.attempt?.phase !== 'pending') return;
    if (!success) {
      this.finish('failed', '官方授权失败或已失效。请检查网络及账号权限后重试，或更换登录方式。');
    } else {
      this.attempt = {...this.attempt, phase: 'verifying', message: '已收到授权回调，正在核实本机 ChatGPT 账号…'};
      this.invalidate();
      this.changed();
    }
    void this.status();
  }

  receive(method: string, params: any) {
    this.expire();
    if (method === 'account/login/completed') {
      const {loginId, success} = params ?? {};
      if (typeof loginId !== 'string' || !loginId || typeof success !== 'boolean') return;
      if (this.starting && this.starting.size < 16 && !this.starting.has(loginId)) this.starting.set(loginId, success);
      else if (loginId === this.loginId) this.complete(success);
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
    let account;
    for (;;) {
      const revision = this.revision;
      const read = this.reading ??= this.transport.call('account/read', {refreshToken: false})
        .then(r => r?.account ?? null, () => undefined);
      account = await read;
      this.expire();
      if (this.reading === read) this.reading = undefined;
      if (this.revision === revision) break;
    }

    const chatgpt = account?.type === 'chatgpt';
    const planType: string | undefined = chatgpt && typeof account.planType === 'string' && /^[a-z0-9_]{1,48}$/.test(account.planType)
      ? account.planType : undefined;
    const available = account !== undefined;
    const loggedIn = chatgpt || ['apiKey', 'amazonBedrock', 'gcp'].includes(account?.type);
    if (chatgpt && this.attempt?.phase === 'verifying') {
      this.finish('confirmed', '本次 ChatGPT 授权已核实。');
    }
    if (!chatgpt && this.attempt?.phase === 'confirmed') this.attempt = undefined;
    const mode = chatgpt ? 'ChatGPT · ' + (planType || '套餐未知')
      : account?.type === 'apiKey' ? 'Codex API key'
      : loggedIn ? 'Codex · ' + account.type : available ? '未登录' : '未接入';
    return {
      available, loggedIn, mode, planType, providerMode: 'codex' as const,
      version: this.transport.version, login: this.attempt,
      message: !available ? '无法读取官方 Codex 账号，请检查 CODEX_BIN 和 CLI 连接后重试。'
        : loggedIn ? '本机已授权。模型权限和额度以实际发送任务时的结果为准。'
        : '官方 Codex 已连接，本机尚未登录。仅在网页登录 ChatGPT 不会完成本机授权。',
    };
  }

  close() { clearTimeout(this.timer); }
}
