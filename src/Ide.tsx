import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowUp,
  BookMarked,
  BookmarkCheck,
  BookmarkPlus,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  Copy,
  File,
  FileCheck2,
  FileCode2,
  FileDown,
  FileText,
  Folder,
  FolderOpen,
  FolderSearch,
  Globe,
  Image as ImageIcon,
  Layers,
  Loader2,
  Lock,
  Maximize2,
  MessageSquare,
  MessageSquareQuote,
  Minimize2,
  PanelLeft,
  PanelRight,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Settings,
  ShieldAlert,
  Sigma,
  Sparkles,
  Square,
  TerminalSquare,
  Trash2,
  Wrench,
  X,
  XCircle,
} from 'lucide-react';
import DirectoryPicker from './DirectoryPicker';
import {CodeEditor, FileDiff} from './editor';
import {shouldSubmitOnEnter} from './composer-keys';
import {
  classifyFileKind,
  filterFileTree,
  partitionDirectoryEntries,
  splitFileNameForDisplay,
  type FileTreeEntry,
} from './file-tree';
import {
  buildConversationTurns,
  formatTurnClock,
  formatTurnHeaderSummary,
  type AssistantTurn,
  type ToolStepEntry,
} from './conversation-turns';
import MarkdownMessage, {copyTextToClipboard} from './MarkdownMessage';
import AcronymsPanel, {type AcronymScanReport} from './AcronymsPanel';
import KnowledgePanel, {type KnowledgeOverview} from './KnowledgePanel';
import SkillsPanel, {type ResearchSkill} from './SkillsPanel';
import SymbolsPanel, {type ProjectSymbolsReport} from './SymbolsPanel';
import RebuttalPanel, {type RebuttalRound} from './RebuttalPanel';
import LiteraturePanel from './LiteraturePanel';
import ExportDialog from './ExportDialog';
import SkillLoadStrip, {type SkillLoadReport} from './SkillLoadStrip';
import SettingsModal, {type SettingsTab} from './SettingsModal';
import {useModelConnection} from './useModelConnection';
import {applyUiPreferences, loadUiPreferences, type UiPreferences} from './theme';
import './ide.css';

const WORKBENCH_NAME = 'Cell-free科研助手';

type DrawerTab =
  | 'editor'
  | 'acronyms'
  | 'symbols'
  | 'rebuttal'
  | 'knowledge'
  | 'skills'
  | 'literature';
type JumpReturnTab = 'acronyms' | 'symbols' | 'rebuttal';

type Project = {id: string; name: string; root: string};
type Entry = FileTreeEntry;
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
const isActive = (s: Session) => ['running', 'canceling'].includes(s.status);

function DeleteSessionDialog({target, onCancel, onDeleted}: {
  target: Session;
  onCancel: () => void;
  onDeleted: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');
  const active = isActive(target);
  React.useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  const confirm = async () => {
    if (active || deleting) return;
    setDeleting(true);
    try {
      const path = `/sessions/${encodeURIComponent(target.id)}?projectId=${encodeURIComponent(target.projectId)}`;
      await ide(path, undefined, 'DELETE');
      onDeleted();
    } catch (e) {
      setError('删除失败：' + (e as Error).message);
      setDeleting(false);
    }
  };

  return (
    <dialog
      ref={dialog}
      className="ide-modal delete-session-dialog"
      aria-labelledby="delete-session-heading"
      aria-describedby="delete-session-description"
      onCancel={(e) => {
        e.preventDefault();
        if (!deleting) onCancel();
      }}
    >
      <div className="modal-title"><h2 id="delete-session-heading">删除对话？</h2></div>
      <div id="delete-session-description">
        <p className="delete-session-title">「{target.title}」</p>
        仅删除本机工作台中的这条对话及全部消息和草稿。<strong>删除后无法撤销。</strong>
        <p>项目文件、其他对话、已保存的知识卡和设置都会保留。</p>
      </div>
      {(active || error) && <p role="alert" className="text-error">
        {active ? '请先在该对话中停止任务，等待结束后再删除。' : error}
      </p>}
      <div className="modal-actions">
        <button type="button" disabled={deleting} onClick={onCancel}>取消</button>
        <button type="button" className="danger-solid" disabled={active || deleting} onClick={confirm}>
          {deleting ? '正在删除…' : '确认删除'}
        </button>
      </div>
    </dialog>
  );
}

export default function Ide() {
  const [prefs, setPrefs] = useState<UiPreferences>(() => loadUiPreferences());
  const [sidebarOpen, setSidebarOpen] = useState(() => window.innerWidth >= 820);
  const [sidebarTab, setSidebarTab] = useState<'sessions' | 'files'>('sessions');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<DrawerTab>('editor');
  const [skillLoadReport, setSkillLoadReport] = useState<SkillLoadReport | null>(null);
  const [skillStripHidden, setSkillStripHidden] = useState(false);
  const [exportTarget, setExportTarget] = useState<{
    title: string;
    markdown: string;
    subtitle?: string;
  } | null>(null);
  const [drawerExpanded, setDrawerExpanded] = useState(false);
  const [returnTab, setReturnTab] = useState<JumpReturnTab | null>(null);
  const [terminalOpen, setTerminalOpen] = useState(false);

  const [projects, setProjects] = useState<Project[]>([]);
  const [projectId, setProjectId] = useState('');
  const [trees, setTrees] = useState<Record<string, Entry[]>>({});
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [expandedArtifacts, setExpandedArtifacts] = useState<Set<string>>(new Set());
  const [fileSearch, setFileSearch] = useState('');
  const [refreshingTree, setRefreshingTree] = useState(false);
  const [tabs, setTabs] = useState<FileTab[]>([]);
  const [activePath, setActivePath] = useState('');
  const [revealLine, setRevealLine] = useState<{line: number; seq: number} | undefined>();
  const [sessions, setSessions] = useState<Session[]>([]);
  const [selectedId, setSessionId] = useState('');
  const [deleteTargetId, setDeleteTargetId] = useState('');
  const deleteTarget = sessions.find((s) => s.id === deleteTargetId);
  const session = sessions.find((s) => s.id === selectedId) ?? sessions[0];
  const sessionId = session?.id ?? '';
  const sessionScope = useRef({load: 0, deleted: new Set<string>()});
  const selectedButton = useRef<HTMLButtonElement>(null);
  const newButton = useRef<HTMLButtonElement>(null);
  const [permission, setPermission] = useState('workspace-write');
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const task = drafts[sessionId] ?? '';
  const setTask = (text: string) => setDrafts((prev) => ({...prev, [sessionId]: text}));
  const [jobs, setJobs] = useState<Job[]>([]);
  const [command, setCommand] = useState('');
  const [terminalTab, setTerminalTab] = useState<'terminal' | 'events'>('terminal');
  const [terminalId, setTerminalId] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const [rootModal, setRootModal] = useState(false);
  const [rootInput, setRootInput] = useState('');
  const [pickingNative, setPickingNative] = useState(false);
  const [projectToDelete, setProjectToDelete] = useState<Project | null>(null);
  const [removingProject, setRemovingProject] = useState(false);
  const [preview, setPreview] = useState<any>();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const modelConnection = useModelConnection(settingsOpen);
  const {model, refresh: refreshModel} = modelConnection;
  const modelLabel = model.loggedIn ? model.mode
    : modelConnection.waiting ? 'Codex 授权中' : '连接模型';
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('appearance');
  const [profile, setProfile] = useState<any>();
  const [acronymReport, setAcronymReport] = useState<AcronymScanReport>();
  const symbolProjectRef = useRef(projectId);
  symbolProjectRef.current = projectId;
  const [symbolsReport, setSymbolsReport] = useState<ProjectSymbolsReport>();
  const [rebuttalRounds, setRebuttalRounds] = useState<RebuttalRound[]>([]);
  const [knowledgeOverview, setKnowledgeOverview] = useState<KnowledgeOverview | null>(null);
  const [skills, setSkills] = useState<ResearchSkill[]>([]);

  // One-click save AI reply as Knowledge Card modal state
  const [saveNoteDraft, setSaveNoteDraft] = useState<{
    sessionId?: string;
    turnId: string;
    title: string;
    content: string;
    topicId: string;
    newTopicName: string;
    tags: string;
    sourceLabel: string;
  } | null>(null);
  const [savingNote, setSavingNote] = useState(false);
  const [savedTurnIds, setSavedTurnIds] = useState<Set<string>>(new Set());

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
  const prefetchedSearchProjectRef = useRef<string>('');
  const composingRef = useRef(false);
  const lastCompositionEndRef = useRef(0);
  const sendingRef = useRef(false);
  tabsRef.current = tabs;
  expandedRef.current = expanded;

  const project = projects.find((p) => p.id === projectId);
  const file = tabs.find((t) => t.path === activePath);
  const running = session && isActive(session);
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
    void api('/project')
      .then((p) => setProfile(p.profile))
      .catch(() => {});
    void ide('/knowledge/overview')
      .then(setKnowledgeOverview)
      .catch(() => {});
    void ide('/skills')
      .then((d) => setSkills(Array.isArray(d?.skills) ? d.skills : []))
      .catch(() => {});
  }, []);

  const forgetSession = useCallback((id: string) => {
    // DELETE and SSE may arrive in either order, before an older list/create response.
    const {deleted} = sessionScope.current;
    if (deleted.has(id)) return;
    deleted.add(id);
    setSessions((list) => list.filter((s) => s.id !== id));
    setSessionId((selected) => selected === id ? '' : selected);
    setSaveNoteDraft((draft) => draft?.sessionId === id ? null : draft);
    setDrafts((prev) => {
      if (!(id in prev)) return prev;
      const next = {...prev};
      delete next[id];
      return next;
    });
  }, []);

  useEffect(() => {
    if (deleteTargetId && !deleteTarget) {
      setDeleteTargetId('');
      (selectedButton.current ?? newButton.current)?.focus();
    }
  }, [deleteTargetId, deleteTarget]);

  useEffect(() => {
    const scope = {load: 0, deleted: new Set<string>()};
    sessionScope.current = scope;
    setTabs([]);
    setActivePath('');
    setPreview(undefined);
    setExpanded(new Set());
    setExpandedArtifacts(new Set());
    setFileSearch('');
    prefetchedSearchProjectRef.current = '';
    setTrees({});
    setSessions([]);
    setSessionId('');
    setDeleteTargetId('');
    setDrafts({});
    setSaveNoteDraft(null);
    setJobs([]);
    setTerminalId('');
    setAcronymReport(undefined);
    setSymbolsReport(undefined);
    setRebuttalRounds([]);
    setReturnTab(null);
    if (!projectId) {
      setDrawerOpen(false);
      return;
    }
    let disposed = false;
    const snapshotIds = new Map<string, number>();
    const loadSessions = async () => {
      const request = ++scope.load;
      const list = (await ide('/sessions?projectId=' + projectId)) as Session[];
      if (disposed || request !== scope.load) return;
      const visible = list.filter((s) => !scope.deleted.has(s.id));
      for (const s of visible) snapshotIds.set(s.id, s.events.at(-1)?.id ?? 0);
      setSessions((current) => {
        const existing = new Map(current.map((s) => [s.id, s]));
        return visible.map((s) => {
          const live = existing.get(s.id);
          return live && (live.events.at(-1)?.id ?? 0) > (s.events.at(-1)?.id ?? 0) ? live : s;
        });
      });
      setSessionId((id) => visible.some((s) => s.id === id) ? id : visible[0]?.id ?? '');
    };
    void work(async () => {
      const [treeData, terminal] = await Promise.all([
        ide('/tree?projectId=' + projectId),
        ide('/terminal?projectId=' + projectId),
        loadSessions(),
      ]);
      if (disposed) return;
      setTrees({'': treeData});
      setJobs(terminal);
      setTerminalId(terminal.at(-1)?.id || '');
    }, true);
    void ide('/symbols?projectId=' + encodeURIComponent(projectId))
      .then((d) => { if (!disposed) setSymbolsReport(d); })
      .catch(() => {});
    void ide('/rebuttal/rounds?projectId=' + encodeURIComponent(projectId))
      .then((d) => setRebuttalRounds(Array.isArray(d?.rounds) ? d.rounds : []))
      .catch(() => {});
    const source = new EventSource('/api/ide/events?projectId=' + projectId);
    source.addEventListener('account-changed', () => void refreshModel(true));
    let hadDisconnect = false;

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
          const lastId = s.events.at(-1)?.id ?? 0;
          const mine = batch.filter((d) => d.sessionId === s.id && d.id > lastId);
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
        flushPendingDeltas();
        await loadSessions();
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
      if (disposed) return;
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
      if (event.type === 'skill-context') {
        setSkillStripHidden(false);
        setSkillLoadReport({
          mode: event.mode === 'manual' ? 'manual' : 'auto',
          l1Tokens: Number(event.l1Tokens) || 0,
          totalTokens: Number(event.totalTokens) || 0,
          loaded: Array.isArray(event.loaded) ? event.loaded : [],
          skipped: Array.isArray(event.skipped) ? event.skipped : [],
          query: String(event.query || ''),
          at: String(event.at || ''),
        });
      }
      if (event.sessionId) {
        if (event.type === 'session-deleted') {
          for (const [key, delta] of pendingDeltas) {
            if (delta.sessionId === event.sessionId) pendingDeltas.delete(key);
          }
          snapshotIds.delete(event.sessionId);
          forgetSession(event.sessionId);
          return;
        }
        // Completed messages replace deltas in storage. Never replay those older
        // chunks over the snapshot, or an idle session appears to be running again.
        if (scope.deleted.has(event.sessionId) || event.id <= (snapshotIds.get(event.sessionId) ?? 0)) return;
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
            if (event.id <= (s.events.at(-1)?.id ?? 0)) return s;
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
  }, [projectId, forgetSession]);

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

  const toggleComposerDrawer = (tab: Exclude<DrawerTab, 'editor'>) => {
    if (drawerOpen && drawerTab === tab) {
      setDrawerOpen(false);
      return;
    }
    setDrawerTab(tab);
    setDrawerOpen(true);
    setReturnTab(null);
  };

  const mountedTopicCount = knowledgeOverview?.mountedTopicIds.length ?? 0;
  const enabledSkillCount = skills.filter((s) => s.enabled).length;
  const symbolAlertCount =
    (symbolsReport?.summary.conflictCount ?? 0) + (symbolsReport?.summary.unitIssueCount ?? 0);
  const activeRebuttalStats = rebuttalRounds[0]?.stats;

  const openSaveNoteModal = useCallback(
    (turnId: string, fullReplyText: string) => {
      const firstMeaningfulLine =
        fullReplyText
          .split(/\r?\n/)
          .map((l) => l.replace(/^#+\s*/, '').replace(/[*`>_]/g, '').trim())
          .find((l) => l.length >= 4) || '科研对话知识沉淀';
      const defaultTitle =
        firstMeaningfulLine.length > 56
          ? firstMeaningfulLine.slice(0, 54).trim() + '…'
          : firstMeaningfulLine;
      const defaultTopicId =
        knowledgeOverview?.mountedTopicIds[0] ||
        knowledgeOverview?.topics[0]?.id ||
        'cell-free-book';
      const sessTitle = session?.title && session.title !== '新会话' ? session.title : '科研对话';
      setSaveNoteDraft({
        sessionId: session?.id,
        turnId,
        title: defaultTitle,
        content: fullReplyText,
        topicId: defaultTopicId,
        newTopicName: '',
        tags: '',
        sourceLabel: `对话沉淀 · ${sessTitle}`,
      });
    },
    [knowledgeOverview, session?.id, session?.title],
  );

  const confirmSaveNote = async () => {
    if (!saveNoteDraft || savingNote) return;
    setSavingNote(true);
    setNotice('');
    try {
      const res = await ide('/knowledge/notes', {
        title: saveNoteDraft.title.trim(),
        content: saveNoteDraft.content.trim(),
        topicId: saveNoteDraft.newTopicName.trim() ? undefined : saveNoteDraft.topicId,
        newTopicName: saveNoteDraft.newTopicName.trim() || undefined,
        tags: saveNoteDraft.tags,
        sessionId: saveNoteDraft.sessionId,
        sourceLabel: saveNoteDraft.sourceLabel,
      });
      if (res?.overview) setKnowledgeOverview(res.overview);
      const tid = saveNoteDraft.turnId;
      setSavedTurnIds((prev) => new Set(prev).add(tid));
      window.setTimeout(() => {
        setSavedTurnIds((prev) => {
          const next = new Set(prev);
          next.delete(tid);
          return next;
        });
      }, 2600);
      setSaveNoteDraft(null);
      setNotice(`已 0 Token 存为知识卡「${res?.note?.title || saveNoteDraft.title}」并写入 FTS5 索引。`);
    } catch (e) {
      setNotice((e as Error).message);
    } finally {
      setSavingNote(false);
    }
  };

  const openFileRef = useRef<(path: string, line?: number, fromTab?: JumpReturnTab) => Promise<void>>(async () => {});
  const openFile = (path: string, line?: number, fromTab?: JumpReturnTab) =>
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

  const filteredTree = useMemo(() => filterFileTree(trees, fileSearch), [trees, fileSearch]);

  useEffect(() => {
    const q = fileSearch.trim();
    if (!projectId || sidebarTab !== 'files' || !q) return;
    if (prefetchedSearchProjectRef.current === projectId) return;
    const rootEntries = trees[''];
    if (!rootEntries) return;
    prefetchedSearchProjectRef.current = projectId;
    const skipDirs = new Set(['dist', 'build', 'tools', 'node_modules', '__pycache__']);
    const pendingDirs = rootEntries
      .filter(
        (e) =>
          e.directory &&
          !e.blocked &&
          !Object.prototype.hasOwnProperty.call(trees, e.path) &&
          !skipDirs.has(e.name.toLowerCase()),
      )
      .slice(0, 15);
    if (pendingDirs.length === 0) return;

    let cancelled = false;
    void Promise.all(
      pendingDirs.map(async (dir) => {
        try {
          const list = (await ide(
            '/tree?projectId=' + projectId + '&path=' + encodeURIComponent(dir.path),
          )) as Entry[];
          return [dir.path, list] as const;
        } catch {
          return null;
        }
      }),
    ).then((results) => {
      if (cancelled) return;
      const additions: Record<string, Entry[]> = {};
      let added = false;
      for (const item of results) {
        if (!item) continue;
        additions[item[0]] = item[1];
        added = true;
      }
      if (added) {
        setTrees((prev) => ({...prev, ...additions}));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [fileSearch, projectId, sidebarTab, trees]);

  const toggleArtifactsGroup = (dirPath: string) => {
    setExpandedArtifacts((prev) => {
      const next = new Set(prev);
      if (next.has(dirPath)) next.delete(dirPath);
      else next.add(dirPath);
      return next;
    });
  };

  const renderEntryRow = (e: Entry, depth: number, isArtifact = false): React.ReactNode => {
    const isDirExpanded = e.directory
      ? filteredTree.active
        ? filteredTree.autoExpandedDirs.has(e.path) || expanded.has(e.path)
        : expanded.has(e.path)
      : false;
    const {stem, ext} = splitFileNameForDisplay(e.name, e.directory);
    const tooltip = e.path === e.name ? `${e.name}（./${e.path}）` : `${e.name} · ${e.path}`;
    return (
      <div className="tree-node" key={e.path}>
        <button
          type="button"
          className={
            'tree-entry' +
            (e.directory ? ' is-directory' : '') +
            (isArtifact ? ' is-artifact' : '') +
            (activePath === e.path ? ' selected' : '')
          }
          style={{paddingLeft: 8 + depth * 14}}
          onClick={() => toggle(e)}
          title={tooltip}
          disabled={e.blocked}
          aria-expanded={e.directory ? isDirExpanded : undefined}
        >
          <span className="tree-chevron" aria-hidden="true">
            {e.directory ? (
              isDirExpanded ? (
                <ChevronDown size={13} />
              ) : (
                <ChevronRight size={13} />
              )
            ) : null}
          </span>
          <span
            className={
              'tree-icon ' +
              (e.directory
                ? isDirExpanded
                  ? 'icon-folder is-open'
                  : 'icon-folder'
                : 'icon-' + classifyFileKind(e.name))
            }
            aria-hidden="true"
          >
            {e.directory ? (
              isDirExpanded ? (
                <FolderOpen size={14.5} />
              ) : (
                <Folder size={14.5} />
              )
            ) : (
              <FileTypeIcon name={e.name} size={14.5} />
            )}
          </span>
          <span className="tree-name">
            <span className="tree-name-stem">{stem}</span>
            {ext && <span className="tree-name-ext">{ext}</span>}
          </span>
          {e.blocked && <small className="tree-blocked-tag">链接</small>}
        </button>
        {e.directory && isDirExpanded && (
          <div
            className="tree-children"
            style={{'--guide-depth': depth} as React.CSSProperties}
          >
            {renderTree(e.path, depth + 1)}
          </div>
        )}
      </div>
    );
  };

  const renderTree = (path = '', depth = 0): React.ReactNode => {
    const entries = filteredTree.active
      ? filteredTree.entriesByDir[path] || []
      : trees[path] || [];
    if (entries.length === 0) {
      if (depth > 0 && !filteredTree.active && Object.prototype.hasOwnProperty.call(trees, path)) {
        return (
          <div className="tree-empty-dir" style={{paddingLeft: 8 + depth * 14 + 20}}>
            空目录
          </div>
        );
      }
      return null;
    }

    const {primary, artifacts} = partitionDirectoryEntries(entries);
    const isArtifactsOpen = filteredTree.active
      ? filteredTree.autoExpandedArtifactDirs.has(path) || expandedArtifacts.has(path)
      : expandedArtifacts.has(path);

    return (
      <>
        {primary.map((e) => renderEntryRow(e, depth, false))}
        {artifacts.length > 0 && (
          <div className="tree-node tree-artifact-node" key={`${path || '__root__'}::artifacts`}>
            <button
              type="button"
              className={'tree-entry tree-artifact-group' + (isArtifactsOpen ? ' is-open' : '')}
              style={{paddingLeft: 8 + depth * 14}}
              onClick={() => toggleArtifactsGroup(path)}
              aria-expanded={isArtifactsOpen}
              title={
                isArtifactsOpen
                  ? '收起 LaTeX 编译产物与备份文件'
                  : '展开 LaTeX 编译产物与备份文件（仅视觉分组，不删除文件）'
              }
            >
              <span className="tree-chevron" aria-hidden="true">
                {isArtifactsOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              </span>
              <span className="tree-icon icon-artifact-group" aria-hidden="true">
                <Layers size={14} />
              </span>
              <span className="tree-name tree-artifact-label">编译产物</span>
              <span className="tree-artifact-count">({artifacts.length})</span>
            </button>
            {isArtifactsOpen && (
              <div
                className="tree-children"
                style={{'--guide-depth': depth} as React.CSSProperties}
              >
                {artifacts.map((a) => renderEntryRow(a, depth + 1, true))}
              </div>
            )}
          </div>
        )}
      </>
    );
  };

  const createSession = async () => {
    const scope = sessionScope.current;
    const s = (await ide('/sessions', {projectId, permission})) as Session;
    if (scope !== sessionScope.current || scope.deleted.has(s.id)) return;
    scope.load++;
    setSessions((list) => list.some((x) => x.id === s.id) ? list : [...list, s]);
    if (!sessionId) setTask('');
    setSessionId(s.id);
    return s;
  };
  const newSession = () => work(async () => { await createSession(); });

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
          const s = await createSession();
          if (!s) return;
          id = s.id;
        }
        const content = task;
        if (sessionId) setTask('');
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

  const sidebarReserved = sidebarOpen ? 248 : 0;
  const maxAvailableDrawer = Math.max(460, window.innerWidth - sidebarReserved - 380);
  const effectiveDrawerWidth = drawerExpanded
    ? Math.min(820, maxAvailableDrawer)
    : Math.min(drawerWidth, maxAvailableDrawer);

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
        const maxW = Math.max(360, window.innerWidth - (sidebarOpen ? 248 : 0) - 340);
        setDrawerWidth(Math.max(340, Math.min(maxW, original + delta)));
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
        <div className="header-left">
          <button
            className="icon-button"
            aria-label="切换侧栏"
            title={sidebarOpen ? '收起侧栏' : '展开侧栏'}
            onClick={() => setSidebarOpen(!sidebarOpen)}
          >
            <PanelLeft size={17} />
          </button>

          <button
            type="button"
            className="header-project-crumb"
            title={project ? `${project.root}（点击切换或打开本地项目）` : '点击打开本地项目文件夹'}
            onClick={() => void openProjectNative()}
            disabled={pickingNative}
          >
            {pickingNative ? <Loader2 size={14} className="spin" /> : <FolderOpen size={14} />}
            <span className="crumb-project">{project ? project.name : '打开本地项目'}</span>
            {project && session?.title && session.title !== '新会话' && (
              <>
                <span className="crumb-sep">/</span>
                <span className="crumb-session">{session.title}</span>
              </>
            )}
          </button>

          {connection === '正在重连' && (
            <span className="header-conn-warn" role="status">
              <Loader2 size={12} className="spin" /> 重连中
            </span>
          )}
        </div>

        <div className="header-actions">
          <button
            className="model-trigger"
            onClick={() => openSettings('model')}
            title={model.message}
          >
            <span className={`status-dot ${model.loggedIn ? 'ok' : 'warn'}`} />
            <span>{modelLabel}</span>
          </button>

          <button
            className="icon-button"
            onClick={() => openSettings('appearance')}
            aria-label="打开工作台设置"
            title="外观与模型设置"
          >
            <Settings size={17} />
          </button>

          <button
            className={'icon-button ' + (drawerOpen && drawerTab === 'editor' ? 'active' : '')}
            aria-label="切换编辑器"
            title={drawerOpen && drawerTab === 'editor' ? '收起右侧编辑器' : '打开右侧编辑器'}
            onClick={() => {
              if (drawerOpen && drawerTab === 'editor') setDrawerOpen(false);
              else {
                setDrawerTab('editor');
                setDrawerOpen(true);
              }
            }}
          >
            <PanelRight size={17} />
          </button>
        </div>
      </header>

      <div className="ide-body">
        <aside className="explorer" data-mode={sidebarTab}>
          <div className="sidebar-brand-row">
            <div className="ide-logo" title={WORKBENCH_NAME}>
              <span className="logo-symbol">
                <MessageSquare size={14} />
              </span>
              <b>{WORKBENCH_NAME}</b>
            </div>
            <div className="sidebar-brand-actions">
              <button
                type="button"
                className="icon-mini"
                onClick={() => void openProjectNative()}
                disabled={pickingNative}
                title="打开本地项目（系统文件夹窗口）"
                aria-label="打开本地项目"
              >
                {pickingNative ? <Loader2 size={15} className="spin" /> : <FolderOpen size={15} />}
              </button>
              <button
                type="button"
                className="icon-mini"
                onClick={() => setRootModal(true)}
                disabled={pickingNative}
                title="手动输入路径或内置目录浏览"
                aria-label="手动输入或内置浏览目录"
              >
                <FolderSearch size={15} />
              </button>
            </div>
          </div>

          <div className="sidebar-primary">
            <button ref={newButton} className="new-chat" onClick={newSession} disabled={!project || busy}>
              <Plus size={15} />
              <span>新对话</span>
            </button>
          </div>

          <div className="explorer-tabs" role="tablist" aria-label="侧栏视图">
            <button
              role="tab"
              aria-selected={sidebarTab === 'sessions'}
              className={sidebarTab === 'sessions' ? 'selected' : ''}
              onClick={() => setSidebarTab('sessions')}
            >
              对话
            </button>
            <button
              role="tab"
              aria-selected={sidebarTab === 'files'}
              className={sidebarTab === 'files' ? 'selected' : ''}
              onClick={() => setSidebarTab('files')}
            >
              文件
            </button>
          </div>

          <div className="sidebar-recent">
            <div className="sidebar-section-head">
              <h3>项目</h3>
              <button
                type="button"
                className="sidebar-head-action"
                onClick={() => void openProjectNative()}
                disabled={pickingNative}
                title="打开本地项目文件夹"
              >
                <Plus size={13} />
              </button>
            </div>
            {projects.length === 0 ? (
              <button
                type="button"
                className="sidebar-open-empty"
                onClick={() => void openProjectNative()}
                disabled={pickingNative}
              >
                <FolderOpen size={14} />
                <span>打开本地项目</span>
              </button>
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
                      <FolderOpen size={14} />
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

          <div className="files-header">
            <span className="files-header-title" title={project ? project.root : '项目文件'}>
              {project ? project.name : '项目文件'}
            </span>
            <div className="files-header-actions">
              <button
                type="button"
                className="files-header-btn"
                title="收起全部目录与分组"
                aria-label="收起全部目录与分组"
                disabled={!project || (expanded.size === 0 && expandedArtifacts.size === 0)}
                onClick={() => {
                  setExpanded(new Set());
                  setExpandedArtifacts(new Set());
                }}
              >
                <ChevronsDownUp size={14} />
              </button>
              <button
                type="button"
                className="files-header-btn"
                title="刷新文件树"
                aria-label="刷新文件树"
                onClick={() => {
                  if (!projectId || refreshingTree) return;
                  setRefreshingTree(true);
                  prefetchedSearchProjectRef.current = '';
                  void refreshFileTree(projectId).finally(() => setRefreshingTree(false));
                }}
                disabled={!project || refreshingTree}
              >
                <RefreshCw size={13.5} className={refreshingTree ? 'spin' : ''} />
              </button>
            </div>
          </div>
          <div className="file-search-wrap">
            <div className="file-search-box">
              <Search size={13} className="file-search-icon" aria-hidden="true" />
              <input
                type="text"
                className="file-search-input"
                value={fileSearch}
                onChange={(e) => setFileSearch(e.target.value)}
                placeholder="搜索文件…"
                aria-label="搜索项目文件"
                disabled={!project}
              />
              {fileSearch && (
                <button
                  type="button"
                  className="file-search-clear"
                  onClick={() => setFileSearch('')}
                  title="清空搜索"
                  aria-label="清空搜索"
                >
                  <X size={12} />
                </button>
              )}
            </div>
          </div>
          <div className="file-tree">
            {project ? (
              filteredTree.active && (filteredTree.entriesByDir[''] || []).length === 0 ? (
                <div className="tree-search-empty">
                  <span>未找到匹配「{fileSearch.trim()}」的文件</span>
                  <button
                    type="button"
                    className="tree-search-reset"
                    onClick={() => setFileSearch('')}
                  >
                    清空搜索
                  </button>
                </div>
              ) : (
                renderTree()
              )
            ) : (
              <div className="explorer-empty">
                打开一个本机目录
                <br />
                浏览并编辑真实文件
              </div>
            )}
          </div>

          <div className="sessions-section">
            <div className="sidebar-section-head">
              <h3>对话</h3>
              <button
                type="button"
                className="sidebar-head-action"
                title="新建对话"
                onClick={newSession}
                disabled={!project || busy}
              >
                <Plus size={13} />
              </button>
            </div>
            <div className="session-list">
              {sessions.map((s) => (
                <div key={s.id} className={s.id === sessionId ? 'session-row selected' : 'session-row'}>
                  <button type="button" className="session-select" title={s.title}
                    ref={s.id === sessionId ? selectedButton : null}
                    aria-current={s.id === sessionId} onClick={() => setSessionId(s.id)}>
                    <span className={`session-dot ${isActive(s) ? 'running' : ''}`} />
                    <span className="session-item-meta">
                      <span className="session-item-title">{s.title}</span>
                      {(isActive(s) || ['read-only', 'readOnly'].includes(s.actualPermission || s.permission)) && (
                        <small>
                          {s.status === 'canceling' ? '停止中' : isActive(s) ? '进行中' : '只读'}
                        </small>
                      )}
                    </span>
                  </button>
                  <button type="button" className="session-delete" aria-haspopup="dialog"
                    title={isActive(s) ? '请先停止任务再删除' : '删除对话'}
                    aria-label={`删除对话「${s.title}」`} onClick={() => setDeleteTargetId(s.id)}>
                    <Trash2 size={15} />
                  </button>
                </div>
              ))}
              {!sessions.length && <p className="session-empty-hint">发送消息即可开启科研对话</p>}
            </div>
          </div>
        </aside>

        <section className="workspace">
          <div
            className="workspace-top"
            style={{
              gridTemplateColumns: drawerOpen
                ? `minmax(0,1fr) 4px ${effectiveDrawerWidth}px`
                : 'minmax(0,1fr)',
              height: terminalOpen ? `calc(100% - ${bottomHeight}px - 4px)` : '100%',
            }}
          >
            <aside className="agent-pane">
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
                        : '连接 Codex 订阅或配置 OpenAI 兼容 API 开始对话；文件、缩写检查、本地知识库检索与终端可直接使用。'}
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
                      sessionStatus={session.status}
                      onOpenFile={handleConversationOpenFile}
                      onSaveAsNote={openSaveNoteModal}
                      savedTurnIds={savedTurnIds}
                      onExport={(text) =>
                        setExportTarget({
                          title: deriveExportTitle(text),
                          markdown: text,
                          subtitle: `由 Cell-free 科研工作台导出 · 项目「${project?.name ?? '未选择'}」`,
                        })
                      }
                    />
                  </div>
                ) : (
                  <div className="agent-empty">
                    <div className="welcome-mark">
                      <AssistantAvatar size={40} />
                    </div>
                    <h1>一起推进你的通信研究</h1>
                    <p>
                      阅读本地论文与仿真代码，在下方工具栏随时调用 TeX 缩写检查、Cell-Free 专著知识库与自定义科研 Skills。
                    </p>

                    <div className="task-suggestions">
                      <button
                        onClick={() =>
                          setTask(
                            '请梳理当前项目的仿真入口、参数与结果文件，说明如何复现实验，暂不修改文件。',
                          )
                        }
                      >
                        <TerminalSquare size={14} /> 梳理仿真项目
                      </button>
                      <button
                        onClick={() =>
                          setTask(
                            '请阅读当前项目的论文和代码，核对公式符号与实现参数，先报告依据，不修改文件。',
                          )
                        }
                      >
                        <FolderOpen size={14} /> 核对论文与代码
                      </button>
                    </div>

                    {!project && (
                      <div className="welcome-open-actions">
                        <button
                          className="welcome-open"
                          onClick={() => void openProjectNative()}
                          disabled={pickingNative}
                        >
                          {pickingNative ? (
                            <Loader2 size={15} className="spin" />
                          ) : (
                            <FolderOpen size={15} />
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
                          <small>点击进入，移除仅清理列表不删硬盘文件</small>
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
                                  <FolderOpen size={15} />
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
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {approvals.length > 0 && (
                  <div className="conversation-column approval-stack">
                    {approvals.map((a) => (
                      <div className="approval-card" key={a.approvalId} data-kind={a.kind}>
                        <div className="approval-card-head">
                          <ShieldAlert size={16} />
                          <b>
                            {a.kind === 'command'
                              ? '命令执行审批'
                              : a.details.isNewFile
                                ? '新建文件审批'
                                : '文件写入审批'}
                          </b>
                          {a.kind === 'file' &&
                            (a.details.addedLines !== undefined ||
                              a.details.removedLines !== undefined) && (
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
                            <CheckCircle2 size={14} />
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
                            <XCircle size={14} /> 拒绝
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
                  </div>
                )}
                <div ref={chatEnd} />
              </div>

              <div className="task-compose">
                {skillLoadReport && !skillStripHidden && (
                  <SkillLoadStrip
                    report={skillLoadReport}
                    onDismiss={() => setSkillStripHidden(true)}
                    onOpenSkills={() => {
                      setDrawerOpen(true);
                      setDrawerTab('skills');
                    }}
                  />
                )}
                <div className="composer-box">
                  <textarea
                    aria-label="Agent 任务"
                    value={task}
                    onChange={(e) => setTask(e.target.value)}
                    placeholder="输入科研问题或指令…（Enter 发送，Shift + Enter 换行）"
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
                    <div className="composer-left-controls">
                      <button
                        type="button"
                        className="composer-pill composer-model"
                        onClick={() => openSettings('model')}
                        title={model.message}
                      >
                        <span className={`status-dot ${model.loggedIn ? 'ok' : 'warn'}`} />
                        <span>{modelLabel}</span>
                        <ChevronDown size={12} />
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
                          <Lock size={12} />
                          <span>只读</span>
                        </button>
                        <button
                          type="button"
                          className={effectivePermission === 'workspace-write' ? 'active writable' : ''}
                          disabled={!!running || busy}
                          aria-pressed={effectivePermission === 'workspace-write'}
                          onClick={() => switchPermission('workspace-write')}
                        >
                          <Pencil size={12} />
                          <span>允许写入</span>
                        </button>
                      </div>

                      <button
                        type="button"
                        className="composer-icon-btn"
                        aria-label="浏览项目文件"
                        title="浏览项目文件"
                        onClick={() => {
                          setSidebarOpen(true);
                          setSidebarTab('files');
                        }}
                      >
                        <FolderOpen size={15} />
                      </button>
                      <button
                        type="button"
                        className={'composer-icon-btn ' + (terminalOpen ? 'is-active' : '')}
                        aria-label="切换命令终端"
                        title="切换命令终端"
                        onClick={() => setTerminalOpen(!terminalOpen)}
                      >
                        <TerminalSquare size={15} />
                      </button>

                      <span className="composer-divider" aria-hidden="true" />

                      <button
                        type="button"
                        className={
                          'composer-tool-btn ' +
                          (drawerOpen && drawerTab === 'acronyms' ? 'is-active' : '')
                        }
                        onClick={() => toggleComposerDrawer('acronyms')}
                        title="扫描 TeX 论文 Abstract 与正文独立域缩写并支持红绿 diff 一键修复"
                      >
                        <FileCheck2 size={13.5} />
                        <span>缩写检查</span>
                        {acronymReport && acronymReport.summary.total > 0 && (
                          <em className="composer-badge">{acronymReport.summary.total}</em>
                        )}
                      </button>

                      <button
                        type="button"
                        className={
                          'composer-tool-btn ' +
                          (drawerOpen && drawerTab === 'symbols' ? 'is-active' : '')
                        }
                        onClick={() => toggleComposerDrawer('symbols')}
                        title="0 Token 抽取项目全局数学符号表、一符多义与 dB/Hz 量纲核查，支持按需注入对话"
                      >
                        <Sigma size={13.5} />
                        <span>符号表</span>
                        {symbolsReport &&
                          (symbolsReport.injectIntoAgent ||
                            symbolAlertCount > 0 ||
                            symbolsReport.summary.totalSymbols > 0) && (
                            <em
                              className={
                                'composer-badge' + (symbolsReport.injectIntoAgent ? ' active' : '')
                              }
                            >
                              {symbolsReport.injectIntoAgent
                                ? symbolsReport.summary.confirmedSymbols ||
                                  symbolsReport.summary.totalSymbols
                                : symbolAlertCount > 0
                                  ? symbolAlertCount
                                  : symbolsReport.summary.totalSymbols}
                            </em>
                          )}
                      </button>

                      <button
                        type="button"
                        className={
                          'composer-tool-btn ' +
                          (drawerOpen && drawerTab === 'rebuttal' ? 'is-active' : '')
                        }
                        onClick={() => toggleComposerDrawer('rebuttal')}
                        title="IEEE 审稿回复（Rebuttal）智能拆条、原稿定位、AI 起草与导出 Response_to_Reviewers.tex"
                      >
                        <MessageSquareQuote size={13.5} />
                        <span>审稿回复</span>
                        {activeRebuttalStats && activeRebuttalStats.total > 0 && (
                          <em
                            className={
                              'composer-badge' +
                              (activeRebuttalStats.done === activeRebuttalStats.total
                                ? ' active'
                                : '')
                            }
                          >
                            {activeRebuttalStats.done}/{activeRebuttalStats.total}
                          </em>
                        )}
                      </button>

                      <button
                        type="button"
                        className={
                          'composer-tool-btn ' +
                          (drawerOpen && drawerTab === 'knowledge' ? 'is-active' : '')
                        }
                        onClick={() => toggleComposerDrawer('knowledge')}
                        title="Cell-Free 内置专著、多专题挂载、论文导入与 AI 知识卡编译"
                      >
                        <BookOpen size={13.5} />
                        <span>知识库</span>
                        <em className={'composer-badge' + (mountedTopicCount > 0 ? ' active' : '')}>
                          {mountedTopicCount}
                        </em>
                      </button>

                      <button
                        type="button"
                        className={
                          'composer-tool-btn ' +
                          (drawerOpen && drawerTab === 'skills' ? 'is-active' : '')
                        }
                        onClick={() => toggleComposerDrawer('skills')}
                        title="科研写作与审查 SKILL 管理、中英双语切换与自定义导入"
                      >
                        <Sparkles size={13.5} />
                        <span>Skills</span>
                        <em className={'composer-badge' + (enabledSkillCount > 0 ? ' active' : '')}>
                          {enabledSkillCount}
                        </em>
                      </button>

                      <button
                        type="button"
                        className={
                          'composer-tool-btn ' +
                          (drawerOpen && drawerTab === 'literature' ? 'is-active' : '')
                        }
                        onClick={() => toggleComposerDrawer('literature')}
                        title="arXiv / Crossref / Semantic Scholar 文献检索（默认关闭联网，0 Token）"
                      >
                        <Globe size={13.5} />
                        <span>文献检索</span>
                      </button>
                    </div>

                    <div className="composer-right-controls">
                      {running ? (
                        <button
                          type="button"
                          className="send-button stop-button"
                          aria-label="停止生成"
                          title="停止当前任务"
                          onClick={() =>
                            work(async () => {
                              await ide('/sessions/' + sessionId + '/cancel', {});
                            })
                          }
                        >
                          <Square size={13} fill="currentColor" />
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="send-button"
                          aria-label="发送任务"
                          title="Enter 发送，Shift + Enter 换行"
                          disabled={!project || !model.loggedIn || !task.trim() || busy}
                          onClick={() => void sendTask()}
                        >
                          <ArrowUp size={17} />
                        </button>
                      )}
                    </div>
                  </div>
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
                    className={drawerTab === 'acronyms' ? 'active' : ''}
                    onClick={() => setDrawerTab('acronyms')}
                  >
                    缩写检查
                    {acronymReport && <em className="tab-count">{acronymReport.summary.total}</em>}
                  </button>
                  <button
                    className={drawerTab === 'symbols' ? 'active' : ''}
                    onClick={() => setDrawerTab('symbols')}
                  >
                    符号表
                    {symbolsReport && symbolsReport.summary.totalSymbols > 0 && (
                      <em className="tab-count">{symbolsReport.summary.totalSymbols}</em>
                    )}
                  </button>
                  <button
                    className={drawerTab === 'rebuttal' ? 'active' : ''}
                    onClick={() => setDrawerTab('rebuttal')}
                  >
                    审稿回复
                    {activeRebuttalStats && activeRebuttalStats.total > 0 && (
                      <em className="tab-count">
                        {activeRebuttalStats.done}/{activeRebuttalStats.total}
                      </em>
                    )}
                  </button>
                  <button
                    className={drawerTab === 'knowledge' ? 'active' : ''}
                    onClick={() => setDrawerTab('knowledge')}
                  >
                    知识库
                    {mountedTopicCount > 0 && <em className="tab-count">{mountedTopicCount}</em>}
                  </button>
                  <button
                    className={drawerTab === 'skills' ? 'active' : ''}
                    onClick={() => setDrawerTab('skills')}
                  >
                    Skills
                    {enabledSkillCount > 0 && <em className="tab-count">{enabledSkillCount}</em>}
                  </button>
                  <button
                    className={drawerTab === 'literature' ? 'active' : ''}
                    onClick={() => setDrawerTab('literature')}
                  >
                    文献检索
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
                        {returnTab === 'symbols'
                          ? '返回符号表'
                          : returnTab === 'rebuttal'
                            ? '返回审稿回复'
                            : '返回缩写检查'}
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
                        <span
                          className={
                            'file-symbol icon-' + classifyFileKind(t.path.split('/').pop() || t.path)
                          }
                          aria-hidden="true"
                        >
                          <FileTypeIcon name={t.path.split('/').pop() || t.path} size={14} />
                        </span>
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
              ) : drawerTab === 'acronyms' ? (
                <AcronymsPanel
                  projectId={projectId}
                  projectName={project?.name}
                  report={acronymReport}
                  onReportChange={setAcronymReport}
                  onJumpToLocation={(filePath, line) => void openFile(filePath, line, 'acronyms')}
                  onNotify={(msg) => setNotice(msg)}
                />
              ) : drawerTab === 'symbols' ? (
                <SymbolsPanel
                  key={projectId}
                  projectId={projectId}
                  projectName={project?.name}
                  report={symbolsReport?.projectId === projectId ? symbolsReport : undefined}
                  onReportChange={(next) => {
                    if (symbolProjectRef.current === projectId) setSymbolsReport(next);
                  }}
                  onJumpToLocation={(filePath, line) => void openFile(filePath, line, 'symbols')}
                  onNotify={(msg) => setNotice(msg)}
                />
              ) : drawerTab === 'rebuttal' ? (
                <RebuttalPanel
                  projectId={projectId}
                  rounds={rebuttalRounds}
                  onRoundsChange={setRebuttalRounds}
                  onJumpToLocation={(filePath, line) => void openFile(filePath, line, 'rebuttal')}
                  onOpenModelSettings={() => openSettings('model')}
                  onNotify={(msg) => setNotice(msg)}
                />
              ) : drawerTab === 'knowledge' ? (
                <KnowledgePanel
                  overview={knowledgeOverview}
                  onOverviewChange={setKnowledgeOverview}
                  onOpenModelSettings={() => openSettings('model')}
                  onNotify={(msg) => setNotice(msg)}
                />
              ) : drawerTab === 'literature' ? (
                <LiteraturePanel
                  onNotify={(msg) => setNotice(msg)}
                  onInsertText={(text) => {
                    setTask(task.trim() ? task + '\n\n' + text : text);
                    setDrawerTab('editor');
                  }}
                />
              ) : (
                <SkillsPanel
                  skills={skills}
                  onSkillsChange={setSkills}
                  onOpenModelSettings={() => openSettings('model')}
                  onNotify={(msg) => setNotice(msg)}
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

      {deleteTarget && (
        <DeleteSessionDialog target={deleteTarget} onCancel={() => setDeleteTargetId('')}
          onDeleted={() => forgetSession(deleteTarget.id)} />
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

      {saveNoteDraft && (
        <div
          className="modal-backdrop"
          onClick={() => {
            if (!savingNote) setSaveNoteDraft(null);
          }}
        >
          <section
            className="ide-modal save-note-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="save-note-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-title">
              <div>
                <h2 id="save-note-title">存为知识卡（对话沉淀）</h2>
                <p>0 Token 写入本地 SQLite FTS5，立即可检索、注入新对话或参与多源汇总编译。</p>
              </div>
              <button
                type="button"
                onClick={() => setSaveNoteDraft(null)}
                disabled={savingNote}
                aria-label="关闭存为知识卡弹窗"
              >
                ×
              </button>
            </div>

            <div className="rp-import-grid" style={{marginTop: 14}}>
              <label className="full-span">
                <span>知识卡标题</span>
                <input
                  value={saveNoteDraft.title}
                  onChange={(e) => setSaveNoteDraft({...saveNoteDraft, title: e.target.value})}
                  placeholder="输入简洁的科研要点标题"
                />
              </label>

              <label>
                <span>保存到已有专题</span>
                <select
                  value={saveNoteDraft.topicId}
                  disabled={Boolean(saveNoteDraft.newTopicName.trim())}
                  onChange={(e) => setSaveNoteDraft({...saveNoteDraft, topicId: e.target.value})}
                >
                  {(knowledgeOverview?.topics || []).map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </label>

              <label>
                <span>或新建专题（可选）</span>
                <input
                  value={saveNoteDraft.newTopicName}
                  onChange={(e) =>
                    setSaveNoteDraft({...saveNoteDraft, newTopicName: e.target.value})
                  }
                  placeholder="留空则写入左侧所选专题"
                />
              </label>

              <label className="full-span">
                <span>标签（可选，逗号分隔）</span>
                <input
                  value={saveNoteDraft.tags}
                  onChange={(e) => setSaveNoteDraft({...saveNoteDraft, tags: e.target.value})}
                  placeholder="例如：STAR-RIS, 耦合相移, 推导备忘"
                />
              </label>

              <label className="full-span">
                <span>知识卡正文（支持微调编辑）</span>
                <textarea
                  rows={7}
                  value={saveNoteDraft.content}
                  onChange={(e) => setSaveNoteDraft({...saveNoteDraft, content: e.target.value})}
                />
              </label>
            </div>

            <div className="save-note-meta">
              <span className="rp-layer-pill layer-note">对话沉淀卡</span>
              <small>来源标注：{saveNoteDraft.sourceLabel} · 0 Token 秒存</small>
            </div>

            <div className="modal-actions">
              <button
                type="button"
                onClick={() => setSaveNoteDraft(null)}
                disabled={savingNote}
              >
                取消
              </button>
              <button
                type="button"
                className="primary"
                disabled={
                  savingNote || !saveNoteDraft.title.trim() || !saveNoteDraft.content.trim()
                }
                onClick={() => void confirmSaveNote()}
              >
                {savingNote ? <Loader2 size={14} className="spin" /> : <BookmarkPlus size={14} />}
                <span>确认存入知识库（0 Token）</span>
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
          connection={modelConnection}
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

      <ExportDialog
        open={Boolean(exportTarget)}
        defaultTitle={exportTarget?.title ?? 'Agent 回复'}
        markdown={exportTarget?.markdown ?? ''}
        subtitle={exportTarget?.subtitle}
        onClose={() => setExportTarget(null)}
        onNotify={(msg) => setNotice(msg)}
      />
    </div>
  );
}

function FileTypeIcon({name, size = 14.5}: {name: string; size?: number}) {
  const kind = classifyFileKind(name);
  switch (kind) {
    case 'tex':
    case 'pdf':
    case 'doc':
      return <FileText size={size} strokeWidth={1.85} />;
    case 'bib':
      return <BookMarked size={size} strokeWidth={1.85} />;
    case 'figure':
    case 'image':
      return <ImageIcon size={size} strokeWidth={1.85} />;
    case 'script':
    case 'code':
      return <FileCode2 size={size} strokeWidth={1.85} />;
    case 'artifact':
    default:
      return <File size={size} strokeWidth={1.75} />;
  }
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

function AssistantAvatar({size = 24}: {size?: number}) {
  return (
    <span className="assistant-avatar" style={{width: size, height: size}} aria-hidden="true">
      <svg viewBox="0 0 24 24" width={size} height={size} fill="none">
        <circle cx="12" cy="12" r="11" className="avatar-bg" />
        <path
          d="M7.5 14.5C8.6 11.4 10.2 9.5 12 9.5C13.8 9.5 15.4 11.4 16.5 14.5"
          className="avatar-stroke"
          strokeWidth="1.65"
          strokeLinecap="round"
        />
        <circle cx="12" cy="7.5" r="1.5" className="avatar-dot" />
        <circle cx="7.5" cy="15.2" r="1.35" className="avatar-dot-soft" />
        <circle cx="16.5" cy="15.2" r="1.35" className="avatar-dot-soft" />
      </svg>
    </span>
  );
}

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
}: {
  step: ToolStepEntry;
  onOpenFile?: (path: string, line?: number) => void;
}) {
  const {item} = step;
  const {toolName, label, Icon, status, primaryText, diffText, previewText} = resolveToolInfo(item);
  const hasDetail = Boolean(diffText || previewText);
  const [expanded, setExpanded] = useState(false);

  const canOpenFile =
    onOpenFile &&
    item.path &&
    ['read_file', 'edit_file', 'write_file'].includes(toolName) &&
    status !== 'error';

  return (
    <div className={`tool-step-row status-${status}${expanded ? ' is-open' : ''}`}>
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
            expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />
          ) : (
            <span className="tool-step-dot" />
          )}
        </span>
        <span className="tool-step-icon">
          {status === 'inProgress' ? <Loader2 size={12} className="spin" /> : <Icon size={12} />}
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

/** First markdown heading, else first non-empty line, as the default export title. */
export function deriveExportTitle(text: string): string {
  const lines = String(text || '').split(/\r?\n/);
  for (const line of lines) {
    const heading = /^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/.exec(line);
    if (heading) return heading[1].trim().slice(0, 60);
  }
  for (const line of lines) {
    const clean = line.replace(/^[>\-*+\s]+/, '').trim();
    if (clean) return clean.slice(0, 60);
  }
  return 'Agent 回复';
}

const AssistantTurnRow = React.memo(function AssistantTurnRow({
  turn,
  onOpenFile,
  onSaveAsNote,
  onExport,
  isSaved = false,
}: {
  turn: AssistantTurn;
  onOpenFile?: (path: string, line?: number) => void;
  onSaveAsNote?: (turnId: string, fullReplyText: string) => void;
  onExport?: (fullReplyText: string) => void;
  isSaved?: boolean;
}) {
  const [traceOpen, setTraceOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!turn.isRunning) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [turn.isRunning]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const summaryText = formatTurnHeaderSummary(turn, nowMs);
  const fullReplyText = useMemo(
    () =>
      turn.messages
        .map((m) => m.text)
        .filter((t) => t.trim().length > 0)
        .join('\n\n'),
    [turn.messages],
  );
  const clockText = formatTurnClock(
    turn.completedAt || turn.messages.at(-1)?.at || turn.lastEventAt,
  );

  const handleCopy = async () => {
    if (!fullReplyText) return;
    const ok = await copyTextToClipboard(fullReplyText);
    if (!ok) return;
    setCopied(true);
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => setCopied(false), 1800);
  };

  return (
    <article className="chat-turn assistant-turn">
      <div className="assistant-header">
        <AssistantAvatar size={24} />
        <span className="assistant-name">科研助手</span>
        <button
          type="button"
          className={
            'turn-trace-trigger' +
            (turn.isRunning ? ' is-running' : '') +
            (traceOpen ? ' is-open' : '')
          }
          aria-expanded={traceOpen}
          onClick={() => setTraceOpen((v) => !v)}
          title={traceOpen ? '收起执行过程' : '展开查看执行过程与工具调用'}
        >
          {turn.isRunning && <span className="turn-pulse-dot" aria-hidden="true" />}
          <span className="turn-trace-text">{summaryText}</span>
          <ChevronRight size={14} className="turn-trace-chevron" />
        </button>
      </div>

      {traceOpen && (
        <div className="turn-trace-drawer">
          {turn.toolSteps.length > 0 ? (
            <div className="turn-trace-list">
              {turn.toolSteps.map((step) => (
                <ToolStepRow key={step.id} step={step} onOpenFile={onOpenFile} />
              ))}
            </div>
          ) : (
            <div className="turn-trace-empty">
              <span>
                {turn.isRunning
                  ? '正在分析当前问题，尚未调用本地工具。'
                  : '本轮直接回答，未调用本地工具。'}
              </span>
              {turn.durationSec !== undefined && (
                <span>耗时 {turn.durationSec} 秒</span>
              )}
            </div>
          )}
        </div>
      )}

      {turn.notices.map((n) => (
        <div className="assistant-notice" key={n.id}>
          <AlertTriangle size={14} />
          <span>{n.text}</span>
        </div>
      ))}

      {turn.errors.map((err) => (
        <div className="assistant-error" key={err.id}>
          {err.text}
        </div>
      ))}

      {turn.messages.length > 0 && (
        <div className="assistant-body">
          {turn.messages.map((m) => (
            <MarkdownMessage key={m.id} text={m.text} />
          ))}
        </div>
      )}

      {!turn.isRunning && (fullReplyText || clockText) && (
        <div className="assistant-footer">
          {fullReplyText && (
            <button
              type="button"
              className={'turn-footer-btn' + (copied ? ' copied' : '')}
              onClick={() => void handleCopy()}
              aria-label="复制回复"
              title={copied ? '已复制到剪贴板' : '复制回复'}
            >
              {copied ? <Check size={13} /> : <Copy size={13} />}
              {copied && <span>已复制</span>}
            </button>
          )}
          {fullReplyText && onSaveAsNote && (
            <button
              type="button"
              className={'turn-footer-btn' + (isSaved ? ' saved' : '')}
              onClick={() => onSaveAsNote(turn.id, fullReplyText)}
              aria-label="存为知识卡"
              title={isSaved ? '已存入知识库（0 Token）' : '一键存为知识卡（0 Token 写入 SQLite FTS5）'}
            >
              {isSaved ? <BookmarkCheck size={13} /> : <BookmarkPlus size={13} />}
              <span>{isSaved ? '已存' : '存为知识卡'}</span>
            </button>
          )}
          {fullReplyText && onExport && (
            <button
              type="button"
              className="turn-footer-btn"
              onClick={() => onExport(fullReplyText)}
              aria-label="生成文件"
              title="生成 Markdown / Word / PDF 文件并下载"
            >
              <FileDown size={13} />
              <span>生成文件</span>
            </button>
          )}
          {clockText && <time className="turn-footer-time">{clockText}</time>}
        </div>
      )}
    </article>
  );
});

const Conversation = React.memo(function Conversation({
  events,
  sessionStatus,
  onOpenFile,
  onSaveAsNote,
  savedTurnIds,
  onExport,
}: {
  events: Event[];
  sessionStatus?: string;
  onOpenFile?: (path: string, line?: number) => void;
  onSaveAsNote?: (turnId: string, fullReplyText: string) => void;
  savedTurnIds?: Set<string>;
  onExport?: (fullReplyText: string) => void;
}) {
  const turns = useMemo(
    () => buildConversationTurns(events, sessionStatus),
    [events, sessionStatus],
  );

  return (
    <>
      {turns.map((turn) => {
        if (turn.kind === 'user') {
          return (
            <div className="chat-turn user-turn" key={turn.id}>
              <div className="user-bubble">
                <pre className="chat-plain">{turn.text}</pre>
              </div>
            </div>
          );
        }
        return (
          <AssistantTurnRow
            key={turn.id}
            turn={turn}
            onOpenFile={onOpenFile}
            onSaveAsNote={onSaveAsNote}
            onExport={onExport}
            isSaved={Boolean(savedTurnIds?.has(turn.id))}
          />
        );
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
