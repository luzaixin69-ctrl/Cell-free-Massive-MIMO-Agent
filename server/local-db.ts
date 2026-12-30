import {mkdirSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {createRequire} from 'node:module';

export type SqliteStatement = {
  run: (...params: unknown[]) => unknown;
  get: (...params: unknown[]) => any;
  all: (...params: unknown[]) => any[];
};

export type SqliteDatabase = {
  exec: (sql: string) => void;
  prepare: (sql: string) => SqliteStatement;
  close: () => void;
};

let sqliteLoaderAttempted = false;
let DatabaseSyncCtor: (new (location: string) => SqliteDatabase) | null = null;

function loadDatabaseSync(): (new (location: string) => SqliteDatabase) | null {
  if (sqliteLoaderAttempted) return DatabaseSyncCtor;
  sqliteLoaderAttempted = true;
  try {
    const req = createRequire(import.meta.url);
    const mod = req('node:sqlite');
    if (mod && typeof mod.DatabaseSync === 'function') {
      DatabaseSyncCtor = mod.DatabaseSync;
    }
  } catch {
    DatabaseSyncCtor = null;
  }
  return DatabaseSyncCtor;
}

export class LocalResearchDb {
  readonly dbPath: string;
  readonly engine: 'sqlite' | 'json-fallback';
  readonly ftsEnabled: boolean;
  private db: SqliteDatabase | null = null;

  constructor(dataRoot: string, fileName = 'research-workbench.db') {
    this.dbPath = join(dataRoot, fileName);
    const Ctor = loadDatabaseSync();
    if (!Ctor) {
      this.engine = 'json-fallback';
      this.ftsEnabled = false;
      return;
    }
    try {
      mkdirSync(dirname(this.dbPath), {recursive: true});
      const db = new Ctor(this.dbPath);
      db.exec('PRAGMA journal_mode = WAL;');
      db.exec('PRAGMA synchronous = NORMAL;');
      db.exec('PRAGMA foreign_keys = ON;');
      this.db = db;
      this.engine = 'sqlite';
      this.ftsEnabled = this.initSchema(db);
    } catch {
      this.db = null;
      this.engine = 'json-fallback';
      this.ftsEnabled = false;
    }
  }

  get available(): boolean {
    return this.db !== null;
  }

  private initSchema(db: SqliteDatabase): boolean {
    db.exec(`
      CREATE TABLE IF NOT EXISTS kv_state (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS book_pages (
        pdf_page INTEGER PRIMARY KEY,
        printed_page INTEGER,
        chapter TEXT NOT NULL,
        section TEXT NOT NULL,
        text TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS knowledge_chunks (
        id TEXT PRIMARY KEY,
        source_id TEXT NOT NULL,
        source_title TEXT NOT NULL,
        topic_id TEXT NOT NULL,
        layer TEXT NOT NULL,
        chapter TEXT,
        section TEXT,
        pdf_page INTEGER,
        printed_page INTEGER,
        line_start INTEGER,
        line_end INTEGER,
        card_category TEXT,
        text TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_knowledge_chunks_topic
        ON knowledge_chunks(topic_id);
      CREATE INDEX IF NOT EXISTS idx_knowledge_chunks_source
        ON knowledge_chunks(source_id);

      CREATE TABLE IF NOT EXISTS knowledge_documents (
        id TEXT PRIMARY KEY,
        topic_id TEXT NOT NULL,
        title TEXT NOT NULL,
        file_name TEXT NOT NULL,
        file_type TEXT NOT NULL,
        imported_at TEXT NOT NULL,
        char_count INTEGER NOT NULL,
        page_count INTEGER,
        extractor TEXT NOT NULL,
        compiled_cards_json TEXT NOT NULL,
        compiled_at TEXT,
        compiled_model TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_knowledge_documents_topic
        ON knowledge_documents(topic_id);

      CREATE TABLE IF NOT EXISTS compile_jobs (
        id TEXT PRIMARY KEY,
        doc_id TEXT NOT NULL,
        doc_title TEXT NOT NULL,
        status TEXT NOT NULL,
        progress INTEGER NOT NULL,
        stage TEXT NOT NULL,
        estimated_chars INTEGER NOT NULL,
        estimated_tokens INTEGER NOT NULL,
        cards_created INTEGER NOT NULL,
        error TEXT,
        started_at TEXT NOT NULL,
        completed_at TEXT
      );

      CREATE TABLE IF NOT EXISTS skills (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        name_en TEXT,
        description TEXT NOT NULL,
        description_en TEXT,
        source TEXT NOT NULL,
        source_badge TEXT NOT NULL,
        file_name TEXT,
        enabled INTEGER NOT NULL,
        original_language TEXT NOT NULL,
        original_content TEXT NOT NULL,
        translations_json TEXT NOT NULL,
        tags_json TEXT,
        category TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS knowledge_syntheses (
        id TEXT PRIMARY KEY,
        topic_id TEXT NOT NULL,
        title TEXT NOT NULL,
        mode TEXT NOT NULL,
        source_doc_ids_json TEXT NOT NULL,
        source_doc_titles_json TEXT NOT NULL,
        source_items_json TEXT,
        cards_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        model TEXT NOT NULL,
        total_input_chars INTEGER NOT NULL,
        estimated_tokens INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_knowledge_syntheses_topic
        ON knowledge_syntheses(topic_id);

      CREATE TABLE IF NOT EXISTS knowledge_notes (
        id TEXT PRIMARY KEY,
        topic_id TEXT NOT NULL,
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        tags_json TEXT NOT NULL,
        session_id TEXT,
        source_label TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_knowledge_notes_topic
        ON knowledge_notes(topic_id);

      CREATE TABLE IF NOT EXISTS project_symbol_state (
        project_id TEXT PRIMARY KEY,
        project_root TEXT NOT NULL,
        main_tex TEXT,
        scanned_files_json TEXT NOT NULL,
        inject_into_agent INTEGER NOT NULL DEFAULT 0,
        conflicts_json TEXT NOT NULL,
        unit_issues_json TEXT NOT NULL,
        scanned_at TEXT,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS project_symbol_items (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        symbol TEXT NOT NULL,
        canonical_key TEXT NOT NULL,
        meaning TEXT NOT NULL,
        dimension TEXT,
        category TEXT NOT NULL,
        source TEXT NOT NULL,
        confirmed INTEGER NOT NULL DEFAULT 0,
        occurrences INTEGER NOT NULL DEFAULT 0,
        first_file TEXT,
        first_line INTEGER,
        definitions_json TEXT NOT NULL,
        references_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_project_symbol_items_proj
        ON project_symbol_items(project_id);

      CREATE TABLE IF NOT EXISTS rebuttal_rounds (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        title TEXT NOT NULL,
        journal_name TEXT,
        manuscript_id TEXT,
        raw_input TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_rebuttal_rounds_proj
        ON rebuttal_rounds(project_id);

      CREATE TABLE IF NOT EXISTS rebuttal_items (
        id TEXT PRIMARY KEY,
        round_id TEXT NOT NULL,
        project_id TEXT NOT NULL,
        reviewer_label TEXT NOT NULL,
        comment_index TEXT NOT NULL,
        sort_order INTEGER NOT NULL,
        original_comment TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'todo',
        manuscript_location TEXT,
        revision_summary TEXT,
        response_draft TEXT,
        linked_locations_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_rebuttal_items_round
        ON rebuttal_items(round_id);
    `);

    // Smooth idempotent column upgrades for existing SQLite databases (never drops user data)
    try {
      const skillCols = db.prepare('PRAGMA table_info(skills)').all();
      const colNames = new Set(skillCols.map((c: any) => String(c.name)));
      if (!colNames.has('tags_json')) {
        db.exec('ALTER TABLE skills ADD COLUMN tags_json TEXT');
      }
      if (!colNames.has('category')) {
        db.exec('ALTER TABLE skills ADD COLUMN category TEXT');
      }
    } catch {
      // ignore if already migrated
    }

    try {
      const synthCols = db.prepare('PRAGMA table_info(knowledge_syntheses)').all();
      const synthColNames = new Set(synthCols.map((c: any) => String(c.name)));
      if (!synthColNames.has('source_items_json')) {
        db.exec('ALTER TABLE knowledge_syntheses ADD COLUMN source_items_json TEXT');
      }
    } catch {
      // ignore if already migrated
    }

    try {
      db.exec(`
        CREATE VIRTUAL TABLE IF NOT EXISTS knowledge_chunks_fts USING fts5(
          chunk_id UNINDEXED,
          topic_id UNINDEXED,
          search_text
        );
      `);
      return true;
    } catch {
      return false;
    }
  }

  get raw(): SqliteDatabase | null {
    return this.db;
  }

  transaction<T>(fn: (db: SqliteDatabase) => T): T {
    if (!this.db) throw Error('SQLite 数据库不可用。');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn(this.db);
      this.db.exec('COMMIT');
      return result;
    } catch (e) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      throw e;
    }
  }

  getKv<T>(key: string): T | null {
    if (!this.db) return null;
    const row = this.db.prepare('SELECT value FROM kv_state WHERE key = ?').get(key);
    if (!row || typeof row.value !== 'string') return null;
    try {
      return JSON.parse(row.value) as T;
    } catch {
      return null;
    }
  }

  setKv(key: string, value: unknown): void {
    if (!this.db) return;
    this.db
      .prepare(
        `INSERT INTO kv_state (key, value, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      )
      .run(key, JSON.stringify(value), new Date().toISOString());
  }

  close(): void {
    if (this.db) {
      try {
        this.db.close();
      } catch {
        // ignore close error
      }
      this.db = null;
    }
  }
}
