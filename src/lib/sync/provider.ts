/**
 * 云同步目标抽象（预留扩展点）。
 *
 * 本期只实现 `HttpSyncTarget`（指向 server/ 的 /api/v1/sync/*）。
 * 后续接 WebDAV / S3 / 第三方网盘时，新增一个实现即可，调用方不感知。
 */

export interface RemoteFile {
  relPath: string;
  sha256: string;
  byteSize: number;
  revision: number;
  updatedAt: string;
}

export interface ManifestResult {
  files: RemoteFile[];
  cursor: number;
  totalBytes: number;
}

export interface SyncTarget {
  readonly id: string;
  /** 幂等上传：同内容重复上传服务端按 sha256 去重 */
  upload(relPath: string, bytes: Uint8Array, mime?: string): Promise<void>;
  download(relPath: string): Promise<Uint8Array>;
  remove(relPath: string): Promise<void>;
  manifest(): Promise<ManifestResult>;
}

interface ServerManifest {
  files: {
    rel_path: string;
    sha256: string;
    byte_size: number;
    revision: number;
    updated_at: string;
  }[];
  cursor: number;
  total_bytes: number;
}

export class HttpSyncTarget implements SyncTarget {
  readonly id = "http";

  constructor(
    private readonly baseUrl: string,
    private readonly token: string
  ) {}

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    return { Authorization: `Bearer ${this.token}`, ...extra };
  }

  private async fail(response: Response, fallback: string): Promise<never> {
    const payload = (await response.json().catch(() => null)) as
      | { error?: { message?: string } }
      | null;
    throw new Error(payload?.error?.message ?? fallback);
  }

  async upload(relPath: string, bytes: Uint8Array): Promise<void> {
    const response = await fetch(`${this.baseUrl}/api/v1/sync/files/${encodePath(relPath)}`, {
      method: "PUT",
      headers: this.headers({ "Content-Type": "application/octet-stream" }),
      body: bytes as unknown as BodyInit,
    });
    if (!response.ok) await this.fail(response, "文件上传失败");
  }

  async download(relPath: string): Promise<Uint8Array> {
    const response = await fetch(`${this.baseUrl}/api/v1/sync/files/${encodePath(relPath)}`, {
      headers: this.headers(),
    });
    if (!response.ok) await this.fail(response, "文件下载失败");
    return new Uint8Array(await response.arrayBuffer());
  }

  async remove(relPath: string): Promise<void> {
    const response = await fetch(`${this.baseUrl}/api/v1/sync/files/${encodePath(relPath)}`, {
      method: "DELETE",
      headers: this.headers(),
    });
    if (!response.ok) await this.fail(response, "文件删除失败");
  }

  async manifest(): Promise<ManifestResult> {
    const response = await fetch(`${this.baseUrl}/api/v1/sync/manifest`, {
      headers: this.headers(),
    });
    if (!response.ok) await this.fail(response, "云端清单拉取失败");
    const payload = (await response.json()) as ServerManifest;
    return {
      files: payload.files.map((file) => ({
        relPath: file.rel_path,
        sha256: file.sha256,
        byteSize: file.byte_size,
        revision: file.revision,
        updatedAt: file.updated_at,
      })),
      cursor: payload.cursor,
      totalBytes: payload.total_bytes,
    };
  }
}

/** 路径逐段编码，保留 `/` 作为分隔符 */
function encodePath(relPath: string): string {
  return relPath
    .split("/")
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}
