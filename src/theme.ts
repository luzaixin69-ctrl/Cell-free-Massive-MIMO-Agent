export type ThemeId = 'light' | 'paper' | 'slate' | 'dark';
export type AccentId = 'teal' | 'blue' | 'indigo' | 'amber';
export type FontSizePx = 14 | 15 | 16 | 18;

export type UiPreferences = {
  theme: ThemeId;
  accent: AccentId;
  fontSize: FontSizePx;
};

const STORAGE_KEY = 'cellfree-ui-prefs';

export const DEFAULT_PREFS: UiPreferences = {
  theme: 'light',
  accent: 'teal',
  fontSize: 16,
};

export const THEME_OPTIONS: {
  id: ThemeId;
  name: string;
  desc: string;
  preview: {bg: string; sidebar: string; border: string; text: string; muted: string};
}[] = [
  {
    id: 'light',
    name: '明亮浅色',
    desc: '纯净浅白画布与极浅灰侧栏，轻盈通透',
    preview: {bg: '#ffffff', sidebar: '#f7f8fa', border: '#eaedf1', text: '#181a1f', muted: '#8a92a2'},
  },
  {
    id: 'paper',
    name: '暖纸护眼',
    desc: '柔和米白纸感，适合长时间阅读论文',
    preview: {bg: '#fcfaf4', sidebar: '#f4efe4', border: '#e7dfd0', text: '#26201a', muted: '#8b7e6e'},
  },
  {
    id: 'slate',
    name: '柔和浅灰',
    desc: '低眩光冷灰工作台，克制护眼',
    preview: {bg: '#f5f6f9', sidebar: '#eceff4', border: '#dce1ea', text: '#1b222c', muted: '#7a8699'},
  },
  {
    id: 'dark',
    name: '深色夜间',
    desc: '深岩暗色无框界面，夜间写作沉浸清晰',
    preview: {bg: '#12151c', sidebar: '#0e1117', border: '#232938', text: '#e8edf5', muted: '#7b869c'},
  },
];

export const ACCENT_OPTIONS: {id: AccentId; name: string; swatch: string; darkSwatch: string}[] = [
  {id: 'teal', name: '科研青绿', swatch: '#1f6f65', darkSwatch: '#2ec4b6'},
  {id: 'blue', name: 'IEEE 经典蓝', swatch: '#1d5fa7', darkSwatch: '#58a6ff'},
  {id: 'indigo', name: '深邃靛蓝', swatch: '#4753b8', darkSwatch: '#818cf8'},
  {id: 'amber', name: '暖琥珀棕', swatch: '#a35b1a', darkSwatch: '#f0a24b'},
];

export const FONT_SIZE_OPTIONS: {value: FontSizePx; label: string}[] = [
  {value: 14, label: '14px 紧凑'},
  {value: 15, label: '15px 标准'},
  {value: 16, label: '16px 舒适'},
  {value: 18, label: '18px 大字号'},
];

export function loadUiPreferences(): UiPreferences {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw);
    const theme: ThemeId = THEME_OPTIONS.some((t) => t.id === parsed.theme) ? parsed.theme : DEFAULT_PREFS.theme;
    const accent: AccentId = ACCENT_OPTIONS.some((a) => a.id === parsed.accent) ? parsed.accent : DEFAULT_PREFS.accent;
    const fontSize: FontSizePx = [14, 15, 16, 18].includes(Number(parsed.fontSize))
      ? (Number(parsed.fontSize) as FontSizePx)
      : DEFAULT_PREFS.fontSize;
    return {theme, accent, fontSize};
  } catch {
    return DEFAULT_PREFS;
  }
}

export function applyUiPreferences(prefs: UiPreferences) {
  const root = document.documentElement;
  root.dataset.theme = prefs.theme;
  root.dataset.accent = prefs.accent;
  root.style.setProperty('--font-size-base', `${prefs.fontSize}px`);
  root.style.colorScheme = prefs.theme === 'dark' ? 'dark' : 'light';
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage quota errors
  }
}
