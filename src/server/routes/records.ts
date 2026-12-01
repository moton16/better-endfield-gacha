import { handleAccountRecords } from "../../core/routes/accounts.js";
import type { Router } from "../http.js";
import type { AppDeps } from "../index.js";

export function register(router: Router, deps: AppDeps): void {
  router.get("/api/accounts/:key/records", (c) =>
    handleAccountRecords(deps.store, c.params.key!, c.url.searchParams),
  );
}
