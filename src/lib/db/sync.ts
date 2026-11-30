/**
 * 云同步的本地簿记（v10 表）：待上传队列 + 同步游标。
 *
 * 这两张表不参与业务查询，清空也不影响档案；只在用户主动上传时使用，
 * 失败项留队重试。
 */

import { getDb, isTauri } from "./core";

export interface SyncQueueItem {
  id: number;
  op: string;
  rel_path: string;
  sha256: string | null;
  byte_size: number | null;
  attempts: number;
  last_error: string | null;
  created_at: string;
}

/* 演示态 / 单测：内存兜底（与 memory-store 同口径，不落盘） */
const memoryQueue: SyncQueueItem[] = [];
const memoryState = new Map<string, string>();

function localStamp(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export async function enqueueUpload(
  relPath: string,
  meta: { sha256?: string; byteSize?: number; error?: string } = {}
): Promise<void> {
  if (!isTauri()) {
    memoryQueue.push({
      id: memoryQueue.length + 1,
      op: "upload",
      rel_path: relPath,
      sha256: meta.sha256 ?? null,
      byte_size: meta.byteSize ?? null,
      attempts: 0,
      last_error: meta.error ?? null,
      created_at: localStamp(),
    });
    return;
  }

  const db = await getDb();
  await db.execute(
    `INSERT INTO sync_queue (op, rel_path, sha256, byte_size, attempts, last_error, created_at)
     VALUES ('upload', ?, ?, ?, 0, ?, ?)`,
    [relPath, meta.sha256 ?? null, meta.byteSize ?? null, meta.error ?? null, localStamp()]
  );
}

export async function listSyncQueue(limit = 100): Promise<SyncQueueItem[]> {
  if (!isTauri()) return memoryQueue.slice(0, limit);
  const db = await getDb();
  return db.select<SyncQueueItem[]>(
    "SELECT * FROM sync_queue ORDER BY created_at ASC LIMIT ?",
    [limit]
  );
}

export async function resolveSyncQueueItem(id: number, error?: string): Promise<void> {
  if (!isTauri()) {
    const index = memoryQueue.findIndex((item) => item.id === id);
    if (index >= 0) {
      if (error) {
        memoryQueue[index] = {
          ...memoryQueue[index],
          attempts: memoryQueue[index].attempts + 1,
          last_error: error,
        };
      } else {
        memoryQueue.splice(index, 1);
      }
    }
    return;
  }

  const db = await getDb();
  if (error) {
    await db.execute(
      "UPDATE sync_queue SET attempts = attempts + 1, last_error = ? WHERE id = ?",
      [error, id]
    );
  } else {
    await db.execute("DELETE FROM sync_queue WHERE id = ?", [id]);
  }
}

export async function getSyncValue(key: string): Promise<string | null> {
  if (!isTauri()) return memoryState.get(key) ?? null;
  const db = await getDb();
  const rows = await db.select<{ value: string }[]>(
    "SELECT value FROM sync_state WHERE key = ?",
    [key]
  );
  return rows[0]?.value ?? null;
}

export async function setSyncValue(key: string, value: string): Promise<void> {
  if (!isTauri()) {
    memoryState.set(key, value);
    return;
  }
  const db = await getDb();
  await db.execute(
    `INSERT INTO sync_state (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    [key, value, localStamp()]
  );
}
