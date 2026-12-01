import { maskKey } from "../../core/mask.js";
import { scrubUrl } from "../../core/redact.js";
import { CHANNEL_NAMES, syncFromCache } from "../../core/route-a.js";
import { handleStartSync } from "../../core/routes/sync.js";
import type { SyncSummary, SyncSummaryItem } from "../../core/routes/types.js";
import type { Router } from "../http.js";
import type { AppDeps } from "../index.js";
import { createServerVaultAdapter } from "./passport.js";

export type { SyncSummary, SyncSummaryItem };

export function register(router: Router, deps: AppDeps): void {
  const vault = createServerVaultAdapter(deps);

  router.post("/api/sync", async (c) => {
    const body = await c.json<{ mode?: unknown; channel?: unknown; vaultId?: unknown }>();
    return handleStartSync(
      {
        store: deps.store,
        vault,
        jobs: deps.jobs,
        allowCacheMode: true,
        fetch: deps.fetch,
        sleep: deps.sleep,
        runCacheSync: async ({ channel, onProgress }) => {
          const res = await syncFromCache({
            store: deps.store,
            dataDir: deps.dataDir,
            ...deps.cacheDiscover,
            filter: channel ? { channel } : {},
            fetch: deps.fetch,
            sleep: deps.sleep,
            onProgress,
          });
          return {
            items: [
              {
                channelName: res.account.channelName || CHANNEL_NAMES[res.account.channelMasterId] || "",
                maskedKey: maskKey(res.account.accountKey, false),
                ok: res.report.ok,
                feeds: res.report.feeds.map((f) => ({
                  label: f.label,
                  fetched: f.fetched,
                  added: f.added,
                  status: f.status,
                  ...(f.error ? { error: scrubUrl(f.error) } : {}),
                })),
                warnings: res.report.warnings.map((w) => scrubUrl(w)),
              },
            ],
          };
        },
      },
      body,
    );
  });
}
