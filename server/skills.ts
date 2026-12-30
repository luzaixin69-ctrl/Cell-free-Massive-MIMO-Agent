import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {estimateTokenCount, type KnowledgeModelRunner} from './knowledge.ts';
import {LocalResearchDb} from './local-db.ts';
import {
  SKILL_IEEE_WRITING_ZH,
  SKILL_IEEE_WRITING_EN,
  SKILL_CELLFREE_CHECK_ZH,
  SKILL_CELLFREE_CHECK_EN,
  SKILL_IEEE_REBUTTAL_ZH,
  SKILL_IEEE_REBUTTAL_EN,
  SKILL_LATEX_TWOCOLUMN_ZH,
  SKILL_LATEX_TWOCOLUMN_EN,
  SKILL_SIMULATION_ANALYSIS_ZH,
  SKILL_SIMULATION_ANALYSIS_EN,
} from './skill-content.ts';
import {
  buildSkillContext,
  executeLoadSkill,
  executeLoadSkillReference,
  handleForSkill,
  triggerSpecFor,
  SkillLoadLedger,
  type BuildSkillContextOptions,
  type SkillContextResult,
  type SkillLoadMode,
  type SkillLoadRecord,
} from './skill-loader.ts';
import {referencesForSkill} from './skill-references.ts';

export type SkillSource = 'builtin' | 'user';
export type SkillLang = 'zh' | 'en';

export type SkillTranslation = {
  text: string;
  generatedAt: string;
  model: string;
  builtin?: boolean;
};

export type ResearchSkill = {
  id: string;
  name: string;
  nameEn?: string;
  description: string;
  descriptionEn?: string;
  category: string;
  tags: string[];
  source: SkillSource;
  sourceBadge: string;
  fileName?: string;
  enabled: boolean;
  originalLanguage: SkillLang;
  /** Immutable original source text — NEVER overwritten by translations. */
  originalContent: string;
  translations: {
    zh?: SkillTranslation;
    en?: SkillTranslation;
  };
  charCount: number;
  estimatedTokens: number;
  createdAt: string;
  updatedAt: string;
};

const BUILTIN_IEEE_WRITING_ZH = SKILL_IEEE_WRITING_ZH;
const BUILTIN_IEEE_WRITING_EN = SKILL_IEEE_WRITING_EN;
const BUILTIN_CELLFREE_CHECK_ZH = SKILL_CELLFREE_CHECK_ZH;
const BUILTIN_CELLFREE_CHECK_EN = SKILL_CELLFREE_CHECK_EN;
const BUILTIN_IEEE_REBUTTAL_ZH = SKILL_IEEE_REBUTTAL_ZH;
const BUILTIN_IEEE_REBUTTAL_EN = SKILL_IEEE_REBUTTAL_EN;
const BUILTIN_LATEX_MATH_ZH = SKILL_LATEX_TWOCOLUMN_ZH;
const BUILTIN_LATEX_MATH_EN = SKILL_LATEX_TWOCOLUMN_EN;
const BUILTIN_SIMULATION_ANALYSIS_ZH = SKILL_SIMULATION_ANALYSIS_ZH;
const BUILTIN_SIMULATION_ANALYSIS_EN = SKILL_SIMULATION_ANALYSIS_EN;

function withMetrics(skill: Omit<ResearchSkill, 'charCount' | 'estimatedTokens'>): ResearchSkill {
  return {
    ...skill,
    charCount: skill.originalContent.length,
    estimatedTokens: estimateTokenCount(skill.originalContent),
  };
}

function createBuiltinSkills(): ResearchSkill[] {
  const now = '2026-01-01T00:00:00.000Z';
  const rawList: Array<Omit<ResearchSkill, 'charCount' | 'estimatedTokens'>> = [
    {
      id: 'builtin-ieee-academic-writing',
      name: 'IEEE 学术写作与润色',
      nameEn: 'IEEE Academic Writing and Language Polishing',
      description:
        '当用户要润色改写英文论文句段，或提到冠词时态、Chinglish、Fig./Table 写法、论断强度时使用本技能。',
      descriptionEn:
        'Use when polishing or rewriting English manuscript text, or when articles, tense, Chinglish, Fig./Table style or claim strength come up.',
      category: '写作润色',
      tags: ['论文写作', '润色', 'IEEE 规范', '中式英语避坑'],
      source: 'builtin',
      sourceBadge: '内置',
      fileName: 'ieee-academic-writing.SKILL.md',
      enabled: false,
      originalLanguage: 'zh',
      originalContent: BUILTIN_IEEE_WRITING_ZH,
      translations: {
        zh: {
          text: BUILTIN_IEEE_WRITING_ZH,
          generatedAt: now,
          model: '内置双语原稿',
          builtin: true,
        },
        en: {
          text: BUILTIN_IEEE_WRITING_EN,
          generatedAt: now,
          model: '内置双语原稿',
          builtin: true,
        },
      },
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'builtin-cell-free-self-check',
      name: 'Cell-free Massive MIMO 技术自查',
      nameEn: 'Cell-free Massive MIMO Technical Self-Check',
      description:
        '当用户要自查 cell-free / massive MIMO 技术假设，或提到导频污染、UatF、LSFD、可扩展性时使用本技能。',
      descriptionEn:
        'Use when auditing cell-free / massive MIMO technical assumptions, or when pilot contamination, UatF, LSFD, cooperation levels or scalability are mentioned.',
      category: '技术自查',
      tags: ['Cell-Free', '技术自查', '导频污染', 'Scalability'],
      source: 'builtin',
      sourceBadge: '内置',
      fileName: 'cell-free-technical-self-check.SKILL.md',
      enabled: false,
      originalLanguage: 'zh',
      originalContent: BUILTIN_CELLFREE_CHECK_ZH,
      translations: {
        zh: {
          text: BUILTIN_CELLFREE_CHECK_ZH,
          generatedAt: now,
          model: '内置双语原稿',
          builtin: true,
        },
        en: {
          text: BUILTIN_CELLFREE_CHECK_EN,
          generatedAt: now,
          model: '内置双语原稿',
          builtin: true,
        },
      },
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'builtin-ieee-rebuttal-response',
      name: 'IEEE 审稿回复（Rebuttal）',
      nameEn: 'IEEE Reviewer Response (Rebuttal)',
      description:
        '当用户要写审稿回复 / response letter，或提到 reviewer 意见、major revision 时使用本技能。',
      descriptionEn:
        'Use when drafting a rebuttal or response letter, or when reviewer comments, major revision or point-to-point replies are mentioned.',
      category: '审稿回复',
      tags: ['审稿回复', 'Rebuttal', 'IEEE', 'Response Letter'],
      source: 'builtin',
      sourceBadge: '内置',
      fileName: 'ieee-rebuttal-response.SKILL.md',
      enabled: false,
      originalLanguage: 'zh',
      originalContent: BUILTIN_IEEE_REBUTTAL_ZH,
      translations: {
        zh: {
          text: BUILTIN_IEEE_REBUTTAL_ZH,
          generatedAt: now,
          model: '内置双语原稿',
          builtin: true,
        },
        en: {
          text: BUILTIN_IEEE_REBUTTAL_EN,
          generatedAt: now,
          model: '内置双语原稿',
          builtin: true,
        },
      },
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'builtin-latex-math-typesetting',
      name: 'LaTeX 公式与 IEEE 双栏排版',
      nameEn: 'LaTeX Equations and IEEE Two-Column Typesetting',
      description:
        '当用户要处理 LaTeX 公式断行、双栏溢出 Overfull、符号正斜体与粗体约定时使用本技能。',
      descriptionEn:
        'Use for LaTeX equation breaking, two-column Overfull hbox overflow, and upright/italic/bold notation conventions.',
      category: 'LaTeX 排版',
      tags: ['LaTeX', '数学公式', '双栏排版', '复杂度核对'],
      source: 'builtin',
      sourceBadge: '内置',
      fileName: 'latex-math-typesetting.SKILL.md',
      enabled: false,
      originalLanguage: 'zh',
      originalContent: BUILTIN_LATEX_MATH_ZH,
      translations: {
        zh: {
          text: BUILTIN_LATEX_MATH_ZH,
          generatedAt: now,
          model: '内置双语原稿',
          builtin: true,
        },
        en: {
          text: BUILTIN_LATEX_MATH_EN,
          generatedAt: now,
          model: '内置双语原稿',
          builtin: true,
        },
      },
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'builtin-simulation-results-analysis',
      name: '仿真结果与图表分析撰写',
      nameEn: 'Writing Simulation Results and Figure Analysis',
      description:
        '当用户要撰写仿真结果段落或解释曲线趋势（饱和、交叉、收敛）时使用本技能。',
      descriptionEn:
        'Use when writing simulation-result paragraphs or explaining curve behaviour such as saturation, crossing points or convergence.',
      category: '仿真分析',
      tags: ['仿真分析', '图表撰写', '物理解释', '零编造'],
      source: 'builtin',
      sourceBadge: '内置',
      fileName: 'simulation-results-analysis.SKILL.md',
      enabled: false,
      originalLanguage: 'zh',
      originalContent: BUILTIN_SIMULATION_ANALYSIS_ZH,
      translations: {
        zh: {
          text: BUILTIN_SIMULATION_ANALYSIS_ZH,
          generatedAt: now,
          model: '内置双语原稿',
          builtin: true,
        },
        en: {
          text: BUILTIN_SIMULATION_ANALYSIS_EN,
          generatedAt: now,
          model: '内置双语原稿',
          builtin: true,
        },
      },
      createdAt: now,
      updatedAt: now,
    },
  ];
  return rawList.map(withMetrics);
}

export function detectSkillLanguage(text: string): SkillLang {
  const cjk = (text.match(/[\u4e00-\u9fff]/g) || []).length;
  const latin = (text.match(/[A-Za-z]/g) || []).length;
  if (cjk >= 12 && cjk * 2.5 >= latin) return 'zh';
  if (latin >= 20 && cjk < 12) return 'en';
  return cjk >= latin ? 'zh' : 'en';
}

export function parseSkillFrontmatter(raw: string): {
  name?: string;
  description?: string;
  tags?: string[];
  category?: string;
  body: string;
} {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(raw.trimStart());
  if (!m) return {body: raw};
  const header = m[1];
  const nameMatch = /^name\s*:\s*["']?(.+?)["']?\s*$/m.exec(header);
  const descMatch = /^description\s*:\s*["']?(.+?)["']?\s*$/m.exec(header);
  const catMatch = /^category\s*:\s*["']?(.+?)["']?\s*$/m.exec(header);
  const tagsMatch = /^tags\s*:\s*\[?([^\n\]]+)\]?\s*$/m.exec(header);
  const tags = tagsMatch
    ? tagsMatch[1]
        .split(/[,，]/)
        .map((t) => t.replace(/^["'\s]+|["'\s]+$/g, ''))
        .filter(Boolean)
        .slice(0, 8)
    : undefined;
  return {
    name: nameMatch?.[1]?.trim(),
    description: descMatch?.[1]?.trim(),
    category: catMatch?.[1]?.trim(),
    tags,
    body: raw, // preserve full original including frontmatter in originalContent!
  };
}

function normalizeTags(input?: string[] | string): string[] {
  if (!input) return [];
  const arr = Array.isArray(input) ? input : String(input).split(/[,，、;；]/);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of arr) {
    const clean = String(raw || '').trim().slice(0, 24);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= 8) break;
  }
  return out;
}

export type SkillLoaderSettings = {
  /** 'auto' matches the current task; 'manual' only injects what the user switched on. */
  mode: SkillLoadMode;
  /** Upper bound on automatically matched skills per turn. */
  maxAutoSkills: number;
  /** Language of the injected SKILL body. */
  promptLang: SkillLang | 'original';
};

const DEFAULT_LOADER_SETTINGS: SkillLoaderSettings = {
  mode: 'auto',
  maxAutoSkills: 2,
  promptLang: 'original',
};

export class SkillStore {
  private filePath: string;
  private settingsPath: string;
  private db: LocalResearchDb;
  private ownsDb: boolean;
  private skills: ResearchSkill[];
  private loaderSettings: SkillLoaderSettings;
  private ledger = new SkillLoadLedger();

  constructor(
    dataRoot: string,
    private modelRunner?: KnowledgeModelRunner,
    sharedDb?: LocalResearchDb,
  ) {
    const dir = join(dataRoot, 'skills');
    mkdirSync(dir, {recursive: true});
    this.filePath = join(dir, 'skills.json');
    this.settingsPath = join(dir, 'loader-settings.json');
    if (sharedDb) {
      this.db = sharedDb;
      this.ownsDb = false;
    } else {
      this.db = new LocalResearchDb(dataRoot);
      this.ownsDb = true;
    }
    const firstRunOfProgressiveLoading = !existsSync(this.settingsPath);
    this.loaderSettings = this.loadLoaderSettings();
    this.skills = this.load();
    if (firstRunOfProgressiveLoading) {
      // Migration: before progressive loading, "enabled" meant "inject the full body every
      // turn". Under automatic matching that would permanently burn thousands of tokens, so
      // built-in skills start un-forced and the matcher decides. User skills keep their state.
      let changed = false;
      for (const s of this.skills) {
        if (s.source === 'builtin' && s.enabled) {
          s.enabled = false;
          changed = true;
        }
      }
      if (changed) this.save();
      this.saveLoaderSettings();
    }
  }

  get storageEngine(): 'sqlite' | 'json-fallback' {
    return this.db.engine;
  }

  private loadLoaderSettings(): SkillLoaderSettings {
    if (!existsSync(this.settingsPath)) return {...DEFAULT_LOADER_SETTINGS};
    try {
      const raw = JSON.parse(readFileSync(this.settingsPath, 'utf8'));
      return {
        mode: raw?.mode === 'manual' ? 'manual' : 'auto',
        maxAutoSkills: Number.isFinite(raw?.maxAutoSkills)
          ? Math.max(0, Math.min(5, Math.floor(raw.maxAutoSkills)))
          : DEFAULT_LOADER_SETTINGS.maxAutoSkills,
        promptLang:
          raw?.promptLang === 'zh' || raw?.promptLang === 'en' ? raw.promptLang : 'original',
      };
    } catch {
      return {...DEFAULT_LOADER_SETTINGS};
    }
  }

  private saveLoaderSettings() {
    writeFileSync(this.settingsPath, JSON.stringify(this.loaderSettings, null, 2), 'utf8');
  }

  getLoaderSettings(): SkillLoaderSettings {
    return {...this.loaderSettings};
  }

  updateLoaderSettings(patch: Partial<SkillLoaderSettings>): SkillLoaderSettings {
    if (patch.mode === 'auto' || patch.mode === 'manual') this.loaderSettings.mode = patch.mode;
    if (Number.isFinite(patch.maxAutoSkills as number)) {
      this.loaderSettings.maxAutoSkills = Math.max(
        0,
        Math.min(5, Math.floor(patch.maxAutoSkills as number)),
      );
    }
    if (patch.promptLang === 'zh' || patch.promptLang === 'en' || patch.promptLang === 'original') {
      this.loaderSettings.promptLang = patch.promptLang;
    }
    this.saveLoaderSettings();
    return this.getLoaderSettings();
  }

  close() {
    if (this.ownsDb) this.db.close();
  }

  private mergeWithBuiltins(saved: ResearchSkill[]): ResearchSkill[] {
    const builtins = createBuiltinSkills();
    const byId = new Map<string, ResearchSkill>();
    for (const s of saved) {
      if (s && s.id) byId.set(s.id, s);
    }
    const merged: ResearchSkill[] = [];
    for (const b of builtins) {
      const existing = byId.get(b.id);
      merged.push(
        existing
          ? withMetrics({
              ...b,
              enabled: Boolean(existing.enabled),
              updatedAt: existing.updatedAt || b.updatedAt,
            })
          : b,
      );
      byId.delete(b.id);
    }
    // Preserve ALL user skills untouched!
    for (const userSkill of byId.values()) {
      if (userSkill.source === 'user') {
        merged.push(
          withMetrics({
            ...userSkill,
            category: userSkill.category || '自定义',
            tags: Array.isArray(userSkill.tags) ? userSkill.tags : ['自定义'],
          }),
        );
      }
    }
    return merged;
  }

  private load(): ResearchSkill[] {
    const builtins = createBuiltinSkills();
    if (this.db.available && this.db.raw) {
      const rows = this.db.raw
        .prepare('SELECT * FROM skills ORDER BY source ASC, created_at ASC')
        .all();
      if (rows.length > 0) {
        const parsed: ResearchSkill[] = rows.map((r: any) => {
          let translations: ResearchSkill['translations'] = {};
          try {
            translations = JSON.parse(String(r.translations_json || '{}'));
          } catch {
            translations = {};
          }
          let tags: string[] = [];
          try {
            const parsedTags = JSON.parse(String(r.tags_json || '[]'));
            if (Array.isArray(parsedTags)) tags = parsedTags.map(String);
          } catch {
            tags = [];
          }
          const originalContent = String(r.original_content);
          return withMetrics({
            id: String(r.id),
            name: String(r.name),
            nameEn: r.name_en ?? undefined,
            description: String(r.description),
            descriptionEn: r.description_en ?? undefined,
            category: r.category ? String(r.category) : r.source === 'user' ? '自定义' : '写作润色',
            tags,
            source: r.source as SkillSource,
            sourceBadge: String(r.source_badge),
            fileName: r.file_name ?? undefined,
            enabled: Boolean(r.enabled),
            originalLanguage: (r.original_language === 'en' ? 'en' : 'zh') as SkillLang,
            originalContent,
            translations,
            createdAt: String(r.created_at),
            updatedAt: String(r.updated_at),
          });
        });
        const merged = this.mergeWithBuiltins(parsed);
        this.persistAllToDb(merged);
        return merged;
      }
    }

    if (!existsSync(this.filePath)) {
      if (this.db.available) {
        this.persistAllToDb(builtins);
      } else {
        writeFileSync(this.filePath, JSON.stringify(builtins, null, 2), 'utf8');
      }
      return builtins;
    }
    try {
      const saved = JSON.parse(readFileSync(this.filePath, 'utf8'));
      if (!Array.isArray(saved)) return builtins;
      const merged = this.mergeWithBuiltins(saved);
      if (this.db.available) this.persistAllToDb(merged);
      return merged;
    } catch {
      return builtins;
    }
  }

  private persistAllToDb(skills: ResearchSkill[]) {
    if (!this.db.available) return;
    this.db.transaction((db) => {
      // Smoothly upsert every skill and remove only deleted IDs
      const existingRows = db.prepare('SELECT id FROM skills').all();
      const keepIds = new Set(skills.map((s) => s.id));
      const delStmt = db.prepare('DELETE FROM skills WHERE id = ?');
      for (const row of existingRows) {
        const id = String(row.id);
        if (!keepIds.has(id)) delStmt.run(id);
      }
      const stmt = db.prepare(`
        INSERT OR REPLACE INTO skills (
          id, name, name_en, description, description_en, source, source_badge,
          file_name, enabled, original_language, original_content,
          translations_json, tags_json, category, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const s of skills) {
        stmt.run(
          s.id,
          s.name,
          s.nameEn ?? null,
          s.description,
          s.descriptionEn ?? null,
          s.source,
          s.sourceBadge,
          s.fileName ?? null,
          s.enabled ? 1 : 0,
          s.originalLanguage,
          s.originalContent,
          JSON.stringify(s.translations || {}),
          JSON.stringify(s.tags || []),
          s.category || '自定义',
          s.createdAt,
          s.updatedAt,
        );
      }
    });
  }

  private save() {
    if (this.db.available) {
      this.persistAllToDb(this.skills);
      return;
    }
    writeFileSync(this.filePath, JSON.stringify(this.skills, null, 2), 'utf8');
  }

  private cloneSkill(s: ResearchSkill): ResearchSkill {
    return withMetrics({
      ...s,
      tags: [...(s.tags || [])],
      translations: {
        zh: s.translations.zh ? {...s.translations.zh} : undefined,
        en: s.translations.en ? {...s.translations.en} : undefined,
      },
    });
  }

  list(): ResearchSkill[] {
    return this.skills.map((s) => this.cloneSkill(s));
  }

  get(id: string): ResearchSkill {
    const found = this.skills.find((s) => s.id === id);
    if (!found) throw Error('未找到指定的 SKILL。');
    return found;
  }

  getEnabled(): ResearchSkill[] {
    return this.skills.filter((s) => s.enabled);
  }

  create(params: {
    name?: string;
    description?: string;
    content: string;
    fileName?: string;
    category?: string;
    tags?: string[] | string;
    enabled?: boolean;
  }): ResearchSkill {
    const rawContent = String(params.content || '');
    if (!rawContent.trim()) {
      throw Error('SKILL 内容不能为空。');
    }
    if (rawContent.length > 200000) {
      throw Error('单个 SKILL 内容不能超过 200,000 字符。');
    }

    const fm = parseSkillFrontmatter(rawContent);
    const headingMatch = /^#\s+(.+)$/m.exec(rawContent);
    const fallbackName = params.fileName
      ? params.fileName.replace(/\.(skill\.)?(md|txt)$/i, '')
      : headingMatch?.[1]?.trim() || '自定义科研 SKILL';
    const name = String(params.name || fm.name || fallbackName).trim().slice(0, 100);
    const description = String(
      params.description ||
        fm.description ||
        '用户导入的自定义科研写作/审查 SKILL（仅作文本指导，不授予宿主执行权限）。',
    )
      .trim()
      .slice(0, 260);
    const category = String(params.category || fm.category || '自定义').trim().slice(0, 32) || '自定义';
    const tags = normalizeTags(params.tags ?? fm.tags);
    const originalLanguage = detectSkillLanguage(rawContent);
    const now = new Date().toISOString();

    const skill = withMetrics({
      id: 'skill-' + randomUUID().slice(0, 10),
      name,
      description,
      category,
      tags: tags.length > 0 ? tags : ['自定义'],
      source: 'user',
      sourceBadge: '用户导入',
      fileName: params.fileName?.slice(0, 160),
      enabled: params.enabled !== undefined ? Boolean(params.enabled) : true,
      originalLanguage,
      originalContent: rawContent,
      translations: {},
      createdAt: now,
      updatedAt: now,
    });
    this.skills.push(skill);
    this.save();
    return this.cloneSkill(skill);
  }

  update(
    id: string,
    params: {
      name?: string;
      description?: string;
      content?: string;
      category?: string;
      tags?: string[] | string;
    },
  ): ResearchSkill {
    const skill = this.get(id);
    if (skill.source === 'builtin') {
      throw Error('内置自编示例 SKILL 不支持直接修改，请先点击「复制为可编辑副本」再按课题组习惯微调。');
    }
    if (typeof params.name === 'string') {
      const n = params.name.trim();
      if (!n) throw Error('SKILL 名称不能为空。');
      skill.name = n.slice(0, 100);
    }
    if (typeof params.description === 'string') {
      skill.description = params.description.trim().slice(0, 260);
    }
    if (typeof params.category === 'string' && params.category.trim()) {
      skill.category = params.category.trim().slice(0, 32);
    }
    if (params.tags !== undefined) {
      const nextTags = normalizeTags(params.tags);
      skill.tags = nextTags.length > 0 ? nextTags : ['自定义'];
    }
    if (typeof params.content === 'string') {
      if (!params.content.trim()) throw Error('SKILL 内容不能为空。');
      if (params.content.length > 200000) throw Error('单个 SKILL 内容不能超过 200,000 字符。');
      if (params.content !== skill.originalContent) {
        skill.originalContent = params.content;
        skill.originalLanguage = detectSkillLanguage(params.content);
        // Clear stale translations so user is never shown outdated translations after editing original
        skill.translations = {};
      }
    }
    skill.charCount = skill.originalContent.length;
    skill.estimatedTokens = estimateTokenCount(skill.originalContent);
    skill.updatedAt = new Date().toISOString();
    this.save();
    return this.cloneSkill(skill);
  }

  duplicate(id: string, params?: {name?: string}): ResearchSkill {
    const src = this.get(id);
    const now = new Date().toISOString();
    const copyName = (params?.name || `${src.name}（自定义副本）`).trim().slice(0, 100);
    const copy = withMetrics({
      id: 'skill-' + randomUUID().slice(0, 10),
      name: copyName,
      nameEn: src.nameEn ? `${src.nameEn} (Custom Copy)` : undefined,
      description: src.description,
      descriptionEn: src.descriptionEn,
      category: src.category || '自定义',
      tags: [...(src.tags || []), '自定义副本'].filter((v, i, arr) => arr.indexOf(v) === i).slice(0, 8),
      source: 'user',
      sourceBadge: src.source === 'builtin' ? '基于内置副本' : '用户副本',
      fileName: src.fileName ? src.fileName.replace(/\.md$/i, '.custom.md') : undefined,
      enabled: true,
      originalLanguage: src.originalLanguage,
      originalContent: src.originalContent,
      translations: {
        zh: src.translations.zh ? {...src.translations.zh, builtin: false} : undefined,
        en: src.translations.en ? {...src.translations.en, builtin: false} : undefined,
      },
      createdAt: now,
      updatedAt: now,
    });
    this.skills.push(copy);
    this.save();
    return this.cloneSkill(copy);
  }

  setEnabled(id: string, enabled: boolean): ResearchSkill {
    const skill = this.get(id);
    skill.enabled = Boolean(enabled);
    skill.updatedAt = new Date().toISOString();
    this.save();
    return this.cloneSkill(skill);
  }

  delete(id: string): {ok: true} {
    const skill = this.get(id);
    if (skill.source === 'builtin') {
      throw Error('内置自编示例 SKILL 不支持删除，你可以随时将其停用。');
    }
    this.skills = this.skills.filter((s) => s.id !== id);
    this.save();
    return {ok: true};
  }

  async estimateTranslation(id: string, targetLang: SkillLang): Promise<{
    skillId: string;
    targetLang: SkillLang;
    charCount: number;
    estimatedTokens: number;
    alreadyCached: boolean;
    modelReady: boolean;
    modelLabel: string;
    modelMessage: string;
  }> {
    const skill = this.get(id);
    const alreadyCached = Boolean(skill.translations[targetLang]?.text);
    const estimatedTokens = estimateTokenCount(skill.originalContent) + 180;
    const modelState = this.modelRunner
      ? await this.modelRunner.isReady()
      : {ready: false, label: '未配置', message: '未初始化模型服务'};
    return {
      skillId: skill.id,
      targetLang,
      charCount: skill.originalContent.length,
      estimatedTokens,
      alreadyCached,
      modelReady: modelState.ready,
      modelLabel: modelState.label,
      modelMessage: modelState.message,
    };
  }

  /**
   * Translates a SKILL into the requested language and caches it in `translations[targetLang]`.
   * STRICTLY NEVER modifies `originalContent`!
   */
  async translate(
    id: string,
    targetLang: SkillLang,
    options: {confirm: boolean; force?: boolean},
  ): Promise<ResearchSkill> {
    if (!['zh', 'en'].includes(targetLang)) {
      throw Error('仅支持翻译为中文（zh）或英文（en）。');
    }
    if (options?.confirm !== true) {
      throw Error('生成译文需要调用当前配置的模型（可能消耗少量 Token），请先确认后再执行。');
    }
    const skill = this.get(id);
    if (skill.translations[targetLang]?.text && !options.force) {
      return this.cloneSkill(skill);
    }

    if (!this.modelRunner) {
      const err: any = Error('模型服务未初始化，请先前往「设置 -> 模型与 API」完成配置。');
      err.code = 'MODEL_NOT_CONFIGURED';
      throw err;
    }
    const ready = await this.modelRunner.isReady();
    if (!ready.ready) {
      const err: any = Error(
        `当前尚未配置或登录模型，无法生成译文（${ready.message}）。请前往「设置 -> 模型与 API」完成配置。`,
      );
      err.code = 'MODEL_NOT_CONFIGURED';
      throw err;
    }

    const targetName = targetLang === 'zh' ? '简体中文' : 'English';
    const systemPrompt = [
      `你是学术科研规范文档的精准双语翻译专家。`,
      `请将用户提供的 SKILL 文档忠实翻译为 ${targetName}，保持原有 Markdown 标题层级、列表结构、公式符号与 LaTeX 命令完全不变。`,
      `只输出翻译后的完整 Markdown 正文，不添加任何寒暄或额外解释。`,
    ].join('\n');

    const translated = await this.modelRunner.generate({
      systemPrompt,
      userPrompt: skill.originalContent,
    });
    if (!translated.trim()) {
      throw Error('模型未返回有效译文内容，原文未被改动。');
    }

    // Store translation separately — NEVER touch skill.originalContent!
    skill.translations[targetLang] = {
      text: translated.trim(),
      generatedAt: new Date().toISOString(),
      model: ready.label,
    };
    skill.updatedAt = new Date().toISOString();
    this.save();
    return this.cloneSkill(skill);
  }

  /**
   * Builds the per-turn SKILL prompt block using three-level progressive disclosure.
   *
   * L1 (always): one trigger line per skill, budgeted to a few hundred tokens.
   * L2 (on demand): bodies of skills the user forced on, plus — in automatic mode —
   *                 bodies of skills whose trigger terms appear in `query`.
   * L3 (on demand): never injected here; reachable only via load_skill_reference.
   *
   * Security boundary is unchanged: these texts are writing guidance only and grant no
   * host execution privileges, never bypass read-only mode or user approval.
   */
  buildAgentSkillsPromptBlock(
    query = '',
    options: Partial<BuildSkillContextOptions> & {conversationKey?: string} = {},
  ): SkillContextResult & {
    enabledSkills: Array<{id: string; name: string; source: SkillSource}>;
    record?: SkillLoadRecord;
  } {
    const key = options.conversationKey || 'default';
    if (options.alreadyLoaded === undefined) this.ledger.beginTurn(key);
    const result = buildSkillContext(this.skills, {
      mode: options.mode ?? this.loaderSettings.mode,
      query: options.query ?? query,
      lang: options.lang ?? this.loaderSettings.promptLang,
      l1Lang: options.l1Lang,
      maxAutoSkills: options.maxAutoSkills ?? this.loaderSettings.maxAutoSkills,
      autoTokenBudget: options.autoTokenBudget,
      alreadyLoaded: options.alreadyLoaded ?? this.ledger.loadedIds(key),
      toolAvailable: options.toolAvailable ?? true,
    });
    const record = this.ledger.record(key, result, String(options.query ?? query ?? ''));
    const sourceById = new Map(this.skills.map((s) => [s.id, s.source]));
    return {
      ...result,
      enabledSkills: result.loaded.map((e) => ({
        id: e.id,
        name: e.name,
        source: sourceById.get(e.id) ?? 'user',
      })),
      record,
    };
  }

  /** Last progressive-loading report for a conversation, for the token-cost UI. */
  lastLoadRecord(conversationKey = 'default'): SkillLoadRecord | undefined {
    return this.ledger.lastRecord(conversationKey);
  }

  /** Backing implementation of the load_skill tool. */
  loadSkillBody(nameOrHandle: string, conversationKey = 'default') {
    const result = executeLoadSkill(this.skills, nameOrHandle, {
      lang: this.loaderSettings.promptLang,
      alreadyLoaded: this.ledger.loadedIds(conversationKey),
    });
    if (!result.alreadyLoaded) this.ledger.note(conversationKey, result.id);
    return result;
  }

  /** Backing implementation of the load_skill_reference tool. */
  loadSkillReference(referenceId: string, conversationKey = 'default') {
    const result = executeLoadSkillReference(referenceId, {
      alreadyLoaded: this.ledger.loadedIds(conversationKey),
    });
    if (!result.alreadyLoaded) this.ledger.note(conversationKey, `ref:${result.id}`);
    return result;
  }

  /** L1 catalogue plus the L3 documents each skill may point at, for the UI. */
  catalogue() {
    return this.skills.map((s) => {
      const spec = triggerSpecFor(s);
      return {
        id: s.id,
        handle: handleForSkill(s),
        name: s.name,
        nameEn: s.nameEn,
        trigger: spec.trigger,
        triggerEn: spec.triggerEn,
        enabled: s.enabled,
        source: s.source,
        estimatedTokens: s.estimatedTokens,
        l1Tokens: estimateTokenCount(`- ${spec.handle}：${spec.trigger}`),
        references: referencesForSkill(s.id).map((r) => ({
          id: r.id,
          title: r.title,
          summary: r.summary,
          tokens: estimateTokenCount(r.content),
        })),
      };
    });
  }
}
