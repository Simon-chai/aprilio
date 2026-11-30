import { createRouter, createWebHashHistory } from "vue-router";
import { isLoggedIn } from "../lib/auth/store";
import { requiresLogin } from "../lib/runtime";
import AccountView from "../views/AccountView.vue";
import HomeView from "../views/HomeView.vue";
import LoginView from "../views/LoginView.vue";
import ClassesView from "../views/ClassesView.vue";
import ClassDetailView from "../views/ClassDetailView.vue";
import PhotosView from "../views/PhotosView.vue";
import RecycleBinView from "../views/RecycleBinView.vue";
import MyTimetableView from "../views/MyTimetableView.vue";
import ClassroomView from "../views/ClassroomView.vue";
import SettingsView from "../views/SettingsView.vue";
import SettingsHubView from "../views/SettingsHubView.vue";
import StudentDetailView from "../views/StudentDetailView.vue";
import ProfileView from "../views/ProfileView.vue";
import PromptsView from "../views/PromptsView.vue";

// 桌面端用 hash 模式，避免打包后刷新路由 404
export const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    // Web 入口的唯一公开路由：未登录时所有页面都重定向到这里
    { path: "/login", name: "login", component: LoginView },
    // 首页 = 教师个性展示 + 唯一业务入口，全宽无侧边栏
    { path: "/", redirect: "/home" },
    { path: "/home", name: "home", component: HomeView },
    { path: "/classes", name: "classes", component: ClassesView },
    {
      path: "/classes/:name",
      name: "class-detail",
      component: ClassDetailView,
      props: true,
    },
    {
      path: "/students/:id",
      name: "student-detail",
      component: StudentDetailView,
      // 组件内用 useRoute() 取 id，且为多根节点，props: true 会产生透传告警
    },
    { path: "/photos", name: "photos", component: PhotosView },
    { path: "/timetable", name: "timetable", component: MyTimetableView },
    // 课堂模式：全屏沉浸（无侧边栏，同首页口径）；query.session 可直达指定会话
    { path: "/classroom", name: "classroom", component: ClassroomView },
    { path: "/recycle-bin", name: "recycle-bin", component: RecycleBinView },
    { path: "/profile", name: "profile", component: ProfileView },
    // 提示词管理：按分组统一调整各 AI 功能的系统提示词
    { path: "/prompts", name: "prompts", component: PromptsView },
    { path: "/settings", name: "settings", component: SettingsView },
    // 账号与云端：可选登录 + 一键上传（桌面端不登录也能正常使用）
    { path: "/account", name: "account", component: AccountView },
    // 设置中心：配置类页面的枢纽（方案 B 双世界），侧栏在教学世界只留此一个配置入口
    { path: "/settings-center", name: "settings-center", component: SettingsHubView },
  ],
});

/**
 * Web 入口门禁：只有正式 Web 构建才要求登录。
 * 桌面安装包与浏览器演示态（npm run dev）保持原有免登录体验。
 */
router.beforeEach((to) => {
  if (!requiresLogin()) {
    // 桌面端/演示态不强制登录，但允许主动进登录页（登录后才有一键上传）
    return true;
  }

  if (to.name === "login") {
    return isLoggedIn.value ? { name: "home" } : true;
  }

  if (!isLoggedIn.value) {
    return { name: "login", query: { redirect: to.fullPath } };
  }

  return true;
});
