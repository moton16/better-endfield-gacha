import path from "node:path";
import { createBackup } from "../../core/io/importer.js";
import {
  AVATAR_BODY_LIMIT,
  handleDeleteAccount,
  handleListAccounts,
  handleSetAccountAvatar,
} from "../../core/routes/accounts.js";
import type { Router } from "../http.js";
import type { AppDeps } from "../index.js";

export function register(router: Router, deps: AppDeps): void {
  router.get("/api/accounts", () => handleListAccounts(deps.store));

  router.add("PUT", "/api/accounts/:key/avatar", async (c) => {
    const body = await c.json<{ avatar?: unknown }>(AVATAR_BODY_LIMIT);
    return handleSetAccountAvatar({ store: deps.store }, c.params.key!, body);
  });

  router.delete("/api/accounts/:key", (c) =>
    handleDeleteAccount(
      {
        store: deps.store,
        jobs: deps.jobs,
        createBackup: () =>
          deps.dataDir !== ":memory:" ? path.basename(createBackup(deps.store, deps.dataDir)) : undefined,
      },
      c.params.key!,
    ),
  );
}
