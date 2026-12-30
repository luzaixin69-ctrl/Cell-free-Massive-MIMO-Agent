import {existsSync, lstatSync, mkdirSync, realpathSync, statSync, unlinkSync, writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {isAbsolute, join, relative, resolve, win32} from 'node:path';
import type {AgentTransport} from './agent.ts';
import {inside} from './files.ts';

export type CodexStorage = 'system' | 'private';
export const policyError = '组织策略限制了本地使用、登录方式、提供方或凭据存储。请联系管理员核实。';
export const protocolError = '无法通过 Codex 协议核实配置要求。请检查 CLI 版本和本机服务连接后重试。';
export const homeError = '无法确认 Codex 实际使用了指定的独立目录，请检查 CLI 版本和目录设置。';
export const storageError = '无法使用工作台独立目录。请检查本机用户目录是否可用、是否与项目重叠，或联系管理员。';
export const homeFileError = '工作台独立目录的位置已被同名文件占用。请先核实文件用途，解决冲突后重试切换。';
export const storageBusy = '正在授权或执行任务，请等待结束再切换 Codex 存储。';

// Rust's canonicalize may return a verbatim drive or UNC path. Never turn an
// arbitrary device namespace or drive-relative path into a filesystem path.
export function windowsHomePath(path: string) {
  const plain = path.replace(/^\\\\\?\\UNC\\/i, '\\\\').replace(/^\\\\\?\\(?=[a-z]:\\)/i, '');
  if (!/^(?:[a-z]:[\\/]|\\\\[^\\/?]+\\[^\\/]+)/i.test(plain) ||
      plain.split(/[\\/]/).some(part => part === '.' || part === '..')) throw Error(homeError);
  return win32.normalize(plain);
}

function localPath(path: string) {
  return process.platform === 'win32' ? windowsHomePath(path) : path;
}

export function verifyCodexHome(expected: string, reported: unknown) {
  if (typeof reported !== 'string' || !isAbsolute(reported)) throw Error(homeError);
  try {
    // Reject foreign paths (especially remote shares) before probing them.
    if (relative(localPath(expected), localPath(reported))) throw Error();
    const actual = localPath(realpathSync.native(reported));
    if (relative(localPath(expected), actual)) throw Error();
    // Windows can also host case-sensitive directories.
    const a = lstatSync(expected, {bigint: true});
    const b = statSync(reported, {bigint: true});
    if (!a.isDirectory() || a.dev !== b.dev || a.ino !== b.ino) throw Error();
  } catch {
    throw Error(homeError);
  }
}

export function privateCodexHome() {
  const user = homedir();
  const base = process.platform === 'win32'
    ? process.env.LOCALAPPDATA || join(user, 'AppData', 'Local')
    : user;
  if (!inside(localPath(user), localPath(resolve(base)))) throw Error(storageError);
  return join(localPath(base), '.cell-free-workbench-codex');
}

// Do not load or copy credentials. Only the CLI creates and maintains its store.
export function prepareHome(home: string, roots: string[]) {
  try {
    home = localPath(home);
    if (roots.some(root => inside(localPath(root), home) || inside(home, localPath(root)))) throw Error();
    const parent = resolve(home, '..');
    if (relative(parent, localPath(realpathSync.native(parent)))) throw Error();
    if (!existsSync(home)) mkdirSync(home, {mode: 0o700});
    const dir = lstatSync(home);
    if (dir.isFile()) throw Error(homeFileError);
    if (!dir.isDirectory() || dir.isSymbolicLink() || relative(home, localPath(realpathSync.native(home)))) throw Error();
    if (process.platform !== 'win32' && ((dir.mode & 0o077) || dir.uid !== process.getuid?.())) throw Error();
    return home;
  } catch (e) {
    if ((e as Error)?.message === homeFileError) throw e;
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
  // Unit request: JSON.stringify must omit params, including on login rechecks.
  const result = await connection.call('configRequirements/read', undefined).catch(e => {
    throw Error(e?.message === homeError ? homeError : protocolError);
  });
  const r = result?.requirements;
  if (r === null) return;
  const invalidList = (v: unknown) => v != null && (!Array.isArray(v) || v.some(x => typeof x !== 'string'));
  if (!r || typeof r !== 'object' || Array.isArray(r) ||
      (r.allowLocal !== undefined && typeof r.allowLocal !== 'boolean') ||
      invalidList(r.allowedModelProviders) || invalidList(r.allowedLoginMethods) ||
      [r.cliAuthCredentialsStore, r.chatgptBaseUrl, r.modelProvider].some(v => v != null && typeof v !== 'string')) {
    throw Error(protocolError);
  }
  if (r.allowLocal === false || r.cliAuthCredentialsStore != null || r.chatgptBaseUrl != null ||
      (r.modelProvider != null && r.modelProvider !== 'openai') ||
      (r.allowedModelProviders != null && !r.allowedModelProviders.includes('openai')) ||
      (r.allowedLoginMethods != null && !r.allowedLoginMethods.includes('chatgpt'))) {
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
    const home = localPath(this.home());
    root = localPath(root);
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
      const message = (e as Error)?.message;
      throw Error([policyError, protocolError, homeError, homeFileError].includes(message) ? message : storageError);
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
