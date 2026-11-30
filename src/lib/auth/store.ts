/**
 * 登录态存储：会话 token 与账号摘要存 localStorage。
 *
 * 为什么不落业务库：登出 / 换账号 / 清空数据的生命周期完全不同，
 * 混在一张表里会让「清空业务数据」顺手把登录态也清掉，反之亦然。
 */

import { computed, reactive } from "vue";

export interface AuthUser {
  id: string;
  public_id: string;
  email: string;
}

export interface AuthSession {
  sessionToken: string;
  expiresAt: string;
  user: AuthUser;
}

export const AUTH_STORAGE_KEY = "aprilio.auth.v1";

function readSession(): AuthSession | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AuthSession>;
    if (!parsed || typeof parsed.sessionToken !== "string" || !parsed.user) return null;
    return {
      sessionToken: parsed.sessionToken,
      expiresAt: String(parsed.expiresAt ?? ""),
      user: {
        id: String(parsed.user.id ?? ""),
        public_id: String(parsed.user.public_id ?? ""),
        email: String(parsed.user.email ?? ""),
      },
    };
  } catch {
    return null;
  }
}

export const authStore = reactive<{ session: AuthSession | null }>({
  session: readSession(),
});

export const isLoggedIn = computed(() => authStore.session !== null);

export function currentToken(): string | null {
  return authStore.session?.sessionToken ?? null;
}

export function setSession(payload: {
  session_token: string;
  expires_at: string;
  user: AuthUser;
}): AuthSession {
  const session: AuthSession = {
    sessionToken: payload.session_token,
    expiresAt: payload.expires_at,
    user: payload.user,
  };
  authStore.session = session;
  try {
    window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(session));
  } catch {
    /* 隐私模式下写不进去：本次会话仍然可用 */
  }
  return session;
}

export function clearSession(): void {
  authStore.session = null;
  try {
    window.localStorage.removeItem(AUTH_STORAGE_KEY);
  } catch {
    /* 忽略 */
  }
}

/** 会话是否已过期（服务端时间为 UTC `YYYY-MM-DD HH:MM:SS`） */
export function isSessionExpired(): boolean {
  const session = authStore.session;
  if (!session || !session.expiresAt) return false;
  const expires = Date.parse(session.expiresAt.replace(" ", "T") + "Z");
  if (Number.isNaN(expires)) return false;
  return expires <= Date.now();
}
