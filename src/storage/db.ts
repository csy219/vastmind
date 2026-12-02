import { mkdirSync } from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

export type Db = Database.Database;

const SCHEMA_V1 = `
CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  workspace_root TEXT NOT NULL,
  task TEXT NOT NULL,
  status TEXT NOT NULL,              -- running | completed | unverified | blocked | error | aborted | interrupted
  summary TEXT,
  permission_mode TEXT NOT NULL,
  baseline_ref TEXT,                 -- 开工时工作区快照的 tree 哈希
  base_head TEXT,                    -- 开工时用户仓库的 HEAD 短哈希（仅用于显示）
  end_ref TEXT,                      -- 收工时工作区快照，撤销时用来判断「之后有没有被改过」
  owner_pid INTEGER,                 -- 正在运行它的进程；running 但进程已死 = 被强行中断
  steps INTEGER NOT NULL DEFAULT 0,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_sessions_ws ON sessions(workspace_root, id);

CREATE TABLE messages (
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  role TEXT NOT NULL,
  content TEXT NOT NULL,             -- ContentBlock[] 的 JSON，已脱敏
  PRIMARY KEY (session_id, seq)
);

CREATE TABLE events (
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  ts TEXT NOT NULL,
  type TEXT NOT NULL,
  data TEXT NOT NULL,                -- 事件的 JSON，已脱敏
  PRIMARY KEY (session_id, seq)
);

CREATE TABLE actions (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  call_id TEXT NOT NULL,             -- 对应模型那次 tool_use 的 id，恢复时按它配对
  tool TEXT NOT NULL,
  input TEXT NOT NULL,
  state TEXT NOT NULL,               -- running | done | failed | unknown
  result_status TEXT,
  result_summary TEXT,
  output_ref TEXT,
  exit_code INTEGER,
  pre_hash TEXT,                     -- 写入类动作：执行前文件内容哈希
  expect_hash TEXT,                  -- 写入类动作：预期的执行后哈希
  post_hash TEXT,
  pid INTEGER,                       -- 命令类动作的子进程号
  started_at TEXT NOT NULL,
  finished_at TEXT
);
CREATE INDEX idx_actions_session ON actions(session_id, seq);
CREATE INDEX idx_actions_call ON actions(session_id, call_id);

CREATE TABLE receipts (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  action_id TEXT NOT NULL REFERENCES actions(id),
  command TEXT NOT NULL,
  exit_code INTEGER,
  status TEXT NOT NULL,
  fingerprint TEXT NOT NULL,         -- 命令结束后的工作区指纹（影子快照的 tree 哈希）
  fingerprint_before TEXT NOT NULL,  -- 命令开始前的工作区指纹
  created_at TEXT NOT NULL
);
`;

// 交互模式：每个任务是一条会话记录，用 parent_id 串成一条链，共享对话
const SCHEMA_V2 = `
ALTER TABLE sessions ADD COLUMN parent_id TEXT;
CREATE INDEX idx_sessions_parent ON sessions(parent_id);
`;

// 以后改表结构只往这个数组末尾追加，不要改已有的条目。
// 预算里的「最多运行多少分钟」要跨恢复累计，所以把已用的毫秒数存进会话
const SCHEMA_V3 = `
ALTER TABLE sessions ADD COLUMN elapsed_ms INTEGER NOT NULL DEFAULT 0;
`;

const SCHEMA_V4 = `
CREATE TABLE sandboxes (session_id TEXT PRIMARY KEY REFERENCES sessions(id), volume TEXT NOT NULL, image TEXT NOT NULL, origin TEXT NOT NULL, data TEXT NOT NULL, state TEXT NOT NULL);
CREATE TABLE sandbox_ops (op_key TEXT PRIMARY KEY, session_id TEXT NOT NULL, container TEXT NOT NULL, state TEXT NOT NULL, data TEXT);
`;
const MIGRATIONS: string[] = [SCHEMA_V1, SCHEMA_V2, SCHEMA_V3, SCHEMA_V4];

function migrate(db: Db): void {
  db.exec('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
  const row = db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get() as { value: string } | undefined;
  for (let v = row ? Number(row.value) : 0; v < MIGRATIONS.length; v++) {
    db.transaction(() => {
      db.exec(MIGRATIONS[v]!);
      db.prepare(
        "INSERT INTO meta (key, value) VALUES ('schema_version', ?) " +
          'ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      ).run(String(v + 1));
    })();
  }
}

export function openDb(file: string): Db {
  mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma('journal_mode = WAL');   // 读写不互相阻塞，崩溃后可恢复
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');  // 两个进程同时写时最多等 5 秒，而不是立刻报错
  migrate(db);
  return db;
}
