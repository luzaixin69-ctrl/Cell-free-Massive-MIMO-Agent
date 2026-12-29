import {useEffect, useRef} from 'react';
import * as monaco from 'monaco-editor/esm/vs/editor/editor.api';
import EditorWorker from 'monaco-editor/esm/vs/editor/editor.worker?worker';
import 'monaco-editor/esm/vs/basic-languages/javascript/javascript.contribution';
import 'monaco-editor/esm/vs/basic-languages/typescript/typescript.contribution';
import 'monaco-editor/esm/vs/basic-languages/python/python.contribution';
import 'monaco-editor/esm/vs/basic-languages/markdown/markdown.contribution';
import 'monaco-editor/esm/vs/basic-languages/powershell/powershell.contribution';
import 'monaco-editor/esm/vs/basic-languages/cpp/cpp.contribution';
import 'monaco-editor/esm/vs/basic-languages/shell/shell.contribution';
import type {ThemeId} from './theme';

(globalThis as any).MonacoEnvironment = {getWorker: () => new EditorWorker()};

const registered = new Set(monaco.languages.getLanguages().map((l) => l.id));
if (!registered.has('latex')) {
  monaco.languages.register({id: 'latex', extensions: ['.tex', '.sty', '.cls']});
  monaco.languages.setMonarchTokensProvider('latex', {
    tokenizer: {
      root: [
        [/(?<!\\)%.*$/, 'comment'],
        [/\\(?:begin|end)\{[^}]*\}/, 'keyword'],
        [/\\(?:cite\w*|ref|eqref|pageref|autoref|cref|Cref|label)\*?(?:\[[^\]]*\])*\{[^}]*\}/, 'type.identifier'],
        [/\\[a-zA-Z@]+\*?/, 'keyword'],
        [/\$\$|\$|\\\(|\\\)|\\\[|\\\]/, 'number'],
        [/[{}[\]]/, 'delimiter.bracket'],
      ],
    },
  });
}
if (!registered.has('bibtex')) {
  monaco.languages.register({id: 'bibtex', extensions: ['.bib']});
  monaco.languages.setMonarchTokensProvider('bibtex', {
    tokenizer: {
      root: [
        [/@[a-zA-Z]+/, 'keyword'],
        [/[a-zA-Z_][a-zA-Z0-9_-]*(?=\s*=)/, 'type.identifier'],
        [/"[^"]*"/, 'string'],
        [/[{}()=,]/, 'delimiter'],
        [/\b\d{4}\b/, 'number'],
      ],
    },
  });
}

monaco.editor.defineTheme('orca-light', {
  base: 'vs',
  inherit: true,
  rules: [
    {token: 'comment', foreground: '64748b', fontStyle: 'italic'},
    {token: 'keyword', foreground: '0f6b60', fontStyle: 'bold'},
    {token: 'type.identifier', foreground: '1d5b99'},
    {token: 'number', foreground: '9a5018'},
    {token: 'string', foreground: '2e6f40'},
  ],
  colors: {
    'editor.background': '#ffffff',
    'editor.foreground': '#1e293b',
    'editor.lineHighlightBackground': '#f1f5f9',
    'editorLineNumber.foreground': '#64748b',
    'editorLineNumber.activeForeground': '#0f6b60',
    'editor.selectionBackground': '#cce7e3',
    'editorCursor.foreground': '#0f6b60',
    'editorIndentGuide.background1': '#e2e8f0',
  },
});

monaco.editor.defineTheme('orca-paper', {
  base: 'vs',
  inherit: true,
  rules: [
    {token: 'comment', foreground: '7c6f60', fontStyle: 'italic'},
    {token: 'keyword', foreground: '1d6357', fontStyle: 'bold'},
    {token: 'type.identifier', foreground: '245588'},
    {token: 'number', foreground: '9c4f19'},
    {token: 'string', foreground: '3c6e3b'},
  ],
  colors: {
    'editor.background': '#fbf8f1',
    'editor.foreground': '#2b241d',
    'editor.lineHighlightBackground': '#f2ece0',
    'editorLineNumber.foreground': '#857766',
    'editorLineNumber.activeForeground': '#1d6357',
    'editor.selectionBackground': '#d9e6dc',
    'editorCursor.foreground': '#1d6357',
    'editorIndentGuide.background1': '#e6decb',
  },
});

monaco.editor.defineTheme('orca-slate', {
  base: 'vs',
  inherit: true,
  rules: [
    {token: 'comment', foreground: '5a687a', fontStyle: 'italic'},
    {token: 'keyword', foreground: '0f645c', fontStyle: 'bold'},
    {token: 'type.identifier', foreground: '1e528f'},
    {token: 'number', foreground: '8f4a16'},
    {token: 'string', foreground: '27673b'},
  ],
  colors: {
    'editor.background': '#f4f6fa',
    'editor.foreground': '#1f2937',
    'editor.lineHighlightBackground': '#e8edf4',
    'editorLineNumber.foreground': '#64748b',
    'editorLineNumber.activeForeground': '#0f645c',
    'editor.selectionBackground': '#c7dfe3',
    'editorCursor.foreground': '#0f645c',
    'editorIndentGuide.background1': '#d8e0ea',
  },
});

monaco.editor.defineTheme('orca-dark', {
  base: 'vs-dark',
  inherit: true,
  rules: [
    {token: 'comment', foreground: '8b9bb0', fontStyle: 'italic'},
    {token: 'keyword', foreground: '56d4c4', fontStyle: 'bold'},
    {token: 'type.identifier', foreground: '79b8ff'},
    {token: 'number', foreground: 'f6b26b'},
    {token: 'string', foreground: '85e89d'},
  ],
  colors: {
    'editor.background': '#131720',
    'editor.foreground': '#e6ecf5',
    'editor.lineHighlightBackground': '#1c2432',
    'editorLineNumber.foreground': '#6b7b94',
    'editorLineNumber.activeForeground': '#56d4c4',
    'editor.selectionBackground': '#264f63',
    'editorCursor.foreground': '#56d4c4',
    'editorIndentGuide.background1': '#253042',
  },
});

export function monacoThemeFor(theme: ThemeId): string {
  return `orca-${theme}`;
}

function language(path: string) {
  const ext = path.split('.').pop()?.toLowerCase();
  return (
    ({
      ts: 'typescript',
      tsx: 'typescript',
      js: 'javascript',
      jsx: 'javascript',
      py: 'python',
      md: 'markdown',
      ps1: 'powershell',
      sh: 'shell',
      cpp: 'cpp',
      c: 'cpp',
      h: 'cpp',
      json: 'json',
      tex: 'latex',
      sty: 'latex',
      cls: 'latex',
      bib: 'bibtex',
      m: 'plaintext',
    } as Record<string, string>)[ext || ''] || 'plaintext'
  );
}

export function CodeEditor({
  path,
  value,
  onChange,
  revealLine,
  theme = 'light',
}: {
  path: string;
  value: string;
  onChange: (s: string) => void;
  revealLine?: {line: number; seq: number};
  theme?: ThemeId;
}) {
  const node = useRef<HTMLDivElement>(null);
  const editor = useRef<monaco.editor.IStandaloneCodeEditor | undefined>(undefined);
  const decorations = useRef<monaco.editor.IEditorDecorationsCollection | undefined>(undefined);
  const callback = useRef(onChange);
  callback.current = onChange;

  useEffect(() => {
    const e = monaco.editor.create(node.current!, {
      value,
      language: language(path),
      theme: monacoThemeFor(theme),
      automaticLayout: true,
      fontSize: 15,
      fontFamily: 'Cascadia Code, Consolas, "Microsoft YaHei", monospace',
      lineHeight: 25,
      minimap: {enabled: false},
      scrollBeyondLastLine: false,
      padding: {top: 14, bottom: 14},
      renderWhitespace: 'selection',
      tabSize: 2,
      wordWrap: path.endsWith('.tex') || path.endsWith('.md') ? 'on' : 'off',
      ariaLabel: '本地文件代码编辑器',
    });
    editor.current = e;
    decorations.current = e.createDecorationsCollection([]);
    const d = e.onDidChangeModelContent(() => callback.current(e.getValue()));
    return () => {
      d.dispose();
      e.getModel()?.dispose();
      e.dispose();
    };
  }, [path]);

  useEffect(() => {
    monaco.editor.setTheme(monacoThemeFor(theme));
  }, [theme]);

  useEffect(() => {
    if (editor.current && editor.current.getValue() !== value) {
      const pos = editor.current.getPosition();
      editor.current.setValue(value);
      if (pos) editor.current.setPosition(pos);
    }
  }, [value]);

  useEffect(() => {
    if (!revealLine || !editor.current) return;
    const model = editor.current.getModel();
    if (!model) return;
    const target = Math.max(1, Math.min(revealLine.line, model.getLineCount()));
    editor.current.revealLineInCenter(target);
    editor.current.setPosition({lineNumber: target, column: 1});
    editor.current.focus();
    decorations.current?.set([
      {
        range: new monaco.Range(target, 1, target, 1),
        options: {
          isWholeLine: true,
          className: 'monaco-jump-highlight',
          marginClassName: 'monaco-jump-glyph',
        },
      },
    ]);
  }, [revealLine?.seq, revealLine?.line, path]);

  return <div ref={node} className="monaco-host" />;
}

export function FileDiff({
  before,
  after,
  path,
  theme = 'light',
}: {
  before: string;
  after: string;
  path: string;
  theme?: ThemeId;
}) {
  const node = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const e = monaco.editor.createDiffEditor(node.current!, {
      theme: monacoThemeFor(theme),
      automaticLayout: true,
      readOnly: true,
      fontSize: 15,
      minimap: {enabled: false},
      scrollBeyondLastLine: false,
      renderSideBySide: true,
      originalEditable: false,
    });
    const original = monaco.editor.createModel(before, language(path));
    const modified = monaco.editor.createModel(after, language(path));
    e.setModel({original, modified});
    return () => {
      e.dispose();
      original.dispose();
      modified.dispose();
    };
  }, [before, after, path]);

  useEffect(() => {
    monaco.editor.setTheme(monacoThemeFor(theme));
  }, [theme]);

  return <div ref={node} className="monaco-host" />;
}
