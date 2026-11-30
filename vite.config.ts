import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
import tailwindcss from "@tailwindcss/vite";

// @ts-expect-error process is a nodejs global
const host = process.env.TAURI_DEV_HOST;

// https://vite.dev/config/
export default defineConfig(async ({ mode }) => {
  // `--mode web` = 正式 Web 入口构建（桌面安装包与浏览器演示态都不走这条）
  const isWebTarget = mode === "web";
  const webSqliteStub = fileURLToPath(
    new URL("./src/lib/db/web-sqlite.stub.ts", import.meta.url)
  );

  return {
    plugins: [vue(), tailwindcss()],

    resolve: {
      // 桌面/演示构建把 sql.js 通道换成 stub：wasm 约 1.2MB，不能进安装包。
      // 只有 web 构建保留真实实现。
      alias: isWebTarget ? [] : [{ find: "./web-sqlite", replacement: webSqliteStub }],
    },

    build: {
      // Web 产物单独输出，避免与 Tauri 的 dist（frontendDist）互相覆盖
      outDir: isWebTarget ? "dist-web" : "dist",
    },

    // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
    //
    // 1. prevent Vite from obscuring rust errors
    clearScreen: false,
    // 2. tauri expects a fixed port, fail if that port is not available
    // 本项目专属端口 5180（避开 5173 等其他项目常用端口），改了要同步 src-tauri/tauri.conf.json 的 devUrl
    server: {
      port: 5180,
      strictPort: true,
      host: host || false,
      hmr: host
        ? {
            protocol: "ws",
            host,
            port: 5181,
          }
        : undefined,
      watch: {
        // 3. tell Vite to ignore watching `src-tauri`
        ignored: ["**/src-tauri/**"],
      },
    },
  };
});
