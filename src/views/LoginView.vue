/**
 * Web 入口的登录 / 注册 / 重置密码页。
 * 桌面端不会进入这里（免登录）；只有正式 Web 构建且未登录时由路由守卫送到这。
 */
<script setup lang="ts">
import { computed, onUnmounted, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import AppButton from "../components/ui/AppButton.vue";
import AppInput from "../components/ui/AppInput.vue";
import { AuthApiError, authApi, type CodePurpose } from "../lib/auth/client";
import { setSession } from "../lib/auth/store";

type Mode = "login" | "register" | "reset";

const route = useRoute();
const router = useRouter();

const mode = ref<Mode>("login");
const email = ref("");
const password = ref("");
const code = ref("");
const busy = ref(false);
const error = ref("");
const hint = ref("");
const cooldown = ref(0);

let timer: ReturnType<typeof setInterval> | null = null;

const title = computed(() => {
  if (mode.value === "register") return "创建账号";
  if (mode.value === "reset") return "重置密码";
  return "登录";
});

const submitLabel = computed(() => {
  if (mode.value === "register") return "注册并登录";
  if (mode.value === "reset") return "重置并登录";
  return "登录";
});

const codePurpose = computed<CodePurpose>(() =>
  mode.value === "register" ? "register" : "reset_password"
);

function startCooldown(seconds: number) {
  cooldown.value = Math.max(1, seconds);
  if (timer) clearInterval(timer);
  timer = setInterval(() => {
    cooldown.value -= 1;
    if (cooldown.value <= 0 && timer) {
      clearInterval(timer);
      timer = null;
    }
  }, 1000);
}

onUnmounted(() => {
  if (timer) clearInterval(timer);
});

function switchMode(next: Mode) {
  mode.value = next;
  error.value = "";
  hint.value = "";
  code.value = "";
  password.value = "";
}

function explain(err: unknown): string {
  if (err instanceof AuthApiError) {
    if (err.code === "network_error") {
      return "无法连接账号服务，请确认服务端已启动并检查网络";
    }
    return err.message;
  }
  return "操作失败，请稍后重试";
}

async function sendCode() {
  if (!email.value.trim()) {
    error.value = "请先填写邮箱";
    return;
  }
  error.value = "";
  hint.value = "";
  busy.value = true;
  try {
    const payload = await authApi.requestCode(email.value.trim(), codePurpose.value);
    startCooldown(payload.resend_after_seconds);
    hint.value = payload.dev_code
      ? `开发态验证码：${payload.dev_code}（10 分钟内有效）`
      : "验证码已发送，请查收邮箱";
  } catch (err) {
    error.value = explain(err);
  } finally {
    busy.value = false;
  }
}

async function submit() {
  if (busy.value) return;
  error.value = "";
  busy.value = true;
  try {
    const payload =
      mode.value === "login"
        ? await authApi.login({ email: email.value.trim(), password: password.value })
        : mode.value === "register"
          ? await authApi.register({
              email: email.value.trim(),
              code: code.value.trim(),
              password: password.value,
            })
          : await authApi.resetPassword({
              email: email.value.trim(),
              code: code.value.trim(),
              new_password: password.value,
            });

    setSession(payload);
    const redirect = typeof route.query.redirect === "string" ? route.query.redirect : "";
    await router.replace(redirect && redirect.startsWith("/") ? redirect : { name: "home" });
  } catch (err) {
    error.value = explain(err);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="flex min-h-full w-full items-center justify-center bg-canvas px-6 py-12 text-ink">
    <div class="w-full max-w-[420px]">
      <header class="mb-8 text-center">
        <h1 class="text-display font-semibold">aprilio</h1>
        <p class="mt-2 text-caption text-weak">学生档案 · 数据保存在你自己的设备上</p>
      </header>

      <section class="rounded-lg border border-hairline bg-canvas p-7">
        <div class="mb-6 flex items-center gap-1 rounded-pill bg-parchment p-1">
          <button
            type="button"
            class="h-8 flex-1 rounded-pill text-caption transition-colors"
            :class="mode === 'login' ? 'bg-canvas text-ink' : 'text-weak hover:text-ink'"
            @click="switchMode('login')"
          >
            登录
          </button>
          <button
            type="button"
            class="h-8 flex-1 rounded-pill text-caption transition-colors"
            :class="mode === 'register' ? 'bg-canvas text-ink' : 'text-weak hover:text-ink'"
            @click="switchMode('register')"
          >
            注册
          </button>
        </div>

        <h2 class="mb-4 text-body font-medium">{{ title }}</h2>

        <form class="space-y-3" @submit.prevent="submit">
          <label class="block">
            <span class="mb-1.5 block text-fine text-weak">邮箱</span>
            <AppInput
              v-model="email"
              width="100%"
              variant="field"
              type="email"
              autocomplete="email"
              placeholder="you@example.com"
            />
          </label>

          <label v-if="mode !== 'login'" class="block">
            <span class="mb-1.5 block text-fine text-weak">验证码</span>
            <div class="flex items-center gap-2">
              <AppInput
                v-model="code"
                width="100%"
                variant="field"
                autocomplete="one-time-code"
                placeholder="6 位数字"
              />
              <AppButton
                variant="secondary"
                :disabled="busy || cooldown > 0"
                @click="sendCode"
              >
                {{ cooldown > 0 ? `${cooldown}s` : "获取验证码" }}
              </AppButton>
            </div>
          </label>

          <label class="block">
            <span class="mb-1.5 block text-fine text-weak">
              {{ mode === "reset" ? "新密码" : "密码" }}
            </span>
            <AppInput
              v-model="password"
              width="100%"
              variant="field"
              type="password"
              :autocomplete="mode === 'login' ? 'current-password' : 'new-password'"
              placeholder="至少 8 位"
            />
          </label>

          <p
            v-if="hint"
            class="rounded-sm bg-primary-soft px-3 py-2 text-fine text-primary"
          >
            {{ hint }}
          </p>
          <p
            v-if="error"
            class="rounded-sm bg-danger-soft px-3 py-2 text-fine text-danger"
          >
            {{ error }}
          </p>

          <AppButton class="w-full" type="submit" :disabled="busy">
            {{ busy ? "处理中…" : submitLabel }}
          </AppButton>
        </form>

        <div class="mt-5 flex items-center justify-between text-fine">
          <button
            v-if="mode !== 'reset'"
            type="button"
            class="text-weak hover:text-primary"
            @click="switchMode('reset')"
          >
            忘记密码
          </button>
          <button
            v-if="mode === 'reset'"
            type="button"
            class="text-weak hover:text-primary"
            @click="switchMode('login')"
          >
            返回登录
          </button>
          <span class="text-faint">桌面端无需登录</span>
        </div>
      </section>

      <p class="mt-6 text-center text-fine leading-relaxed text-weak">
        业务数据默认只存本机浏览器（SQLite + OPFS），<br />
        云端仅在你主动上传时保存文件。
      </p>
    </div>
  </div>
</template>
