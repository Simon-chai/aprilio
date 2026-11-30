<script setup lang="ts">
/**
 * 账号与云端：桌面端可选登录 + 一键上传，Web 端是账号中心。
 * 不登录不影响任何本地功能（桌面端体验保持原样）。
 */
import { computed, onMounted, ref } from "vue";
import { useRouter } from "vue-router";
import AppButton from "../components/ui/AppButton.vue";
import AppIcon from "../components/ui/AppIcon.vue";
import { authApi } from "../lib/auth/client";
import { authStore, clearSession } from "../lib/auth/store";
import { errorMessage } from "../lib/error-message";
import { syncStatus, uploadAllToCloud, type SyncStatus } from "../lib/sync";
import { isWebBuild } from "../lib/runtime";

const router = useRouter();

const session = computed(() => authStore.session);
const status = ref<SyncStatus | null>(null);
const busy = ref(false);
const message = ref("");
const failure = ref("");

onMounted(() => {
  void refresh();
});

async function refresh() {
  if (!session.value) {
    status.value = null;
    return;
  }
  status.value = await syncStatus().catch(() => null);
}

async function upload() {
  if (busy.value) return;
  busy.value = true;
  message.value = "";
  failure.value = "";
  try {
    const summary = await uploadAllToCloud();
    const failedPart = summary.failed.length ? `，${summary.failed.length} 个失败已入重试队列` : "";
    message.value = `已上传 ${summary.uploaded} / ${summary.total} 个文件${failedPart}`;
    await refresh();
  } catch (err) {
    failure.value = errorMessage(err);
  } finally {
    busy.value = false;
  }
}

async function logout() {
  const token = session.value?.sessionToken;
  if (token) {
    // 服务端撤销失败也照常本地登出，避免用户被卡住
    await authApi.logout(token).catch(() => undefined);
  }
  clearSession();
  status.value = null;
  await router.replace({ name: "home" });
}
</script>

<template>
  <header
    class="flex h-[52px] shrink-0 items-center justify-between border-b border-hairline bg-parchment px-8"
  >
    <h1 class="text-tagline font-semibold text-ink">账号与云端</h1>
  </header>

  <div class="scroll-thin flex-1 overflow-y-auto p-8">
    <div class="max-w-[720px] space-y-4">
      <p class="text-caption text-weak">
        业务数据始终保存在本机。云端只存你主动上传的文件；不登录也不影响任何本地功能。
      </p>

      <!-- 未登录 -->
      <section v-if="!session" class="rounded-lg border border-hairline bg-canvas p-6">
        <h2 class="text-body font-semibold text-ink">尚未登录</h2>
        <p class="mt-2 text-caption leading-relaxed text-weak">
          {{ isWebBuild()
            ? "Web 入口需要登录后使用；账号服务由你自己部署，浏览器不会保存任何第三方密钥。"
            : "登录后可以把本机照片等文件一键备份到云端，换设备时也能取回。" }}
        </p>
        <AppButton class="mt-4" @click="router.push({ name: 'login' })">去登录</AppButton>
      </section>

      <!-- 已登录 -->
      <template v-else>
        <section class="rounded-lg border border-hairline bg-canvas p-6">
          <div class="flex items-start justify-between gap-4">
            <div>
              <h2 class="text-body font-semibold text-ink">已登录</h2>
              <p class="mt-1.5 text-caption text-muted">{{ session.user.email }}</p>
              <p class="mt-1 text-fine text-faint">账号 ID：{{ session.user.public_id }}</p>
            </div>
            <AppButton variant="secondary" @click="logout">退出登录</AppButton>
          </div>
        </section>

        <section class="rounded-lg border border-hairline bg-canvas p-6">
          <h2 class="text-body font-semibold text-ink">一键上传到云端</h2>
          <p class="mt-2 text-caption leading-relaxed text-weak">
            把本机照片上传到当前账号的云端空间。同内容重复上传会被服务端去重，
            失败的文件留在本机重试队列，不会中断其它文件。
          </p>

          <dl class="mt-4 grid grid-cols-2 gap-3 text-caption">
            <div class="rounded-sm bg-pearl px-4 py-3">
              <dt class="text-fine text-weak">上次上传</dt>
              <dd class="mt-1 text-muted">
                {{ status?.lastUploadAt ? status.lastUploadAt.replace("T", " ").slice(0, 19) : "从未上传" }}
              </dd>
            </div>
            <div class="rounded-sm bg-pearl px-4 py-3">
              <dt class="text-fine text-weak">待重试</dt>
              <dd class="mt-1 text-muted">{{ status?.pending ?? 0 }} 个文件</dd>
            </div>
          </dl>

          <p v-if="message" class="mt-4 rounded-sm bg-primary-soft px-3 py-2 text-fine text-primary">
            {{ message }}
          </p>
          <p v-if="failure" class="mt-4 rounded-sm bg-danger-soft px-3 py-2 text-fine text-danger">
            {{ failure }}
          </p>

          <AppButton class="mt-4" :disabled="busy" @click="upload">
            <AppIcon name="person" :size="14" />
            {{ busy ? "上传中…" : "一键上传" }}
          </AppButton>
        </section>
      </template>
    </div>
  </div>
</template>
