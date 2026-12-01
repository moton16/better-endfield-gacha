import { handleGetJob } from "../../core/routes/jobs.js";
import type { Router } from "../http.js";
import type { AppDeps } from "../index.js";

export function register(router: Router, deps: AppDeps): void {
  router.get("/api/jobs/:id", (c) => handleGetJob(deps.jobs, c.params.id!));
}
