import { parsePrefsPatch, PrefsError } from "../../core/prefs.js";
import { HttpError, type Router } from "../http.js";
import type { AppDeps } from "../index.js";

/** 界面偏好：桌面随机端口导致 localStorage 跨重启失效，故落库到 meta.ui_prefs */
export function register(router: Router, deps: AppDeps): void {
  router.get("/api/prefs", () => deps.store.getPrefs());

  router.add("PUT", "/api/prefs", async (c) => {
    const body = await c.json();
    try {
      return deps.store.setPrefs(parsePrefsPatch(body));
    } catch (err) {
      if (err instanceof PrefsError) throw new HttpError(400, err.message, "bad_request");
      throw err;
    }
  });
}
