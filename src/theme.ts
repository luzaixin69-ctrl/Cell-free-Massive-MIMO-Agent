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
    desc: '纯净白纸底色，清爽高对比',
    preview: {bg: '#ffffff', sidebar: '#f6f8fa', border: '#e2e8f0', text: '#1e293b', muted: '#64748b'},
  },
  {
    id: 'paper',
    name: '暖纸护眼',
    desc: '柔和米黄纸感，适合长时间阅读论文',
    preview: {bg: '#fbf8f1', sidebar: '#f2ece0', border: '#e3dac8', text: '#2b241d', muted: '#6d6255'},
  },
  {
    id: 'slate',
    name: '柔和浅灰',
    desc: '低眩光冷灰工作台，减少屏幕刺眼感',
    preview: {bg: '#f2f4f8', sidebar: '#e7ecf2', border: '#d4dce6', text: '#1f2937', muted: '#526072'},
  },
  {
    id: 'dark',
    name: '深色夜间',
    desc: '深岩暗色界面，夜间写作护眼清晰',
    preview: {bg: '#131720', sidebar: '#0d1118', border: '#273142', text: '#e6ecf5', muted: '#94a3b8'},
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
