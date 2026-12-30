import {useCallback, useEffect, useRef, useState} from 'react';
import type {CodexAccount} from '../server/codex-account';

type CodexStatus = Awaited<ReturnType<CodexAccount['status']>>;
type LoginLink = Awaited<ReturnType<CodexAccount['start']>>;
export type ModelStatus = {
  available: boolean;
  loggedIn: boolean;
  mode: string;
  message: string;
  version?: string;
  providerMode?: string;
  modelName?: string;
  baseUrl?: string;
  presetId?: string;
  codex?: CodexStatus;
  login?: CodexStatus['login'];
  issue?: CodexStatus['issue'];
  accountType?: CodexStatus['accountType'];
  storage?: CodexStatus['storage'];
  readOnly?: boolean;
  storageFailure?: CodexStatus['storageFailure'];
};

export function useModelConnection(settingsOpen: boolean) {
  const [model, setModel] = useState<ModelStatus>({
    available: false, loggedIn: false, mode: '正在检测', message: '正在读取模型与 API 连接状态',
  });
  const [link, setLink] = useState<LoginLink>();
  const [error, setError] = useState('');
  const [authorizing, setAuthorizing] = useState(false);
  const generation = useRef(0);
  const codex = model.providerMode === 'codex' ? model : model.codex;
  const login = codex?.login;
  const waiting = login?.phase === 'pending' || login?.phase === 'verifying';
  const includeCodex = settingsOpen || waiting || !!link;

  const refresh = useCallback(async (include = false) => {
    const request = ++generation.current;
    try {
      const response = await fetch('/api/ide/status' + (include ? '?codex=1' : ''), {cache: 'no-store'});
      if (!response.ok) throw Error();
      const next: ModelStatus = await response.json();
      if (request !== generation.current) return;
      const attempt = next.login ?? next.codex?.login;
      setLink(old => old?.id === attempt?.id && attempt?.phase === 'pending' ? old : undefined);
      setModel(next);
      setError('');
    } catch {
      if (request === generation.current) setError('无法核实登录状态，请检查本机服务并重试。');
    }
  }, []);

  useEffect(() => {
    const check = () => { if (!document.hidden) void refresh(includeCodex); };
    check();
    window.addEventListener('focus', check);
    window.addEventListener('pageshow', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      window.removeEventListener('focus', check);
      window.removeEventListener('pageshow', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [settingsOpen, includeCodex, refresh]);

  // Works even without a selected project / SSE stream, and across modal closes.
  useEffect(() => {
    if (!waiting && !link) return;
    let stopped = false;
    let timer: number;
    async function poll() {
      if (!document.hidden) await refresh(true);
      if (!stopped) timer = window.setTimeout(poll, 2000);
    }
    timer = window.setTimeout(poll, 2000);
    return () => { stopped = true; clearTimeout(timer); };
  }, [waiting, link, refresh]);

  const authorize = async (action: 'chatgpt' | 'chatgptDeviceCode' | 'cancel' | 'api' | 'storage' | 'storage/dismiss') => {
    setAuthorizing(true);
    setLink(undefined);
    generation.current++;
    try {
      const start = action === 'chatgpt' || action === 'chatgptDeviceCode';
      const response = await fetch('/api/ide/login' + (start ? '' : '/' + action), {
        method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(action === 'storage'
          ? {from: codex?.storage, storage: codex?.storage === 'private' ? 'system' : 'private'}
          : action === 'storage/dismiss' ? {id: codex?.storageFailure?.id, storage: codex?.storage}
          : start ? {type: action, storage: codex?.storage} : {id: login?.id, storage: codex?.storage}),
      });
      const result = await response.json();
      // The refreshed status owns this warning, including retry and dismissal
      // in another tab. Do not leave a second copy in the modal's form errors.
      if (action === 'storage' && result.code === 'storage_switch_failed') return;
      if (!response.ok) throw Error(result.error || (action === 'storage' ? '未能确认存储切换结果。' : '无法启动官方授权，请重试。'));
      if (start) setLink(result);
    } finally {
      await refresh(true);
      setAuthorizing(false);
    }
  };

  return {model, codex, login, link, waiting, error, refresh, authorize, authorizing};
}

export type ModelConnection = ReturnType<typeof useModelConnection>;
