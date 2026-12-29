import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowUp,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FileCode2,
  FileSearch,
  FileText,
  FolderOpen,
  FolderSearch,
  Image as ImageIcon,
  Loader2,
  Lock,
  Maximize2,
  MessageSquare,
  Minimize2,
  PanelLeft,
  PanelRight,
  Pencil,
  Plus,
  Search,
  Settings,
  ShieldAlert,
  Sparkles,
  TerminalSquare,
  Trash2,
  Wrench,
  X,
  XCircle,
} from 'lucide-react';
import DirectoryPicker from './DirectoryPicker';
import {CodeEditor, FileDiff} from './editor';
import {shouldSubmitOnEnter} from './composer-keys';
import MarkdownMessage from './MarkdownMessage';
import ResearchToolsPanel, {
  type AuditReport,
  type CompileResult,
  type ResearchTab,
} from './ResearchToolsPanel';
import SettingsModal, {type ModelStatus, type SettingsTab} from './SettingsModal';
import {applyUiPreferences, loadUiPreferences, type UiPreferences} from './theme';
import './ide.css';

type Project = {id: string; name: string; root: string};
type Entry = {name: string; path: string; directory: boolean; blocked: boolean};
type FileTab = {path: string; content: string; disk: string; version: string};
type Event = {id: number; at: string; type: string; projectId: string; sessionId?: string; [key: string]: any};
type Session = {
  id: string;
  title: string;
  projectId: string;
  permission: string;
  actualPermission?: string;
  status: string;
  events: Event[];
};
type Job = {id: string; command: string; status: string; code: number | null; output: string};
type Approval = {approvalId: string; kind: string; details: any};

async function api<T = any>(path: string, body?: unknown, method?: string): Promise<T> {
  const r = await fetch('/api' + path, {
    method: method || (body === undefined ? 'GET' : 'POST'),
    headers: {'Content-Type': 'application/json'},
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await r.json();
  if (!r.ok) throw Error(data.error || '请求失败');
  return data;
}
const ide = (p: string, b?: unknown, method?: string) => api('/ide' + p, b, method);
const perm = (s: string) => (s === 'read-only' || s === 'readOnly' ? '只读' : '允许写入');

export default function Ide() {
  const [prefs, setPrefs] = useState<UiPreferences>(() => loadUiPreferences());
  const [sidebarOpen, setSidebarOpen] = useState(() => window.innerWidth >= 820);
  const [sidebarTab, setSidebarTab] = useState<'sessions' | 'files'>('sessions');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<ResearchTab>('editor');
  const [drawerExpanded, setDrawerExpanded] = useState(false);
  const [returnTab, setReturnTab] = useState<Exclude<ResearchTab, 'editor'> | null>(null);
  const [terminalOpen, setTerminalOpen] = useState(false);

  const [projects, setProjects] = useState<Project[]>([]);
  const [projectId, setProjectId] = useState('');
  const [trees, setTrees] = useState<Record<string, Entry[]>>({});
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [tabs, setTabs] = useState<FileTab[]>([]);
  const [activePath, setActivePath] = useState('');
  const [revealLine, setRevealLine] = useState<{line: number; seq: number} | undefined>();
  const [sessions, setSessions] = useState<Session[]>([]);
  const [sessionId, setSessionId] = useState('');
  const [permission, setPermission] = useState('workspace-write');
  const [task, setTask] = useState('');
  const [jobs, setJobs] = useState<Job[]>([]);
  const [command, setCommand] = useState('');
  const [terminalTab, setTerminalTab] = useState<'terminal' | 'events'>('terminal');
  const [terminalId, setTerminalId] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const [model, setModel] = useState<ModelStatus>({
    available: false,
    loggedIn: false,
    mode: '正在检测',
    message: '正在读取模型与 API 连接状态',
  });
  const [rootModal, setRootModal] = useState(false);
  const [rootInput, setRootInput] = useState('');
  const [pickingNative, setPickingNative] = useState(false);
  const [projectToDelete, setProjectToDelete] = useState<Project | null>(null);
  const [removingProject, setRemovingProject] = useState(false);
  const [preview, setPreview] = useState<any>();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('appearance');
  const [profile, setProfile] = useState<any>();
  const [auditReport, setAuditReport] = useState<AuditReport>();
  const [compileResult, setCompileResult] = useState<CompileResult>();

  const [bottomHeight, setBottomHeight] = useState(250);
  const [drawerWidth, setDrawerWidth] = useState(() =>
    Math.min(620, Math.max(460, Math.round(window.innerWidth * 0.44))),
  );
  const [connection, setConnection] = useState('本地服务');
  const [terminalConfirm, setTerminalConfirm] = useState(false);
  const convRef = useRef<HTMLDivElement>(null);
  const chatEnd = useRef<HTMLDivElement>(null);
  const stickToBottomRef = useRef(true);
  const tabsRef = useRef<FileTab[]>([]);
  const expandedRef = useRef<Set<string>>(new Set());
  const composingRef = useRef(false);
  const lastCompositionEndRef = useRef(0);
  const sendingRef = useRef(false);
  tabsRef.current = tabs;
  expandedRef.current = expanded;

  const project = projects.find((p) => p.id === projectId);
  const session = sessions.find((s) => s.id === sessionId);
  const file = tabs.find((t) => t.path === activePath);
  const running = session && ['running', 'canceling'].includes(session.status);
  const activeJob = jobs.find((j) => j.id === terminalId) || jobs.at(-1);
  const effectivePermission: 'read-only' | 'workspace-write' =
    session?.permission === 'read-only'
      ? 'read-only'
      : session?.permission === 'workspace-write'
        ? 'workspace-write'
        : permission === 'read-only'
          ? 'read-only'
          : 'workspace-write';

  const refreshFileTree = async (pid: string) => {
    if (!pid) return;
    try {
      const rootList = await ide('/tree?projectId=' + pid);
      const nextTrees: Record<string, Entry[]> = {'': rootList};
      const expandedDirs = [...expandedRef.current];
      await Promise.all(
        expandedDirs.map(async (dirPath) => {
          try {
            nextTrees[dirPath] = await ide(
              '/tree?projectId=' + pid + '&path=' + encodeURIComponent(dirPath),
            );
          } catch {
            // directory might no longer exist
          }
        }),
      );
      setTrees(nextTrees);
    } catch {
      // ignore transient refresh failure
    }
  };

  const syncOpenFileFromDisk = async (pid: string, savedPath?: string) => {
    if (!pid || !savedPath) return;
    const normalized = savedPath.replaceAll('\\', '/').replace(/^\.\//, '');
    const openTab = tabsRef.current.find((t) => t.path === normalized);
    if (!openTab) return;
    if (openTab.content !== openTab.disk) {
      setNotice(
        `文件「${normalized}」已被 Agent 更新，但你在编辑器中有未保存改动；可核对后点击「从磁盘重读」。`,
      );
      return;
    }
    try {
      const fresh = await ide(
        '/file?projectId=' + pid + '&path=' + encodeURIComponent(normalized),
      );
      setTabs((current) =>
        current.map((t) =>
          t.path === normalized && t.content === t.disk ? {...fresh, disk: fresh.content} : t,
        ),
      );
      setPreview((prev: any) => (prev?.path === normalized ? undefined : prev));
    } catch {
      // ignore transient sync error
    }
  };

  useEffect(() => {
    applyUiPreferences(prefs);
  }, [prefs]);

  const work = async (fn: () => Promise<void>, preserveNotice = false) => {
    setBusy(true);
    if (!preserveNotice) setNotice('');
    try {
      await fn();
    } catch (e) {
      setNotice((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    void work(async () => {
      const p = await ide('/projects');
      setProjects(p.projects);
      setRootInput(p.defaultRoot);
      const previous = localStorage.getItem('local-ide-project');
      if (p.projects.some((x: Project) => x.id === previous)) setProjectId(previous!);
    });
    void ide('/status')
      .then(setModel)
      .catch((e) => setNotice(e.message));
    void api('/project')
      .then((p) => setProfile(p.profile))
      .catch(() => {});
  }, []);

  useEffect(() => {
    setTabs([]);
    setActivePath('');
    setPreview(undefined);
    setExpanded(new Set());
    setTrees({});
    setSessions([]);
    setSessionId('');
    setJobs([]);
    setTerminalId('');
    setAuditReport(undefined);
    setCompileResult(undefined);
    setReturnTab(null);
    if (!projectId) {
      setDrawerOpen(false);
      return;
    }
    void work(async () => {
      const [treeData, list, terminal] = await Promise.all([
        ide('/tree?projectId=' + projectId),
        ide('/sessions?projectId=' + projectId),
        ide('/terminal?projectId=' + projectId),
      ]);
      setTrees({'': treeData});
      setSessions(list);
      if (list.length) setSessionId(list[0].id);
      setJobs(terminal);
      setTerminalId(terminal.at(-1)?.id || '');
    }, true);
    const source = new EventSource('/api/ide/events?projectId=' + projectId);
    let hadDisconnect = false;
    let disposed = false;

    type BufferedDelta = {
      sessionId: string;
      itemId: string;
      text: string;
      id: number;
      at: string;
      projectId: string;
    };
    const pendingDeltas = new Map<string, BufferedDelta>();
    let rafId: number | null = null;
    let fallbackTimer: number | null = null;

    const cancelScheduledFlush = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (fallbackTimer !== null) {
        window.clearTimeout(fallbackTimer);
        fallbackTimer = null;
      }
    };

    const flushPendingDeltas = () => {
      cancelScheduledFlush();
      if (pendingDeltas.size === 0 || disposed) return;
      const batch = [...pendingDeltas.values()];
      pendingDeltas.clear();
      setSessions((current) => {
        let changed = false;
        const next = current.map((s) => {
          const mine = batch.filter((d) => d.sessionId === s.id);
          if (mine.length === 0) return s;
          changed = true;
          const nextEvents = [...s.events];
          for (const d of mine) {
            const last = nextEvents[nextEvents.length - 1];
            if (last && last.type === 'agent-delta' && last.itemId === d.itemId) {
              nextEvents[nextEvents.length - 1] = {
                ...last,
                id: d.id,
                at: d.at,
                text: String(last.text || '') + d.text,
              };
            } else {
              nextEvents.push({
                id: d.id,
                at: d.at,
                type: 'agent-delta',
                projectId: d.projectId,
                sessionId: d.sessionId,
                itemId: d.itemId,
                text: d.text,
              });
            }
          }
          return {
            ...s,
            status: s.status === 'idle' ? 'running' : s.status,
            events: nextEvents.length > 1500 ? nextEvents.slice(-1500) : nextEvents,
          };
        });
        return changed ? next : current;
      });
    };

    const scheduleDeltaFlush = () => {
      if (rafId !== null || fallbackTimer !== null) return;
      if (typeof window.requestAnimationFrame === 'function') {
        rafId = window.requestAnimationFrame(flushPendingDeltas);
      }
      // Guard against Chromium throttling rAF to 1Hz in unfocused/occluded panes
      fallbackTimer = window.setTimeout(flushPendingDeltas, 40);
    };

    const resyncSessions = async () => {
      if (disposed) return;
      try {
        const list = (await ide('/sessions?projectId=' + projectId)) as Session[];
        if (disposed) return;
        flushPendingDeltas();
        setSessions(list);
      } catch {
        // ignore transient reconnect sync failure
      }
    };

    source.onopen = () => {
      setConnection('已连接');
      if (hadDisconnect) {
        hadDisconnect = false;
        void resyncSessions();
      }
    };
    source.onerror = () => {
      hadDisconnect = true;
      setConnection('正在重连');
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible' && hadDisconnect) {
        void resyncSessions();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    source.onmessage = (e) => {
      const event = JSON.parse(e.data) as Event;
      if (event.type === 'file-saved') {
        setNotice(
          event.source === 'agent'
            ? `Agent 已写入并同步本地文件：${event.path}`
            : `磁盘文件已保存：${event.path}`,
        );
        void refreshFileTree(projectId);
        void syncOpenFileFromDisk(projectId, event.path);
      }
      if (event.type === 'workspace-refresh') {
        void refreshFileTree(projectId);
      }
      if (event.sessionId) {
        if (event.type === 'agent-delta' && typeof event.itemId === 'string' && typeof event.text === 'string') {
          const key = `${event.sessionId}::${event.itemId}`;
          const prev = pendingDeltas.get(key);
          if (prev) {
            prev.text += event.text;
            prev.id = event.id;
            prev.at = event.at;
          } else {
            pendingDeltas.set(key, {
              sessionId: event.sessionId,
              itemId: event.itemId,
              text: event.text,
              id: event.id,
              at: event.at,
              projectId: event.projectId,
            });
          }
          scheduleDeltaFlush();
          return;
        }

        // Flush any buffered deltas before applying structural/completion events to preserve ordering
        flushPendingDeltas();

        setSessions((current) =>
          current.map((s) => {
            if (s.id !== event.sessionId) return s;
            if (
              s.events.some(
                (x) => x.id === event.id && x.type === event.type && x.at === event.at,
              )
            ) {
              return s;
            }
            let status = s.status;
            if (event.type === 'turn-started' || event.type === 'user-message') status = 'running';
            if (event.type === 'turn-completed' || event.type === 'agent-error') status = 'idle';
            if (event.type === 'turn-canceling') status = 'canceling';

            let nextEvents = s.events;
            if (
              event.type === 'agent-item' &&
              event.phase === 'completed' &&
              event.item?.type === 'agentMessage' &&
              typeof event.item?.id === 'string'
            ) {
              const completedId = event.item.id;
              nextEvents = s.events.filter(
                (x) => !(x.type === 'agent-delta' && x.itemId === completedId),
              );
            }
            const mergedEvents = [...nextEvents, event];
            return {
              ...s,
              status,
              permission:
                event.type === 'session-permission' && event.permission
                  ? event.permission
                  : s.permission,
              actualPermission:
                event.type === 'session-permission' ? event.actualPermission : s.actualPermission,
              events: mergedEvents.length > 1500 ? mergedEvents.slice(-1500) : mergedEvents,
              title:
                event.type === 'user-message' && s.title === '新会话'
                  ? event.text.slice(0, 32)
                  : s.title,
            };
          }),
        );
      }
      if (event.type.startsWith('terminal-'))
        setJobs((current) => {
          const found = current.find((j) => j.id === event.jobId);
          if (event.type === 'terminal-start') {
            setTerminalId(event.jobId);
            return found
              ? current
              : [
                  ...current,
                  {id: event.jobId, command: event.command, status: 'running', output: '', code: null},
                ];
          }
          return current.map((j) =>
            j.id !== event.jobId
              ? j
              : {
                  ...j,
                  output: event.type === 'terminal-output' ? j.output + event.text : j.output,
                  status:
                    event.type === 'terminal-exit'
                      ? event.status
                      : event.type === 'terminal-canceling'
                        ? 'canceling'
                        : j.status,
                  code: event.type === 'terminal-exit' ? event.code : j.code,
                },
          );
        });
    };
    return () => {
      disposed = true;
      cancelScheduledFlush();
      pendingDeltas.clear();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      source.close();
    };
  }, [projectId]);

  const lastEventSig = session?.events.length
    ? `${session.events.length}:${session.events[session.events.length - 1]?.id}:${String(
        session.events[session.events.length - 1]?.text || '',
      ).length}`
    : '';

  useEffect(() => {
    stickToBottomRef.current = true;
  }, [sessionId]);

  useEffect(() => {
    if (!lastEventSig || !stickToBottomRef.current) return;
    const el = convRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    } else {
      chatEnd.current?.scrollIntoView({block: 'end'});
    }
  }, [lastEventSig]);

  useEffect(() => {
    const media = window.matchMedia('(max-width:760px)');
    const change = () => {
      if (media.matches) setSidebarOpen(false);
    };
    media.addEventListener('change', change);
    return () => media.removeEventListener('change', change);
  }, []);

  const openSettings = (tab: SettingsTab) => {
    setSettingsTab(tab);
    setSettingsOpen(true);
  };

  const selectProject = (nextId: string) => {
    if (nextId === projectId) return;
    if (
      tabs.some((t) => t.content !== t.disk) &&
      !window.confirm('切换项目将关闭未保存的标签页，继续吗？')
    )
      return;
    setProjectId(nextId);
    if (nextId) localStorage.setItem('local-ide-project', nextId);
    else localStorage.removeItem('local-ide-project');
  };

  const openProjectByPath = async (root: string) => {
    if (
      tabs.some((t) => t.content !== t.disk) &&
      !window.confirm('打开另一个项目将关闭未保存标签页，继续吗？')
    )
      return false;
    const p = await ide('/projects', {root});
    setProjects((list) => [p, ...list.filter((x) => x.id !== p.id)]);
    setProjectId(p.id);
    localStorage.setItem('local-ide-project', p.id);
    setRootInput(p.root);
    return true;
  };

  const openProjectNative = async () => {
    if (pickingNative) return;
    setPickingNative(true);
    setNotice('');
    try {
      const picked = await ide('/directories/pick-native', {
        initialPath: project?.root || rootInput || undefined,
      });
      if (picked?.cancelled || !picked?.path) return;
      await openProjectByPath(picked.path);
    } catch (e) {
      setNotice((e as Error).message);
    } finally {
      setPickingNative(false);
    }
  };

  const confirmRemoveProject = async () => {
    if (!projectToDelete || removingProject) return;
    const target = projectToDelete;
    setRemovingProject(true);
    setNotice('');
    try {
      const res = await ide('/projects/' + encodeURIComponent(target.id), undefined, 'DELETE');
      const nextList: Project[] = Array.isArray(res?.projects)
        ? res.projects
        : projects.filter((x) => x.id !== target.id);
      setProjects(nextList);
      if (target.id === projectId) {
        const nextProject = nextList[0];
        if (nextProject) {
          setProjectId(nextProject.id);
          localStorage.setItem('local-ide-project', nextProject.id);
        } else {
          setProjectId('');
          localStorage.removeItem('local-ide-project');
        }
      }
      setProjectToDelete(null);
      setNotice(`已从工作台移除「${target.name}」，电脑硬盘上的本地文件未受影响。`);
    } catch (e) {
      setNotice((e as Error).message);
    } finally {
      setRemovingProject(false);
    }
  };

  const openResearchDrawer = (tab: ResearchTab) => {
    setDrawerTab(tab);
    setDrawerOpen(true);
    setReturnTab(null);
  };

  const openFileRef = useRef<(path: string, line?: number, fromTab?: Exclude<ResearchTab, 'editor'>) => Promise<void>>(async () => {});
  const openFile = (path: string, line?: number, fromTab?: Exclude<ResearchTab, 'editor'>) =>
    work(async () => {
      const normalized = path.replaceAll('\\', '/').replace(/^\.\//, '');
      if (tabsRef.current.some((t) => t.path === normalized)) {
        setActivePath(normalized);
        setDrawerTab('editor');
        setDrawerOpen(true);
        if (fromTab) setReturnTab(fromTab);
        if (line) setRevealLine({line, seq: Date.now()});
        if (window.innerWidth < 1100) setSidebarOpen(false);
        return;
      }
      const f = await ide(
        '/file?projectId=' + projectId + '&path=' + encodeURIComponent(normalized),
      );
      setTabs((current) => [...current, {...f, disk: f.content}]);
      setActivePath(normalized);
      setDrawerTab('editor');
      setDrawerOpen(true);
      if (fromTab) setReturnTab(fromTab);
      if (line) setRevealLine({line, seq: Date.now()});
      if (window.innerWidth < 1100) setSidebarOpen(false);
      setPreview(undefined);
    });
  openFileRef.current = openFile;
  const handleConversationOpenFile = useCallback((filePath: string, line?: number) => {
    void openFileRef.current(filePath, line);
  }, []);

  const toggle = (entry: Entry) =>
    work(async () => {
      if (entry.blocked) throw Error('符号链接或目录联接不会被打开。');
      if (!entry.directory) {
        await openFile(entry.path);
        return;
      }
      if (expanded.has(entry.path)) {
        setExpanded((s) => {
          const n = new Set(s);
          n.delete(entry.path);
          return n;
        });
        return;
      }
      const list = await ide(
        '/tree?projectId=' + projectId + '&path=' + encodeURIComponent(entry.path),
      );
      setTrees((t) => ({...t, [entry.path]: list}));
      setExpanded((s) => new Set(s).add(entry.path));
    });

  const renderTree = (path = '', depth = 0): React.ReactNode =>
    (trees[path] || []).map((e) => (
      <div key={e.path}>
        <button
          className={'tree-entry ' + (activePath === e.path ? 'selected' : '')}
          style={{paddingLeft: 12 + depth * 15}}
          onClick={() => toggle(e)}
          title={e.path}
          disabled={e.blocked}
        >
          <span className="tree-arrow">
            {e.directory ? (expanded.has(e.path) ? '⌄' : '›') : ' '}
          </span>
          <span className={e.directory ? 'folder-icon' : 'file-symbol'}>
            {e.directory ? '▱' : fileGlyph(e.name)}
          </span>
          <span>{e.name}</span>
          {e.blocked && <small>链接</small>}
        </button>
        {expanded.has(e.path) && renderTree(e.path, depth + 1)}
      </div>
    ));

  const newSession = () =>
    work(async () => {
      const s = await ide('/sessions', {projectId, permission});
      setSessions((list) => [...list, s]);
      setSessionId(s.id);
    });

  const switchPermission = (next: 'read-only' | 'workspace-write') => {
    setPermission(next);
    if (!session || running || session.permission === next) return;
    void work(async () => {
      const updated = await ide(
        '/sessions/' + session.id + '/permission',
        {permission: next},
        'PUT',
      );
      setSessions((list) =>
        list.map((s) =>
          s.id === session.id
            ? {...s, permission: updated.permission, actualPermission: updated.actualPermission}
            : s,
        ),
      );
      setNotice(
        next === 'workspace-write'
          ? '已切换为「允许写入」模式：Agent 改写文件或执行命令前会弹出审批卡片。'
          : '已切换为「只读」模式：Agent 仅可浏览与阅读本地文件，不会修改磁盘。',
      );
    }, true);
  };

  const sendTask = () => {
    const trimmed = task.trim();
    if (!projectId || !model.loggedIn || !trimmed || busy || running || sendingRef.current) {
      return Promise.resolve();
    }
    sendingRef.current = true;
    stickToBottomRef.current = true;
    return work(async () => {
      try {
        let id = sessionId;
        if (!id) {
          const s = await ide('/sessions', {projectId, permission});
          setSessions((list) => (list.some((x) => x.id === s.id) ? list : [...list, s]));
          setSessionId(s.id);
          id = s.id;
        }
        const content = task;
        setTask('');
        await ide('/sessions/' + id + '/run', {text: content});
      } finally {
        sendingRef.current = false;
      }
    });
  };

  const refreshFile = () =>
    work(async () => {
      if (!file) return;
      if (
        file.content !== file.disk &&
        !window.confirm('重新读取将丢弃此标签页未保存的编辑，继续吗？')
      )
        return;
      const f = await ide('/file?projectId=' + projectId + '&path=' + encodeURIComponent(file.path));
      setTabs((t) => t.map((x) => (x.path === f.path ? {...f, disk: f.content} : x)));
      setPreview(undefined);
    });

  const approvals: Approval[] = [];
  for (const e of session?.events || []) {
    if (e.type === 'approval')
      approvals.push({approvalId: e.approvalId, kind: e.kind, details: e.details});
    if (e.type === 'approval-resolved') {
      const i = approvals.findIndex((a) => a.approvalId === e.approvalId);
      if (i >= 0) approvals.splice(i, 1);
    }
  }

  const effectiveDrawerWidth = drawerExpanded
    ? Math.max(580, Math.min(980, window.innerWidth - 420))
    : drawerWidth;

  const resize = (axis: 'vertical' | 'horizontal', event: React.PointerEvent) => {
    event.preventDefault();
    const start = axis === 'vertical' ? event.clientY : event.clientX;
    const original = axis === 'vertical' ? bottomHeight : effectiveDrawerWidth;
    const move = (e: PointerEvent) => {
      const delta = start - (axis === 'vertical' ? e.clientY : e.clientX);
      if (axis === 'vertical') {
        setBottomHeight(Math.max(140, Math.min(window.innerHeight - 240, original + delta)));
      } else {
        setDrawerExpanded(false);
        setDrawerWidth(Math.max(340, Math.min(window.innerWidth - 360, original + delta)));
      }
    };
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
  };

  return (
    <div className={'ide-app ' + (sidebarOpen ? 'sidebar-open' : 'sidebar-hidden')}>
      <header className="ide-top">
        <button
          className="icon-button"
          aria-label="切换侧栏"
          onClick={() => setSidebarOpen(!sidebarOpen)}
        >
          <PanelLeft size={19} />
        </button>
        <div className="ide-logo">
          <span className="logo-symbol">
            <MessageSquare size={18} />
          </span>
          <b>无界</b>
          <span className="brand-detail">Cell-free 科研 Agent</span>
        </div>

        <div className="header-project-group">
          <div className="header-project" title={project?.root || ''}>
            {project ? project.name : '未选择项目'}
          </div>
          <button
            className="header-open-btn"
            onClick={() => void openProjectNative()}
            disabled={pickingNative}
            title="调用 Windows 原生窗口选择本地项目文件夹"
          >
            {pickingNative ? <Loader2 size={14} className="spin" /> : <FolderOpen size={14} />}
            <span>{pickingNative ? '请在系统窗口选择文件夹...' : '打开本地项目'}</span>
          </button>
          <button
            className="header-browse-fallback"
            onClick={() => setRootModal(true)}
            disabled={pickingNative}
            title="手动输入路径或使用内置目录浏览器"
            aria-label="手动输入或内置浏览目录"
          >
            <FolderSearch size={13} />
            <span>手动输入/内置浏览</span>
          </button>
        </div>

        <div className="header-actions">
          <button
            className={'header-pill ' + (drawerOpen && drawerTab !== 'editor' ? 'active' : '')}
            onClick={() =>
              drawerOpen && drawerTab !== 'editor'
                ? setDrawerOpen(false)
                : openResearchDrawer('audit')
            }
          >
            <Wrench size={15} />
            <span>科研工具箱</span>
          </button>

          <a className="header-link" href="/?research=1" target="_blank" rel="noreferrer">
            <BookOpen size={15} />
            <span>知识库</span>
          </a>

          <button
            className="model-trigger"
            onClick={() => openSettings('model')}
            title={model.message}
          >
            <span className={`status-dot ${model.loggedIn ? 'ok' : 'warn'}`} />
            <span>{model.loggedIn ? model.mode : '连接模型 / API'}</span>
            <ChevronDown size={14} />
          </button>

          <button
            className="settings-trigger"
            onClick={() => openSettings('appearance')}
            aria-label="打开工作台设置"
          >
            <Settings size={16} />
            <span>设置</span>
          </button>

          <button
            className={'icon-button ' + (drawerOpen && drawerTab === 'editor' ? 'active' : '')}
            aria-label="切换编辑器"
            title="切换代码编辑器"
            onClick={() => {
              if (drawerOpen && drawerTab === 'editor') setDrawerOpen(false);
              else {
                setDrawerTab('editor');
                setDrawerOpen(true);
              }
            }}
          >
            <PanelRight size={19} />
          </button>
        </div>
      </header>

      <div className="ide-body">
        <aside className="explorer" data-mode={sidebarTab}>
          <div className="sidebar-primary">
            <button className="new-chat" onClick={newSession} disabled={!project}>
              <Plus size={16} /> 新对话
            </button>
            <button
              onClick={() => void openProjectNative()}
              className="open-project"
              disabled={pickingNative}
              title="弹出 Windows 原生选择文件夹窗口"
            >
              {pickingNative ? <Loader2 size={16} className="spin" /> : <FolderOpen size={16} />}
              <span>{pickingNative ? '请在系统窗口选择文件夹...' : '打开本地项目'}</span>
            </button>
            <button
              onClick={() => setRootModal(true)}
              className="fallback-browse-btn"
              disabled={pickingNative}
              title="手动输入路径或使用内置目录浏览"
            >
              <FolderSearch size={13} />
              <span>手动输入/内置浏览</span>
            </button>
          </div>

          <div className="project-switcher-row">
            <select
              aria-label="切换项目"
              className="project-select"
              value={projectId}
              onChange={(e) => selectProject(e.target.value)}
            >
              <option value="">选择本地项目</option>
              {projects.map((p) => (
                <option value={p.id} key={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            {project && (
              <button
                className="project-remove-btn"
                title="从工作台移除当前项目（不删除硬盘文件）"
                aria-label={`移除当前项目 ${project.name}`}
                onClick={() => setProjectToDelete(project)}
              >
                <Trash2 size={14} />
              </button>
            )}
          </div>

          {project && (
            <div className="root-caption" title={project.root}>
              {project.root}
            </div>
          )}

          <div className="explorer-tabs">
            <button
              className={sidebarTab === 'sessions' ? 'selected' : ''}
              onClick={() => setSidebarTab('sessions')}
            >
              对话
            </button>
            <button
              className={sidebarTab === 'files' ? 'selected' : ''}
              onClick={() => setSidebarTab('files')}
            >
              文件
            </button>
          </div>

          <div className="sidebar-recent">
            <h3>最近项目</h3>
            {projects.length === 0 ? (
              <p className="recent-empty-hint">暂无项目，点击上方打开本地目录</p>
            ) : (
              <div className="recent-project-list">
                {projects.map((p) => (
                  <div
                    key={p.id}
                    className={'recent-project-row ' + (p.id === projectId ? 'current' : '')}
                  >
                    <button
                      className="recent-project-open"
                      title={p.root}
                      onClick={() => selectProject(p.id)}
                    >
                      <FolderOpen size={15} />
                      <span>{p.name}</span>
                    </button>
                    <button
                      className="recent-project-remove"
                      title="仅从工作台移除（不删除硬盘文件）"
                      aria-label={`移除项目 ${p.name}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        setProjectToDelete(p);
                      }}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="pane-heading files-heading">
            项目文件
            <button
              title="刷新文件树"
              onClick={() =>
                work(async () => {
                  setTrees({'': await ide('/tree?projectId=' + projectId)});
                  setExpanded(new Set());
                })
              }
              disabled={!project}
            >
              ↻
            </button>
          </div>
          <div className="file-tree">
            {project ? (
              renderTree()
            ) : (
              <div className="explorer-empty">
                打开一个本机目录
                <br />
                浏览并编辑真实文件
              </div>
            )}
          </div>

          <div className="sessions-section">
            <div className="pane-heading">
              Agent 会话
              <button title="新会话" onClick={newSession} disabled={!project}>
                ＋
              </button>
            </div>
            <select
              aria-label="新会话权限"
              value={permission}
              onChange={(e) => setPermission(e.target.value)}
            >
              <option value="workspace-write">新会话：允许写入</option>
              <option value="read-only">新会话：只读</option>
            </select>
            <div className="session-list">
              {sessions.map((s) => (
                <button
                  key={s.id}
                  className={s.id === sessionId ? 'selected' : ''}
                  onClick={() => setSessionId(s.id)}
                >
                  <span>{s.status === 'running' ? '◌' : '◇'}</span>
                  <div>
                    {s.title}
                    <small>
                      {perm(s.actualPermission || s.permission)}
                      {s.status === 'running' ? ' · 执行中' : ''}
                    </small>
                  </div>
                </button>
              ))}
              {!sessions.length && <p>创建会话，给 Agent 一个科研任务</p>}
            </div>
          </div>
        </aside>

        <section className="workspace">
          <div
            className="workspace-top"
            style={{
              gridTemplateColumns: drawerOpen
                ? `minmax(0,1fr) 5px ${effectiveDrawerWidth}px`
                : 'minmax(0,1fr)',
              height: terminalOpen ? `calc(100% - ${bottomHeight}px - 5px)` : '100%',
            }}
          >
            <aside className="agent-pane">
              <div className="agent-toolbar">
                <span>{session?.title || '新科研对话'}</span>
                {running && (
                  <button
                    className="danger"
                    onClick={() =>
                      work(async () => {
                        await ide('/sessions/' + sessionId + '/cancel', {});
                      })
                    }
                  >
                    取消任务
                  </button>
                )}
              </div>

              <div
                className="agent-conversation"
                ref={convRef}
                onScroll={() => {
                  const el = convRef.current;
                  if (!el) return;
                  const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
                  stickToBottomRef.current = distanceFromBottom < 80;
                }}
              >
                {!model.loggedIn && (
                  <div className="connection-banner">
                    <span className="connection-dot" />
                    <span>
                      {model.providerMode === 'openai-compatible'
                        ? model.message
                        : '连接 Codex 订阅或配置 OpenAI 兼容 API 开始对话；文件、体检、编译与终端可直接使用。'}
                    </span>
                    <button onClick={() => openSettings('model')}>配置模型 / API</button>
                  </div>
                )}

                {session?.events.some((e) =>
                  ['user-message', 'agent-delta', 'agent-item', 'agent-status', 'agent-error'].includes(
                    e.type,
                  ),
                ) ? (
                  <div className="conversation-column">
                    <Conversation
                      events={session.events}
                      onOpenFile={handleConversationOpenFile}
                    />
                    {running && approvals.length === 0 && (
                      <div className="conversation-running-bar" role="status">
                        <Loader2 size={13} className="spin" />
                        <span>
                          {session?.status === 'canceling' ? '正在取消任务…' : '科研助手思考与执行中…'}
                        </span>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="agent-empty">
                    <div className="welcome-mark">
                      <MessageSquare size={26} />
                    </div>
                    <h1>一起推进你的通信研究</h1>
                    <p>
                      读取本地论文与仿真代码，一键深度体检、隔离编译预览、MATLAB 规范出图，
                      <br />
                      把分析过程与审慎修改留在同一工作台里。
                    </p>

                    {project && (
                      <div className="quick-research-bar">
                        <button onClick={() => openResearchDrawer('audit')}>
                          <FileSearch size={15} /> 论文一键深度体检
                        </button>
                        <button onClick={() => openResearchDrawer('compile')}>
                          <FileText size={15} /> LaTeX 隔离编译预览
                        </button>
                        <button onClick={() => openResearchDrawer('figures')}>
                          <ImageIcon size={15} /> MATLAB 出图规范化
                        </button>
                        <button onClick={() => openResearchDrawer('polish')}>
                          <Sparkles size={15} /> 受保护替换与润色
                        </button>
                      </div>
                    )}

                    <div className="task-suggestions">
                      <button
                        onClick={() =>
                          setTask(
                            '请梳理当前项目的仿真入口、参数与结果文件，说明如何复现实验，暂不修改文件。',
                          )
                        }
                      >
                        <TerminalSquare size={15} /> 梳理仿真项目
                      </button>
                      <button
                        onClick={() =>
                          setTask(
                            '请阅读当前项目的论文和代码，核对公式符号与实现参数，先报告依据，不修改文件。',
                          )
                        }
                      >
                        <FolderOpen size={15} /> 核对论文与代码
                      </button>
                      <a href="/?research=1" target="_blank" rel="noreferrer">
                        <BookOpen size={15} /> 查阅知识库
                      </a>
                    </div>

                    {!project && (
                      <div className="welcome-open-actions">
                        <button
                          className="welcome-open"
                          onClick={() => void openProjectNative()}
                          disabled={pickingNative}
                        >
                          {pickingNative ? (
                            <Loader2 size={16} className="spin" />
                          ) : (
                            <FolderOpen size={16} />
                          )}
                          <span>
                            {pickingNative ? '请在系统窗口选择文件夹...' : '打开本地项目'}
                          </span>
                        </button>
                        <button
                          className="welcome-fallback-btn"
                          onClick={() => setRootModal(true)}
                          disabled={pickingNative}
                        >
                          <FolderSearch size={14} />
                          <span>手动输入/内置浏览</span>
                        </button>
                      </div>
                    )}

                    {!project && projects.length > 0 && (
                      <div className="welcome-recent">
                        <div className="welcome-recent-head">
                          <h3>最近项目</h3>
                          <small>点击卡片进入工作台，移除仅清理列表不删硬盘文件</small>
                        </div>
                        <div className="welcome-recent-grid">
                          {projects.map((p) => (
                            <div className="welcome-project-card" key={p.id}>
                              <button
                                className="welcome-card-main"
                                onClick={() => selectProject(p.id)}
                                title={p.root}
                              >
                                <div className="welcome-card-title">
                                  <FolderOpen size={16} />
                                  <strong>{p.name}</strong>
                                </div>
                                <span className="welcome-card-path">{p.root}</span>
                              </button>
                              <button
                                className="welcome-card-remove"
                                title="仅从工作台移除，不删除电脑硬盘文件"
                                aria-label={`移除最近项目 ${p.name}`}
                                onClick={() => setProjectToDelete(p)}
                              >
                                <Trash2 size={13} />
                                <span>移除</span>
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {approvals.map((a) => (
                  <div className="approval-card" key={a.approvalId} data-kind={a.kind}>
                    <div className="approval-card-head">
                      <ShieldAlert size={17} />
                      <b>
                        {a.kind === 'command'
                          ? '命令执行审批'
                          : a.details.isNewFile
                            ? '新建文件审批'
                            : '文件写入审批'}
                      </b>
                      {a.kind === 'file' &&
                        (a.details.addedLines !== undefined || a.details.removedLines !== undefined) && (
                          <span className="diff-stat-pill">
                            <em className="stat-add">+{a.details.addedLines ?? 0}</em>
                            <em className="stat-del">-{a.details.removedLines ?? 0}</em>
                          </span>
                        )}
                    </div>
                    {a.details.reason && <p>{a.details.reason}</p>}
                    {a.details.command && (
                      <div className="approval-cmd-box">
                        <span className="approval-cmd-prefix">PS &gt;</span>
                        <pre>{a.details.command}</pre>
                      </div>
                    )}
                    {a.details.cwd && <small>工作目录：{a.details.cwd}</small>}
                    {a.details.grantRoot && <small>写入范围：{a.details.grantRoot}</small>}
                    {a.details.changes?.map((c: any, i: number) => (
                      <details className="approval-diff-details" key={i} open>
                        <summary>
                          <FileCode2 size={14} />
                          <span>{c.path}</span>
                          {c.isNewFile && <em className="badge-new">新建</em>}
                        </summary>
                        <UnifiedDiffView diff={c.diff || ''} />
                      </details>
                    ))}
                    <div className="approval-actions">
                      <button
                        className="primary"
                        onClick={() =>
                          work(async () => {
                            await ide('/approvals/' + a.approvalId, {decision: 'accept'});
                          })
                        }
                        disabled={busy}
                      >
                        <CheckCircle2 size={15} />
                        {a.kind === 'command' ? '批准并执行' : '批准并写入'}
                      </button>
                      <button
                        onClick={() =>
                          work(async () => {
                            await ide('/approvals/' + a.approvalId, {decision: 'decline'});
                          })
                        }
                        disabled={busy}
                      >
                        <XCircle size={15} /> 拒绝
                      </button>
                      <button
                        className="danger"
                        onClick={() =>
                          work(async () => {
                            await ide('/approvals/' + a.approvalId, {decision: 'cancel'});
                          })
                        }
                        disabled={busy}
                      >
                        取消任务
                      </button>
                    </div>
                  </div>
                ))}
                <div ref={chatEnd} />
              </div>

              <div className="task-compose">
                <div className="composer-box">
                  <textarea
                    aria-label="Agent 任务"
                    value={task}
                    onChange={(e) => setTask(e.target.value)}
                    placeholder="描述你的科研任务，例如：查看项目目录结构、阅读论文或修改仿真参数…（Enter 发送，Shift + Enter 换行）"
                    onCompositionStart={() => {
                      composingRef.current = true;
                    }}
                    onCompositionEnd={() => {
                      composingRef.current = false;
                      lastCompositionEndRef.current = performance.now();
                    }}
                    onKeyDown={(e) => {
                      const native = e.nativeEvent as KeyboardEvent;
                      const justEndedComposition =
                        !composingRef.current &&
                        lastCompositionEndRef.current > 0 &&
                        performance.now() - lastCompositionEndRef.current < 40;
                      if (
                        !shouldSubmitOnEnter({
                          key: e.key,
                          shiftKey: e.shiftKey,
                          ctrlKey: e.ctrlKey,
                          altKey: e.altKey,
                          metaKey: e.metaKey,
                          isComposing: native.isComposing,
                          keyCode: native.keyCode || e.keyCode,
                          composing: composingRef.current || justEndedComposition,
                        })
                      ) {
                        return;
                      }
                      e.preventDefault();
                      if (!project || !model.loggedIn || !task.trim() || busy || running) return;
                      void sendTask();
                    }}
                  />
                  <div className="composer-controls">
                    <button
                      aria-label="浏览项目文件"
                      onClick={() => {
                        setSidebarOpen(true);
                        setSidebarTab('files');
                      }}
                    >
                      <FolderOpen size={17} />
                      <span>文件</span>
                    </button>
                    <button
                      aria-label="切换命令终端"
                      className={terminalOpen ? 'is-active' : ''}
                      onClick={() => setTerminalOpen(!terminalOpen)}
                    >
                      <TerminalSquare size={17} />
                      <span>终端</span>
                    </button>
                    <button
                      aria-label="打开科研工具箱"
                      className={drawerOpen && drawerTab !== 'editor' ? 'is-active' : ''}
                      onClick={() => openResearchDrawer('audit')}
                    >
                      <Wrench size={16} />
                      <span>科研工具</span>
                    </button>

                    <div
                      className="permission-toggle"
                      role="group"
                      aria-label="当前会话本地文件权限"
                      title={
                        running
                          ? '任务执行中，完成后可切换权限'
                          : '切换只读或允许写入权限（写入与命令均需经你审批）'
                      }
                    >
                      <button
                        type="button"
                        className={effectivePermission === 'read-only' ? 'active readonly' : ''}
                        disabled={!!running || busy}
                        aria-pressed={effectivePermission === 'read-only'}
                        onClick={() => switchPermission('read-only')}
                      >
                        <Lock size={13} />
                        <span>只读</span>
                      </button>
                      <button
                        type="button"
                        className={effectivePermission === 'workspace-write' ? 'active writable' : ''}
                        disabled={!!running || busy}
                        aria-pressed={effectivePermission === 'workspace-write'}
                        onClick={() => switchPermission('workspace-write')}
                      >
                        <Pencil size={13} />
                        <span>允许写入</span>
                      </button>
                    </div>

                    <button className="composer-model" onClick={() => openSettings('model')}>
                      <span className={`status-dot ${model.loggedIn ? 'ok' : 'warn'}`} />
                      <span>{model.loggedIn ? model.mode : '连接模型'}</span>
                      <ChevronDown size={13} />
                    </button>
                    <button
                      className="send-button"
                      aria-label="发送任务"
                      title="Enter 发送，Shift + Enter 换行"
                      disabled={!project || !model.loggedIn || !task.trim() || busy || !!running}
                      onClick={() => void sendTask()}
                    >
                      <ArrowUp size={19} />
                    </button>
                  </div>
                </div>
                <div className="composer-caption">
                  <span>{project ? project.name : '尚未打开本地项目'}</span>
                  <span className="composer-shortcut-hint">Enter 发送，Shift + Enter 换行</span>
                  <span className={`perm-hint ${effectivePermission}`}>
                    {effectivePermission === 'read-only'
                      ? '只读模式：可浏览和阅读本地文件；切换到“允许写入”后可经你审批修改本地文件'
                      : '允许写入：可经你审批修改本地文件与执行终端命令'}
                  </span>
                </div>
              </div>
            </aside>

            <div
              className="vertical-resizer"
              hidden={!drawerOpen}
              onPointerDown={(e) => resize('horizontal', e)}
            />

            <section className="editor-pane" hidden={!drawerOpen}>
              <div className="drawer-mode-bar">
                <div className="drawer-tabs">
                  <button
                    className={drawerTab === 'editor' ? 'active' : ''}
                    onClick={() => setDrawerTab('editor')}
                  >
                    编辑器
                  </button>
                  <button
                    className={drawerTab === 'audit' ? 'active' : ''}
                    onClick={() => setDrawerTab('audit')}
                  >
                    论文体检
                    {auditReport && <em className="tab-count">{auditReport.summary.total}</em>}
                  </button>
                  <button
                    className={drawerTab === 'compile' ? 'active' : ''}
                    onClick={() => setDrawerTab('compile')}
                  >
                    隔离编译
                  </button>
                  <button
                    className={drawerTab === 'figures' ? 'active' : ''}
                    onClick={() => setDrawerTab('figures')}
                  >
                    MATLAB 出图
                  </button>
                  <button
                    className={drawerTab === 'polish' ? 'active' : ''}
                    onClick={() => setDrawerTab('polish')}
                  >
                    替换/润色
                  </button>
                </div>
                <div className="drawer-win-actions">
                  <button
                    className="icon-mini"
                    title={drawerExpanded ? '恢复默认宽度' : '加宽右侧工作区'}
                    onClick={() => setDrawerExpanded(!drawerExpanded)}
                  >
                    {drawerExpanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
                  </button>
                  <button
                    className="icon-mini"
                    title="收起右侧工作区"
                    onClick={() => setDrawerOpen(false)}
                  >
                    <X size={16} />
                  </button>
                </div>
              </div>

              {drawerTab === 'editor' ? (
                <>
                  <div className="editor-tabs">
                    {returnTab && (
                      <button
                        className="return-pill"
                        onClick={() => {
                          setDrawerTab(returnTab);
                          setReturnTab(null);
                        }}
                      >
                        <ArrowLeft size={13} />
                        {returnTab === 'audit' ? '返回体检' : '返回编译'}
                      </button>
                    )}
                    {tabs.map((t) => (
                      <button
                        key={t.path}
                        className={t.path === activePath ? 'active' : ''}
                        onClick={() => {
                          setActivePath(t.path);
                          setPreview(undefined);
                        }}
                      >
                        <span className="file-symbol">{fileGlyph(t.path)}</span>
                        <span>{t.path.split('/').pop()}</span>
                        {t.content !== t.disk && <span className="dirty-dot">●</span>}
                        <span
                          className="tab-close"
                          role="button"
                          aria-label={'关闭 ' + t.path}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (
                              t.content !== t.disk &&
                              !window.confirm('关闭将丢弃未保存编辑，继续吗？')
                            )
                              return;
                            setTabs((current) => current.filter((x) => x.path !== t.path));
                            if (activePath === t.path)
                              setActivePath(tabs.find((x) => x.path !== t.path)?.path || '');
                          }}
                        >
                          ×
                        </span>
                      </button>
                    ))}
                  </div>
                  {file ? (
                    <>
                      <div className="editor-path">
                        <span title={file.path}>{file.path}</span>
                        <button onClick={refreshFile} disabled={busy}>
                          从磁盘重读
                        </button>
                        <button
                          className="primary"
                          disabled={busy || file.content === file.disk}
                          onClick={() =>
                            work(async () => {
                              const p = await ide('/file/preview', {
                                projectId,
                                path: file.path,
                                content: file.content,
                                version: file.version,
                              });
                              setPreview({...p, before: file.disk});
                            })
                          }
                        >
                          检查保存差异
                        </button>
                      </div>
                      {preview && preview.path === file.path ? (
                        <>
                          <div className="diff-actions">
                            <span>磁盘版本 → 编辑版本</span>
                            <button onClick={() => setPreview(undefined)}>返回编辑</button>
                            <button
                              className="primary"
                              disabled={busy}
                              onClick={() =>
                                work(async () => {
                                  const f = await ide('/file/apply', {
                                    id: preview.id,
                                    confirm: true,
                                    projectId,
                                  });
                                  setTabs((list) =>
                                    list.map((t) =>
                                      t.path === f.path ? {...f, disk: f.content} : t,
                                    ),
                                  );
                                  setPreview(undefined);
                                  setNotice('已保存真实项目文件，修改前快照保存在应用数据目录。');
                                })
                              }
                            >
                              确认差异并保存文件
                            </button>
                          </div>
                          <FileDiff
                            before={preview.before}
                            after={preview.content}
                            path={file.path}
                            theme={prefs.theme}
                          />
                        </>
                      ) : (
                        <CodeEditor
                          path={file.path}
                          value={file.content}
                          revealLine={revealLine}
                          theme={prefs.theme}
                          onChange={(content) =>
                            setTabs((list) =>
                              list.map((t) => (t.path === file.path ? {...t, content} : t)),
                            )
                          }
                        />
                      )}
                      <div className="editor-meta">
                        <span>UTF-8</span>
                        <span>{file.content.split('\n').length} 行</span>
                        <span>
                          {file.content === file.disk ? '磁盘版本已同步' : '有未保存编辑'}
                        </span>
                      </div>
                    </>
                  ) : (
                    <div className="editor-welcome">
                      <h2>本地文件与差异预览</h2>
                      <p>从左侧“文件”栏点击任意 .tex / .bib / 仿真脚本即可在此阅读和编辑，支持 LaTeX 语法高亮与快照差异保存。</p>
                      <button
                        className="primary"
                        onClick={() => {
                          setSidebarOpen(true);
                          setSidebarTab('files');
                        }}
                      >
                        浏览项目文件树
                      </button>
                    </div>
                  )}
                </>
              ) : (
                <ResearchToolsPanel
                  activeTab={drawerTab}
                  projectId={projectId}
                  projectName={project?.name}
                  activeFile={file ? {path: file.path, content: file.content} : undefined}
                  modelLoggedIn={model.loggedIn}
                  onJumpToLocation={(filePath, line, from) => void openFile(filePath, line, from)}
                  onApplyTextToEditor={(nextText) => {
                    if (!file) return;
                    setTabs((list) =>
                      list.map((t) => (t.path === file.path ? {...t, content: nextText} : t)),
                    );
                    setDrawerTab('editor');
                  }}
                  onOpenMainTex={(texPath) => void openFile(texPath)}
                  onOpenModelModal={() => openSettings('model')}
                  onNotify={(msg) => setNotice(msg)}
                  auditReport={auditReport}
                  setAuditReport={setAuditReport}
                  compileResult={compileResult}
                  setCompileResult={setCompileResult}
                />
              )}
            </section>
          </div>

          <div
            className="horizontal-resizer"
            hidden={!terminalOpen}
            onPointerDown={(e) => resize('vertical', e)}
          />

          <section className="bottom-pane" hidden={!terminalOpen} style={{height: bottomHeight}}>
            <div className="bottom-tabs">
              <button
                className={terminalTab === 'terminal' ? 'active' : ''}
                onClick={() => setTerminalTab('terminal')}
              >
                命令终端
              </button>
              <button
                className={terminalTab === 'events' ? 'active' : ''}
                onClick={() => setTerminalTab('events')}
              >
                Agent 执行事件
              </button>
              <span>
                {terminalTab === 'terminal' ? 'PowerShell · 非 PTY · 本机权限' : connection}
              </span>
              {terminalTab === 'terminal' && activeJob && (
                <>
                  <select
                    aria-label="终端历史"
                    value={activeJob.id}
                    onChange={(e) => setTerminalId(e.target.value)}
                  >
                    {jobs.map((j, i) => (
                      <option key={j.id} value={j.id}>
                        命令 {i + 1} · {j.status}
                      </option>
                    ))}
                  </select>
                  {['running', 'canceling'].includes(activeJob.status) && (
                    <button
                      className="danger"
                      onClick={() =>
                        work(async () => {
                          await ide('/terminal/' + activeJob.id + '/cancel', {});
                        })
                      }
                    >
                      取消命令
                    </button>
                  )}
                </>
              )}
            </div>
            {terminalTab === 'terminal' ? (
              <>
                <div className="terminal-output">
                  {activeJob ? (
                    <>
                      <div className="terminal-command">
                        <span>{project?.root} &gt;</span> {activeJob.command}
                      </div>
                      <pre>{activeJob.output || '等待进程输出…'}</pre>
                      {!['running', 'canceling'].includes(activeJob.status) && (
                        <div className={'exit-code ' + (activeJob.code === 0 ? 'success' : '')}>
                          {activeJob.status} · 退出码 {activeJob.code ?? '无'}
                        </div>
                      )}
                    </>
                  ) : (
                    <div className="terminal-idle">
                      PowerShell 命令终端 · {project?.root || '未选择项目'}
                      <br />
                      <span>在本机真实执行命令，工作目录绑定当前项目；不是完整交互 PTY。</span>
                    </div>
                  )}
                </div>
                <form
                  className="terminal-input"
                  onSubmit={(e) => {
                    e.preventDefault();
                    setTerminalConfirm(true);
                  }}
                >
                  <span>PS &gt;</span>
                  <input
                    aria-label="PowerShell 命令"
                    value={command}
                    onChange={(e) => setCommand(e.target.value)}
                    placeholder="输入命令，例如 Get-ChildItem"
                    disabled={!project}
                  />
                  <button disabled={!project || !command.trim() || busy}>运行</button>
                </form>
              </>
            ) : (
              <div className="execution-list">
                {(session?.events || [])
                  .filter((e) =>
                    [
                      'agent-item',
                      'agent-status',
                      'command-output',
                      'agent-diff',
                      'turn-started',
                      'turn-completed',
                      'agent-error',
                      'approval',
                      'approval-resolved',
                    ].includes(e.type),
                  )
                  .map((e) => (
                    <ExecutionEvent event={e} key={e.id} />
                  ))}
                {!session?.events.length && (
                  <p>此处显示官方 Codex 或 API 模式的真实执行事件，不生成模拟工具调用。</p>
                )}
              </div>
            )}
          </section>
        </section>
      </div>

      <footer className="ide-status">
        <span>⌁ {connection}</span>
        <span>{project?.root || '本地 Agent IDE'}</span>
        <span>
          {model.loggedIn ? model.mode : model.version || '官方 Codex'} ·{' '}
          <b>{busy ? '处理中' : '就绪'}</b>
        </span>
      </footer>

      {notice && (
        <div className="ide-notice" role="status">
          <span>{notice}</span>
          <button onClick={() => setNotice('')}>×</button>
        </div>
      )}

      {rootModal && (
        <DirectoryPicker
          initial={project?.root || rootInput}
          recent={projects.map((p) => ({name: p.name, path: p.root}))}
          onClose={() => setRootModal(false)}
          onOpen={async (root) => {
            const opened = await openProjectByPath(root);
            if (opened) setRootModal(false);
          }}
        />
      )}

      {projectToDelete && (
        <div
          className="modal-backdrop"
          onClick={() => {
            if (!removingProject) setProjectToDelete(null);
          }}
        >
          <section
            className="ide-modal remove-project-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="remove-project-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-title">
              <h2 id="remove-project-title">从工作台移除项目</h2>
              <button
                onClick={() => setProjectToDelete(null)}
                disabled={removingProject}
                aria-label="关闭确认窗口"
              >
                ×
              </button>
            </div>
            <p className="remove-project-desc">
              确认将项目 <strong>{projectToDelete.name}</strong> 从工作台列表中移除吗？
            </p>
            <div className="remove-project-path" title={projectToDelete.root}>
              {projectToDelete.root}
            </div>
            <div className="remove-safety-note">
              <strong>仅从工作台列表移除，不会删除电脑硬盘上的本地文件。</strong>
              <span>原文件夹中的论文、代码与实验数据将保持原样，后续可随时重新打开。</span>
            </div>
            <div className="modal-actions">
              <button onClick={() => setProjectToDelete(null)} disabled={removingProject}>
                取消
              </button>
              <button
                className="danger-solid"
                onClick={() => void confirmRemoveProject()}
                disabled={removingProject}
              >
                {removingProject ? '正在移除…' : '确认移除'}
              </button>
            </div>
          </section>
        </div>
      )}

      {terminalConfirm && (
        <div className="modal-backdrop">
          <section className="ide-modal">
            <div className="modal-title">
              <h2>运行本机命令</h2>
              <button onClick={() => setTerminalConfirm(false)}>×</button>
            </div>
            <p>工作目录：{project?.root}</p>
            <pre>{command}</pre>
            <div className="modal-help">
              这是非 PTY 命令终端，不经过 Codex 沙箱。命令可使用你的系统权限访问其他目录；请确认命令内容。
            </div>
            <div className="modal-actions">
              <button onClick={() => setTerminalConfirm(false)}>取消</button>
              <button
                className="primary"
                onClick={() =>
                  work(async () => {
                    const j = await ide('/terminal', {projectId, command});
                    setJobs((list) => (list.some((x) => x.id === j.id) ? list : [...list, j]));
                    setTerminalId(j.id);
                    setCommand('');
                    setTerminalConfirm(false);
                    setTerminalTab('terminal');
                  })
                }
              >
                确认并运行
              </button>
            </div>
          </section>
        </div>
      )}

      {settingsOpen && (
        <SettingsModal
          initialTab={settingsTab}
          prefs={prefs}
          onChangePrefs={setPrefs}
          model={model}
          onModelUpdated={(status) => setModel(status)}
          profile={profile}
          onProfileChange={setProfile}
          onSaveProfile={async () => {
            await api('/profile', profile, 'PUT');
            setNotice('CF 研究画像已保存，未自动发送给模型。');
          }}
          onNotify={(msg) => setNotice(msg)}
          onClose={() => setSettingsOpen(false)}
        />
      )}
    </div>
  );
}

function fileGlyph(name: string) {
  const ext = name.split('.').pop()?.toLowerCase();
  return ext === 'ts' || ext === 'tsx'
    ? 'TS'
    : ext === 'js'
      ? 'JS'
      : ext === 'py'
        ? 'Py'
        : ext === 'md'
          ? 'M↓'
          : ext === 'tex'
            ? 'TeX'
            : ext === 'bib'
              ? 'Bib'
              : ext === 'fig'
                ? 'Fig'
                : ext === 'pdf'
                  ? 'PDF'
                  : '≡';
}

function UnifiedDiffView({diff}: {diff: string}) {
  const lines = (diff || '').split('\n');
  return (
    <pre className="unified-diff">
      {lines.map((line, idx) => {
        const cls =
          line.startsWith('+++') || line.startsWith('---')
            ? 'ud-file'
            : line.startsWith('@@')
              ? 'ud-hunk'
              : line.startsWith('+')
                ? 'ud-add'
                : line.startsWith('-')
                  ? 'ud-del'
                  : 'ud-ctx';
        return (
          <span className={cls} key={idx}>
            {line}
            {'\n'}
          </span>
        );
      })}
    </pre>
  );
}

function toolMeta(toolName?: string) {
  switch (toolName) {
    case 'list_directory':
      return {label: '浏览目录', Icon: FolderOpen};
    case 'read_file':
      return {label: '读取文件', Icon: FileText};
    case 'search_files':
      return {label: '搜索项目', Icon: Search};
    case 'edit_file':
      return {label: '修改文件', Icon: Pencil};
    case 'write_file':
      return {label: '写入文件', Icon: FileCode2};
    case 'run_command':
      return {label: '执行命令', Icon: TerminalSquare};
    default:
      return {label: toolName || '工具调用', Icon: Wrench};
  }
}

function toolStatusLabel(status?: string) {
  switch (status) {
    case 'inProgress':
      return '执行中…';
    case 'completed':
      return '已完成';
    case 'declined':
      return '已拒绝';
    case 'blocked':
      return '只读拦截';
    case 'canceled':
      return '已取消';
    case 'error':
      return '失败';
    default:
      return status || '';
  }
}

type TimelineRow =
  | {kind: 'chat'; id: string; role: 'user' | 'agent' | 'error' | 'status' | 'notice'; text: string}
  | {kind: 'tool'; id: string; item: any};

type ToolStepEntry = {id: string; item: any};
type GroupedTimelineRow =
  | {kind: 'chat'; id: string; role: 'user' | 'agent' | 'error' | 'status' | 'notice'; text: string}
  | {kind: 'tool-group'; id: string; steps: ToolStepEntry[]};

function resolveToolInfo(item: any) {
  const isToolCall = item.type === 'toolCall';
  const toolName = isToolCall
    ? item.toolName
    : item.type === 'commandExecution'
      ? 'run_command'
      : 'edit_file';
  const {label, Icon} = toolMeta(toolName);
  const status = item.status || 'completed';
  const primaryText = item.summary || item.argsSummary || item.command || item.path || '';
  const diffText =
    item.diff ||
    (Array.isArray(item.changes) && item.changes[0]?.diff ? item.changes[0].diff : '');
  const previewText = item.outputPreview || item.aggregatedOutput || '';
  return {toolName, label, Icon, status, primaryText, diffText, previewText};
}

function ToolStepRow({
  step,
  onOpenFile,
  insideGroup,
}: {
  step: ToolStepEntry;
  onOpenFile?: (path: string, line?: number) => void;
  insideGroup: boolean;
}) {
  const {item} = step;
  const {toolName, label, Icon, status, primaryText, diffText, previewText} = resolveToolInfo(item);
  const hasDetail = Boolean(diffText || previewText);
  const [expanded, setExpanded] = useState(() => Boolean(diffText && status === 'completed'));

  const canOpenFile =
    onOpenFile &&
    item.path &&
    ['read_file', 'edit_file', 'write_file'].includes(toolName) &&
    status !== 'error';

  return (
    <div
      className={`tool-step-row status-${status}${insideGroup ? ' in-group' : ' standalone'}${expanded ? ' is-open' : ''}`}
    >
      <div
        className={`tool-step-bar${hasDetail ? ' is-expandable' : ''}`}
        role={hasDetail ? 'button' : undefined}
        tabIndex={hasDetail ? 0 : undefined}
        aria-expanded={hasDetail ? expanded : undefined}
        onClick={() => {
          if (hasDetail) setExpanded((v) => !v);
        }}
        onKeyDown={(e) => {
          if (hasDetail && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault();
            setExpanded((v) => !v);
          }
        }}
      >
        <span className="tool-step-chevron" aria-hidden="true">
          {hasDetail ? (
            expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />
          ) : (
            <span className="tool-step-dot" />
          )}
        </span>
        <span className="tool-step-icon">
          {status === 'inProgress' ? <Loader2 size={13} className="spin" /> : <Icon size={13} />}
        </span>
        <span className="tool-step-label">{label}</span>
        {primaryText && (
          <span className="tool-step-summary" title={primaryText}>
            {primaryText}
          </span>
        )}
        {item.addedLines !== undefined && item.removedLines !== undefined && (
          <span className="diff-stat-pill">
            <em className="stat-add">+{item.addedLines}</em>
            <em className="stat-del">-{item.removedLines}</em>
          </span>
        )}
        {canOpenFile && (
          <button
            type="button"
            className="tool-open-file-btn"
            onClick={(e) => {
              e.stopPropagation();
              onOpenFile(item.path, item.startLine);
            }}
            title={`在编辑器打开 ${item.path}`}
          >
            打开文件
          </button>
        )}
        <span className={`tool-step-status status-${status}`}>{toolStatusLabel(status)}</span>
      </div>

      {hasDetail && expanded && (
        <div className="tool-step-detail-body">
          {diffText ? (
            <UnifiedDiffView diff={diffText} />
          ) : (
            <pre className="tool-step-output">{previewText}</pre>
          )}
        </div>
      )}
    </div>
  );
}

const ToolTraceGroup = React.memo(function ToolTraceGroup({
  steps,
  onOpenFile,
}: {
  steps: ToolStepEntry[];
  onOpenFile?: (path: string, line?: number) => void;
}) {
  if (steps.length === 1) {
    return <ToolStepRow step={steps[0]} onOpenFile={onOpenFile} insideGroup={false} />;
  }

  const infos = steps.map((s) => resolveToolInfo(s.item));
  const hasInProgress = infos.some((x) => x.status === 'inProgress');
  const hasIssue = infos.some((x) =>
    ['error', 'blocked', 'declined', 'canceled'].includes(x.status),
  );
  const hasDiff = infos.some((x) => Boolean(x.diffText));
  const defaultOpen = hasInProgress || hasIssue || hasDiff;
  const [userOpen, setUserOpen] = useState<boolean | null>(null);
  const open = userOpen ?? defaultOpen;

  const counts = new Map<string, number>();
  for (const info of infos) {
    counts.set(info.label, (counts.get(info.label) || 0) + 1);
  }
  const breakdown = [...counts.entries()]
    .map(([name, count]) => (count > 1 ? `${name} ×${count}` : name))
    .join(' · ');

  const groupStatus = hasInProgress
    ? 'inProgress'
    : infos.some((x) => x.status === 'error')
      ? 'error'
      : hasIssue
        ? 'blocked'
        : 'completed';

  return (
    <div className={`tool-trace-group status-${groupStatus}${open ? ' is-open' : ''}`}>
      <button
        type="button"
        className="tool-trace-header"
        aria-expanded={open}
        onClick={() => setUserOpen(!open)}
      >
        <span className="tool-step-chevron" aria-hidden="true">
          {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        </span>
        <span className="tool-step-icon">
          {hasInProgress ? <Loader2 size={13} className="spin" /> : <Wrench size={13} />}
        </span>
        <span className="tool-trace-title">
          {hasInProgress
            ? `正在执行工具调用（${steps.length} 步）…`
            : `已执行 ${steps.length} 步工具调用`}
        </span>
        <span className="tool-trace-breakdown" title={breakdown}>
          {breakdown}
        </span>
        <span className={`tool-step-status status-${groupStatus}`}>
          {hasInProgress ? '执行中…' : hasIssue ? '有提醒' : '已完成'}
        </span>
      </button>
      {open && (
        <div className="tool-trace-list">
          {steps.map((step) => (
            <ToolStepRow key={step.id} step={step} onOpenFile={onOpenFile} insideGroup />
          ))}
        </div>
      )}
    </div>
  );
});

const ChatMessageRow = React.memo(function ChatMessageRow({
  role,
  text,
}: {
  role: 'user' | 'agent' | 'error' | 'status' | 'notice';
  text: string;
}) {
  if (role === 'notice') {
    return (
      <div className="chat-message notice">
        <AlertTriangle size={15} />
        <span>{text}</span>
      </div>
    );
  }

  if (role === 'status') {
    return (
      <div className="chat-status-inline">
        <span>{text}</span>
      </div>
    );
  }

  return (
    <div className={'chat-message ' + role}>
      <div className="chat-role">
        {role === 'user' ? '你' : role === 'agent' ? '科研助手' : '执行提示'}
      </div>
      {role === 'agent' ? (
        <MarkdownMessage text={text} />
      ) : (
        <pre className="chat-plain">{text}</pre>
      )}
    </div>
  );
});

const Conversation = React.memo(function Conversation({
  events,
  onOpenFile,
}: {
  events: Event[];
  onOpenFile?: (path: string, line?: number) => void;
}) {
  const grouped = useMemo(() => {
    const rows: TimelineRow[] = [];
    const chatById = new Map<string, Extract<TimelineRow, {kind: 'chat'}>>();
    const toolById = new Map<string, Extract<TimelineRow, {kind: 'tool'}>>();

    for (const e of events) {
      if (e.type === 'user-message') {
        rows.push({kind: 'chat', id: `u-${e.id}`, role: 'user', text: e.text});
      } else if (e.type === 'agent-delta') {
        let r = chatById.get(e.itemId);
        if (!r) {
          r = {kind: 'chat', id: e.itemId, role: 'agent', text: ''};
          chatById.set(e.itemId, r);
          rows.push(r);
        }
        r.text += e.text;
      } else if (e.type === 'agent-item' && e.item?.type === 'agentMessage' && e.phase === 'completed') {
        const r = chatById.get(e.item.id);
        if (r) {
          r.text = e.item.text;
        } else {
          const next: Extract<TimelineRow, {kind: 'chat'}> = {
            kind: 'chat',
            id: e.item.id,
            role: 'agent',
            text: e.item.text,
          };
          chatById.set(e.item.id, next);
          rows.push(next);
        }
      } else if (
        e.type === 'agent-item' &&
        (e.item?.type === 'toolCall' ||
          e.item?.type === 'commandExecution' ||
          e.item?.type === 'fileChange')
      ) {
        const itemId = e.item.id || String(e.id);
        const existing = toolById.get(itemId);
        if (existing) {
          existing.item = {...existing.item, ...e.item};
        } else {
          const next: Extract<TimelineRow, {kind: 'tool'}> = {kind: 'tool', id: itemId, item: e.item};
          toolById.set(itemId, next);
          rows.push(next);
        }
      } else if (e.type === 'agent-status' && e.message) {
        rows.push({kind: 'chat', id: `n-${e.id}`, role: 'notice', text: e.message});
      } else if (e.type === 'agent-error' || e.type === 'unsupported-request') {
        rows.push({kind: 'chat', id: `e-${e.id}`, role: 'error', text: e.message});
      } else if (e.type === 'turn-completed' && e.status && e.status !== 'completed') {
        rows.push({
          kind: 'chat',
          id: `s-${e.id}`,
          role: 'status',
          text: e.status === 'interrupted' ? '任务已取消' : '任务结束：' + e.status,
        });
      }
    }

    const result: GroupedTimelineRow[] = [];
    for (const r of rows) {
      if (r.kind === 'tool') {
        const prev = result[result.length - 1];
        if (prev && prev.kind === 'tool-group') {
          prev.steps.push({id: r.id, item: r.item});
        } else {
          result.push({kind: 'tool-group', id: `tg-${r.id}`, steps: [{id: r.id, item: r.item}]});
        }
      } else {
        result.push(r);
      }
    }
    return result;
  }, [events]);

  return (
    <>
      {grouped.map((r) => {
        if (r.kind === 'tool-group') {
          return <ToolTraceGroup key={r.id} steps={r.steps} onOpenFile={onOpenFile} />;
        }
        return <ChatMessageRow key={r.id} role={r.role} text={r.text} />;
      })}
    </>
  );
});

function ExecutionEvent({event: e}: {event: Event}) {
  const item = e.item;
  const title =
    e.type === 'turn-started'
      ? '任务开始'
      : e.type === 'turn-completed'
        ? '任务结束'
        : e.type === 'command-output'
          ? '命令输出'
          : e.type === 'approval'
            ? '等待用户审批'
            : e.type === 'approval-resolved'
              ? '审批已处理'
              : e.type === 'agent-diff'
                ? 'Agent 文件差异'
                : e.type === 'agent-status'
                  ? '状态说明'
                  : e.type === 'agent-error'
                    ? '执行错误'
                    : item?.type === 'toolCall'
                      ? `工具调用 · ${toolMeta(item.toolName).label}`
                      : item?.type === 'commandExecution'
                        ? '命令执行'
                        : item?.type === 'fileChange'
                          ? '文件变更'
                          : item?.type === 'agentMessage'
                            ? 'Agent 消息'
                            : item?.type || e.type;
  return (
    <details className="execution-event">
      <summary>
        <time>{new Date(e.at).toLocaleTimeString()}</time>
        <b>{title}</b>
        <span>{item?.summary || item?.status || e.phase || e.status || ''}</span>
      </summary>
      {item?.commandActions
        ?.filter((a: any) => a.type === 'read')
        .map((a: any, i: number) => (
          <div className="read-action" key={i}>
            读取文件：{a.path}
          </div>
        ))}
      {item?.command && <pre>{item.command}</pre>}
      {item?.cwd && <small>工作目录：{item.cwd}</small>}
      {item?.outputPreview && <pre>{item.outputPreview}</pre>}
      {item?.diff && <UnifiedDiffView diff={item.diff} />}
      {item?.aggregatedOutput && <pre>{item.aggregatedOutput}</pre>}
      {item?.exitCode !== undefined && item?.exitCode !== null && (
        <small>退出码：{item.exitCode}</small>
      )}
      {item?.changes?.map((c: any, i: number) => (
        <div key={i}>
          <b>{c.path}</b>
          <pre>{c.diff}</pre>
        </div>
      ))}
      {e.diff && <pre>{e.diff}</pre>}
      {e.text && <pre>{e.text}</pre>}
      {e.message && <pre>{e.message}</pre>}
    </details>
  );
}
