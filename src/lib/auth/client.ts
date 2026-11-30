/**
 * 账号服务客户端：只依赖 fetch，桌面端与 Web 端共用。
 *
 * 错误统一成 `AuthApiError`：调用方按 `code` 分支，不解析文案。
 * 服务端 DTO 是 `deny_unknown_fields`，请求体只发契约里声明的字段。
 */

import { isTauriRuntime, serverBaseUrl } from "../runtime";
import type { AuthUser } from "./store";

export type CodePurpose = "register" | "reset_password";

export interface SessionPayload {
  session_token: string;
  expires_at: string;
  user: AuthUser;
  outcome?: "created" | "linked";
}

export interface CodePayload {
  expires_in_seconds: number;
  resend_after_seconds: number;
  /** 仅开发态返回，生产为 undefined */
  dev_code?: string;
}

export interface SessionItem {
  id: string;
  device_label: string | null;
  platform: string | null;
  created_at: string;
  last_seen_at: string;
  expires_at: string;
  is_current: boolean;
}

export interface MePayload {
  user: AuthUser;
  session: { id: string; expires_at: string };
}

export class AuthApiError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status: number) {
    super(message);
    this.name = "AuthApiError";
    this.code = code;
    this.status = status;
  }
}

function deviceInfo(): { device_label: string; platform: "desktop" | "web" } {
  if (isTauriRuntime()) {
    return { device_label: "桌面应用", platform: "desktop" };
  }
  const label = typeof navigator !== "undefined" ? navigator.userAgent : "浏览器";
  return { device_label: label.slice(0, 120), platform: "web" };
}

async function request<T>(
  path: string,
  options: { method?: string; body?: unknown; token?: string | null } = {}
): Promise<T> {
  const method = options.method ?? "GET";
  const headers: Record<string, string> = {};
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  if (options.token) headers["Authorization"] = `Bearer ${options.token}`;

  let response: Response;
  try {
    response = await fetch(`${serverBaseUrl()}${path}`, {
      method,
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });
  } catch {
    throw new AuthApiError("network_error", "无法连接账号服务，请检查网络", 0);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  const payload = (await response.json().catch(() => null)) as
    | { error?: { code?: string; message?: string } }
    | T
    | null;

  if (!response.ok) {
    const error = (payload as { error?: { code?: string; message?: string } } | null)?.error;
    throw new AuthApiError(
      error?.code ?? "request_failed",
      error?.message ?? `请求失败（${response.status}）`,
      response.status
    );
  }

  return payload as T;
}

export const authApi = {
  requestCode(email: string, purpose: CodePurpose): Promise<CodePayload> {
    return request<CodePayload>("/api/v1/auth/email-codes", {
      method: "POST",
      body: { email, purpose },
    });
  },

  register(input: { email: string; code: string; password: string }): Promise<SessionPayload> {
    const device = deviceInfo();
    return request<SessionPayload>("/api/v1/auth/registrations", {
      method: "POST",
      body: { ...input, ...device },
    });
  },

  login(input: { email: string; password: string }): Promise<SessionPayload> {
    const device = deviceInfo();
    return request<SessionPayload>("/api/v1/auth/sessions", {
      method: "POST",
      body: { ...input, ...device },
    });
  },

  resetPassword(input: {
    email: string;
    code: string;
    new_password: string;
  }): Promise<SessionPayload> {
    const device = deviceInfo();
    return request<SessionPayload>("/api/v1/auth/password-resets", {
      method: "POST",
      body: { ...input, ...device },
    });
  },

  me(token: string): Promise<MePayload> {
    return request<MePayload>("/api/v1/auth/me", { token });
  },

  logout(token: string): Promise<void> {
    return request<void>("/api/v1/auth/sessions/current", {
      method: "DELETE",
      token,
    });
  },

  listSessions(token: string): Promise<{ total: number; items: SessionItem[] }> {
    return request<{ total: number; items: SessionItem[] }>("/api/v1/auth/sessions", { token });
  },

  revokeSession(token: string, id: string): Promise<{ revoked: boolean }> {
    return request<{ revoked: boolean }>(
      `/api/v1/auth/sessions/${encodeURIComponent(id)}`,
      { method: "DELETE", token }
    );
  },
};
