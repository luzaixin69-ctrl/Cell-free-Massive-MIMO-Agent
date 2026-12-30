import {existsSync, lstatSync, mkdirSync, realpathSync, unlinkSync, writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {join, relative, resolve} from 'node:path';
import type {AgentTransport} from './agent.ts';
import {inside} from './files.ts';

export type CodexStorage = 'system' | 'private';
export const policyError = '无法确认组织允许独立存储，或管理员限制了登录、提供方或凭据存储。请联系管理员核实，未更改现有登录。';
export const storageError = '无法使用工作台独立目录。请检查本机用户目录是否可用、是否与项目重叠，或联系管理员。';
export const storageBusy = '正在授权或执行任务，请等待结束再切换 Codex 存储。';

export function privateCodexHome() {
  const user = homedir();
  const base = process.platform === 'win32'
    ? process.env.LOCALAPPDATA || join(user, 'AppData', 'Local')
    : user;
  if (!inside(user, resolve(base))) throw Error(storageError);
  return join(base, '.cell-free-workbench-codex');
}

// Do not load or copy credentials. Only the CLI creates and maintains its store.
export function prepareHome(home: string, roots: string[]) {
  try {
    if (roots.some(root => inside(root, home) || inside(home, root))) throw Error();
    const parent = resolve(home, '..');
    if (relative(parent, realpathSync.native(parent))) throw Error();
    if (!existsSync(home)) mkdirSync(home, {mode: 0o700});
    const dir = lstatSync(home);
    if (!dir.isDirectory() || dir.isSymbolicLink() || relative(home, realpathSync.native(home))) throw Error();
    if (process.platform !== 'win32' && ((dir.mode & 0o077) || dir.uid !== process.getuid?.())) throw Error();
    return home;
  } catch {
    throw Error(storageError);
  }
}

export function childEnvironment(home: string, source: NodeJS.ProcessEnv = process.env) {
  const env: NodeJS.ProcessEnv = {CODEX_HOME: home};
  for (const key of Object.keys(source)) {
    if (/^(?:CODEX_HOME$|ORCA_|OPENAI_API_KEY$|CODEX_API_KEY$)/i.test(key)) continue;
    env[key] = source[key];
  }
  return env;
}

async function checkPolicy(connection: AgentTransport) {
  const result = await connection.call('configRequirements/read', {}).catch(() => undefined);
  const r = result?.requirements;
  if (r === null) return;
  if (!r || typeof r !== 'object' || Array.isArray(r) || r.allowLocal === false ||
      r.cliAuthCredentialsStore || r.chatgptBaseUrl ||
      (r.modelProvider && r.modelProvider !== 'openai') ||
      (r.allowedModelProviders != null && (!Array.isArray(r.allowedModelProviders) || !r.allowedModelProviders.includes('openai'))) ||
      (r.allowedLoginMethods != null && (!Array.isArray(r.allowedLoginMethods) || !r.allowedLoginMethods.includes('chatgpt')))) {
    throw Error(policyError);
  }
}

// The marker records only the explicit user choice. A private home that fails
// to initialize must never fall back to the system account.
export class WorkbenchCodex implements AgentTransport {
  private marker: string;
  private connection?: AgentTransport;
  private ready?: Promise<AgentTransport>;
  private handlers = new Set<(message: any) => void>();
  private activeCalls = 0;
  private closed = false;
  switching = false;
  storage: CodexStorage;
  projects: () => string[] = () => [];

  constructor(
    data: string,
    private root: string,
    private create: (home?: string) => AgentTransport,
    private home = privateCodexHome,
  ) {
    this.marker = join(data, 'codex-private.enabled');
    this.storage = existsSync(this.marker) ? 'private' : 'system';
  }

  get version() { return this.connection?.version; }

  assertProject(root: string) {
    if (this.storage !== 'private' && !this.switching) return;
    const home = this.home();
    if (inside(root, home) || inside(home, root)) throw Error(storageError);
  }

  private async open(scope: CodexStorage) {
    if (scope === 'system') return this.create();
    const home = prepareHome(this.home(), [this.root, ...this.projects()]);
    const candidate = this.create(home);
    try {
      await checkPolicy(candidate);
      return candidate;
    } catch (e) {
      candidate.close();
      throw e;
    }
  }

  private install(next: AgentTransport) {
    if (this.closed) { next.close(); throw Error(storageError); }
    const previous = this.connection;
    this.connection = next;
    next.subscribe(message => {
      if (next !== this.connection) return;
      for (const fn of this.handlers) fn(message);
    });
    previous?.close();
    return next;
  }

  private current() {
    if (this.connection) return Promise.resolve(this.connection);
    return this.ready ??= this.open(this.storage).then(next => this.install(next))
      .finally(() => { this.ready = undefined; });
  }

  async selectStorage(scope: CodexStorage) {
    if (this.switching || this.activeCalls || this.closed) throw Error(storageBusy);
    if (scope !== 'system' && scope !== 'private') throw Error(storageError);
    if (scope === this.storage) return;
    this.switching = true;
    let candidate: AgentTransport | undefined;
    try {
      if (scope === 'private') await checkPolicy(await this.current());
      candidate = await this.open(scope);
      if (this.closed) throw Error(storageError);
      if (scope === 'private') writeFileSync(this.marker, 'private\n', {flag: 'wx'});
      else unlinkSync(this.marker);
      this.storage = scope;
      this.install(candidate);
    } catch (e) {
      candidate?.close();
      throw Error((e as Error).message === policyError ? policyError : storageError);
    } finally {
      this.switching = false;
    }
  }

  async call(method: string, params: unknown) {
    if (this.switching || this.closed) throw Error(storageBusy);
    this.activeCalls++;
    try {
      const connection = await this.current();
      if (this.storage === 'private' && method === 'account/login/start') {
        await checkPolicy(connection);
      }
      return await connection.call(method, params);
    } finally {
      this.activeCalls--;
    }
  }

  subscribe(fn: (message: any) => void) {
    this.handlers.add(fn);
    return () => this.handlers.delete(fn);
  }
  respond(id: number | string, result: unknown) { this.connection?.respond(id, result); }
  reject(id: number | string, message: string) { this.connection?.reject(id, message); }
  close() {
    this.closed = true;
    this.handlers.clear();
    this.connection?.close();
  }
}
