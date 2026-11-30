import { beforeEach, describe, expect, it } from "vitest";
import {
  AUTH_STORAGE_KEY,
  authStore,
  clearSession,
  currentToken,
  isLoggedIn,
  isSessionExpired,
  setSession,
} from "../src/lib/auth/store";

/**
 * 登录态的生命周期必须与业务数据完全解耦：
 * 登出只清 token，不碰本地库；清空业务数据也不影响 token。
 */
describe("auth store", () => {
  beforeEach(() => {
    window.localStorage.clear();
    clearSession();
  });

  it("persists session to localStorage", () => {
    setSession({
      session_token: "aprilio_sess_demo",
      expires_at: "2099-01-01 00:00:00",
      user: { id: "u1", public_id: "u_abc", email: "teacher@example.com" },
    });

    expect(isLoggedIn.value).toBe(true);
    expect(currentToken()).toBe("aprilio_sess_demo");
    expect(authStore.session?.user.email).toBe("teacher@example.com");

    const raw = JSON.parse(window.localStorage.getItem(AUTH_STORAGE_KEY) ?? "{}");
    expect(raw.sessionToken).toBe("aprilio_sess_demo");
  });

  it("clears session without touching other keys", () => {
    window.localStorage.setItem("aprilio.prompts.v1", "{}");
    setSession({
      session_token: "t",
      expires_at: "2099-01-01 00:00:00",
      user: { id: "u1", public_id: "u_abc", email: "a@b.com" },
    });

    clearSession();

    expect(isLoggedIn.value).toBe(false);
    expect(currentToken()).toBeNull();
    expect(window.localStorage.getItem(AUTH_STORAGE_KEY)).toBeNull();
    expect(window.localStorage.getItem("aprilio.prompts.v1")).toBe("{}");
  });

  it("detects expired sessions", () => {
    setSession({
      session_token: "t",
      expires_at: "2000-01-01 00:00:00",
      user: { id: "u1", public_id: "u_abc", email: "a@b.com" },
    });
    expect(isSessionExpired()).toBe(true);
  });

  it("treats malformed expiry as not expired", () => {
    setSession({
      session_token: "t",
      expires_at: "",
      user: { id: "u1", public_id: "u_abc", email: "a@b.com" },
    });
    expect(isSessionExpired()).toBe(false);
  });
});
