/**
 * 云同步编排（本期：单向可用路径「一键上传本机文件」）。
 *
 * 数据归属不变：本机永远是主副本，云端只是用户主动上传的备份。
 * 失败项写入本地 sync_queue，下次点上传自动重试；不做自动后台同步。
 */

import { invoke } from "@tauri-apps/api/core";
import { currentToken } from "../auth/store";
import { listPhotos } from "../db";
import { enqueueUpload, getSyncValue, listSyncQueue, setSyncValue } from "../db/sync";
import { errorMessage } from "../error-message";
import { getPhotosDir } from "../photos";
import { isTauriRuntime, serverBaseUrl } from "../runtime";
import { HttpSyncTarget } from "./provider";

export { HttpSyncTarget } from "./provider";
export type { ManifestResult, RemoteFile, SyncTarget } from "./provider";

export interface UploadFailure {
  path: string;
  message: string;
}

export interface UploadSummary {
  total: number;
  uploaded: number;
  skipped: number;
  failed: UploadFailure[];
}

function base64ToBytes(base64: string): Uint8Array {
  const raw = atob(base64);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

/** 需要同步的本机文件清单（当前只有照片；后续可扩到导出包 / 备份文件） */
async function collectLocalPhotoPaths(): Promise<string[]> {
  const photos = await listPhotos();
  const names = [...new Set(photos.map((photo) => photo.file_name).filter(Boolean))];
  return names.map((name) => `photos/${name}`);
}

/**
 * 一键上传：把本机照片逐个上传到当前账号的云端空间。
 *
 * - 桌面端：照片在本机目录，经 Rust `read_image_bytes` 读出字节后上传；
 * - Web 端：当前浏览器内还没有照片落盘通道，返回空清单（接口保留）；
 * - 未登录：直接抛错，由界面引导去登录。
 */
export async function uploadAllToCloud(): Promise<UploadSummary> {
  const token = currentToken();
  if (!token) throw new Error("请先登录账号再上传");

  const target = new HttpSyncTarget(serverBaseUrl(), token);
  const summary: UploadSummary = { total: 0, uploaded: 0, skipped: 0, failed: [] };

  if (!isTauriRuntime()) {
    // Web 入口：业务数据在 OPFS，但照片尚无落盘路径，先保留空实现
    await setSyncValue("last_upload_at", new Date().toISOString());
    return summary;
  }

  const dir = await getPhotosDir();
  if (!dir) throw new Error("本机照片目录不可用");

  const relPaths = await collectLocalPhotoPaths();
  summary.total = relPaths.length;

  for (const relPath of relPaths) {
    const fileName = relPath.replace(/^photos\//, "");
    try {
      const image = await invoke<{ mime: string; base64: string }>("read_image_bytes", {
        source: `${dir}/${fileName}`,
      });
      await target.upload(relPath, base64ToBytes(image.base64));
      summary.uploaded += 1;
    } catch (err) {
      const message = errorMessage(err);
      summary.failed.push({ path: relPath, message });
      await enqueueUpload(relPath, { error: message });
    }
  }

  await setSyncValue("last_upload_at", new Date().toISOString());
  return summary;
}

export interface SyncStatus {
  lastUploadAt: string | null;
  pending: number;
  items: { id: number; relPath: string; attempts: number; lastError: string | null }[];
}

/** 同步状态：上次上传时间 + 待重试队列（设置页展示用） */
export async function syncStatus(): Promise<SyncStatus> {
  const lastUploadAt = await getSyncValue("last_upload_at");
  const queue = await listSyncQueue(20);
  return {
    lastUploadAt,
    pending: queue.length,
    items: queue.map((item) => ({
      id: item.id,
      relPath: item.rel_path,
      attempts: item.attempts,
      lastError: item.last_error,
    })),
  };
}
