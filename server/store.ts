import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { normalize, type MetaState } from "../src/meta/save";

/**
 * Хранилище сейвов: один игрок — одна строка с целым MetaState и номером ревизии.
 * SQLite выбран намеренно: сервис однопоточный, запись идёт пачкой после
 * прогона действий, а файл базы легко бэкапить cron'ом. Встроенный `node:sqlite`
 * не требует сборки нативных модулей на сервере.
 */

export interface Player {
  userId: number;
  save: MetaState;
  rev: number;
  updatedAt: number;
}

export interface Store {
  db: DatabaseSync;
  read(userId: number, now: number): Player | null;
  /** Миграция локального сейва: строка создаётся, только если её ещё нет. */
  migrate(userId: number, save: MetaState, now: number): { created: boolean; rev: number };
  write(userId: number, save: MetaState, rev: number, now: number): void;
  /** Уже виденный id действия: повтор после обрыва сети не удваивает награду. */
  seenNid(userId: number, nid: string): boolean;
  noteNid(userId: number, nid: string, now: number): void;
  pruneNids(beforeMs: number): void;
  /** Счётчики нужны только на сутки: старее срока — мусор, который только раздувает базу. */
  pruneCounters(beforeDay: number): void;
  /** Счётчик на день: лимиты наград, которые нельзя проверить по одному сейву. */
  counter(userId: number, key: string, day: number): number;
  bump(userId: number, key: string, day: number, by: number): number;
  close(): void;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS players (
  vk_user_id INTEGER PRIMARY KEY,
  save TEXT NOT NULL,
  rev INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS seen_nids (
  vk_user_id INTEGER NOT NULL,
  nid TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (vk_user_id, nid)
);
CREATE TABLE IF NOT EXISTS counters (
  vk_user_id INTEGER NOT NULL,
  key TEXT NOT NULL,
  day INTEGER NOT NULL,
  value INTEGER NOT NULL,
  PRIMARY KEY (vk_user_id, key, day)
);
CREATE INDEX IF NOT EXISTS seen_nids_created ON seen_nids(created_at);
CREATE INDEX IF NOT EXISTS counters_day ON counters(day);
`;

export function openStore(file: string): Store {
  mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA busy_timeout = 5000;");
  db.exec(SCHEMA);

  const readStmt = db.prepare("SELECT save, rev, updated_at FROM players WHERE vk_user_id = ?");
  const insertStmt = db.prepare(
    "INSERT INTO players (vk_user_id, save, rev, updated_at, created_at) VALUES (?, ?, 1, ?, ?)",
  );
  const updateStmt = db.prepare("UPDATE players SET save = ?, rev = ?, updated_at = ? WHERE vk_user_id = ?");
  const seenStmt = db.prepare("SELECT 1 FROM seen_nids WHERE vk_user_id = ? AND nid = ?");
  const nidStmt = db.prepare("INSERT OR IGNORE INTO seen_nids (vk_user_id, nid, created_at) VALUES (?, ?, ?)");
  const pruneStmt = db.prepare("DELETE FROM seen_nids WHERE created_at < ?");
  const counterPruneStmt = db.prepare("DELETE FROM counters WHERE day < ?");
  const counterRead = db.prepare("SELECT value FROM counters WHERE vk_user_id = ? AND key = ? AND day = ?");
  const bumpStmt = db.prepare(`
    INSERT INTO counters (vk_user_id, key, day, value) VALUES (?, ?, ?, ?)
    ON CONFLICT(vk_user_id, key, day) DO UPDATE SET value = value + excluded.value
  `);

  return {
    db,
    read(userId, now) {
      const row = readStmt.get(userId) as { save: string; rev: number; updated_at: number } | undefined;
      if (!row) return null;
      try {
        return { userId, save: normalize(JSON.parse(row.save), now), rev: row.rev, updatedAt: row.updated_at };
      } catch {
        // Повреждённая строка не должна ронять вход: игрок получает чистый сейв.
        return null;
      }
    },
    migrate(userId, save, now) {
      const existing = readStmt.get(userId) as { rev: number } | undefined;
      if (existing) return { created: false, rev: existing.rev };
      insertStmt.run(userId, JSON.stringify(save), now, now);
      return { created: true, rev: 1 };
    },
    write(userId, save, rev, now) {
      updateStmt.run(JSON.stringify(save), rev, now, userId);
    },
    seenNid(userId, nid) {
      return !!seenStmt.get(userId, nid);
    },
    noteNid(userId, nid, now) {
      nidStmt.run(userId, nid, now);
    },
    pruneNids(beforeMs) {
      pruneStmt.run(beforeMs);
    },
    pruneCounters(beforeDay) {
      counterPruneStmt.run(beforeDay);
    },
    counter(userId, key, day) {
      const row = counterRead.get(userId, key, day) as { value: number } | undefined;
      return row?.value ?? 0;
    },
    bump(userId, key, day, by) {
      bumpStmt.run(userId, key, day, by);
      const row = counterRead.get(userId, key, day) as { value: number } | undefined;
      return row?.value ?? 0;
    },
    close() {
      db.close();
    },
  };
}