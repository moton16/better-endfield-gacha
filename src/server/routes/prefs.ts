import { handleGetPrefs, handlePutPrefs } from "../../core/routes/accounts.js";
import type { Router } from "../http.js";
import type { AppDeps } from "../index.js";

/** 界面偏好：桌面随机端口导致 localStorage 跨重启失效，故落库到 meta.ui_prefs */
export function register(router: Router, deps: AppDeps): void {
  router.get("/api/prefs", () => handleGetPrefs(deps.store));

  router.add("PUT", "/api/prefs", async (c) => {
    const body = await c.json();
    return handlePutPrefs(deps.store, body);
  });
}
