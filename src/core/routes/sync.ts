import { maskKey } from "../mask.js";
import { scrubUrl } from "../redact.js";
import { syncFromPassport } from "../route-b.js";
import type { GachaStoreLike } from "../storage/types.js";
import { CHANNEL_NAMES } from "../types.js";
import type { JobManager } from "./jobs.js";
import { ApiRouteError, type SyncSummary, type SyncSummaryItem, type VaultAdapter } from "./types.js";

export interface SyncRouteDeps {
  store: GachaStoreLike;
  vault: VaultAdapter;
  jobs: JobManager;
  allowCacheMode: boolean;
  runCacheSync?: (opts: { channel?: string; onProgress: (msg: string) => void }) => Promise<SyncSummary>;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  onFlush?: () => Promise<void> | void;
}

export async function handleStartSync(
  deps: SyncRouteDeps,
  body: { mode?: unknown; channel?: unknown; vaultId?: unknown },
): Promise<{ jobId: string }> {
  if (body.mode !== "cache" && body.mode !== "passport") {
    throw new ApiRouteError(400, "bad_request", "mode 必须是 cache 或 passport");
  }
  if (body.mode === "cache" && (!deps.allowCacheMode || !deps.runCacheSync)) {
    throw new ApiRouteError(400, "bad_request", "移动端仅支持鹰角通行证（路线 B）同步");
  }

  let channel: string | undefined;
  if (body.channel !== undefined && body.channel !== "") {
    if (body.channel !== "1" && body.channel !== "2") {
      throw new ApiRouteError(400, "bad_request", "channel 仅支持 1（官服）或 2（B服）");
    }
    channel = body.channel;
  }

  let vaultId: string | undefined;
  if (body.vaultId !== undefined && body.vaultId !== "") {
    if (typeof body.vaultId !== "string") {
      throw new ApiRouteError(400, "bad_request", "vaultId 必须是字符串");
    }
    vaultId = body.vaultId;
  }

  if (deps.jobs.hasRunning("sync")) {
    throw new ApiRouteError(409, "conflict", "已有同步任务正在运行");
  }

  const mode = body.mode;
  if (mode === "passport") {
    const metas = await deps.vault.list();
    if (vaultId) {
      if (!metas.some((m) => m.id === vaultId)) {
        throw new ApiRouteError(404, "not_found", `未找到 vaultId=${vaultId} 的通行证会话`);
      }
    } else if (metas.length === 0) {
      throw new ApiRouteError(400, "no_vault", "本地尚未保存通行证会话，请先登录并保存");
    }
  }

  const job = deps.jobs.start("sync", async (log): Promise<SyncSummary> => {
    if (mode === "cache") {
      const res = await deps.runCacheSync!({ channel, onProgress: log });
      await deps.onFlush?.();
      return res;
    }

    const metas = (await deps.vault.list()).filter((m) => !vaultId || m.id === vaultId);
    const summaryItems: SyncSummaryItem[] = [];
    for (const m of metas) {
      const entry = await deps.vault.load(m.id);
      if (!entry) continue;
      const items = await syncFromPassport({
        store: deps.store,
        hytoken: entry.token,
        provider: entry.provider,
        channel,
        fetch: deps.fetch,
        sleep: deps.sleep,
        onProgress: log,
      });
      for (const it of items) {
        const skippedNoRole = !it.error && !it.account && !it.report;
        summaryItems.push({
          channelName:
            it.account?.channelName ||
            it.binding.channelName ||
            CHANNEL_NAMES[it.binding.channelMasterId] ||
            "",
          maskedKey: it.account
            ? maskKey(it.account.accountKey, false)
            : skippedNoRole
              ? "已跳过（无角色）"
              : `cn_${it.binding.channelMasterId || "?"}_#unknown`,
          ok: !it.error && (it.report ? it.report.ok : true),
          feeds: (it.report?.feeds ?? []).map((f) => ({
            label: f.label,
            fetched: f.fetched,
            added: f.added,
            status: f.status,
            ...(f.error ? { error: scrubUrl(f.error) } : {}),
          })),
          warnings: [...it.warnings, ...(it.report?.warnings ?? [])].map((w) => scrubUrl(w)),
          ...(it.error ? { error: scrubUrl(it.error) } : {}),
        });
      }
    }
    await deps.onFlush?.();
    return { items: summaryItems };
  });

  return { jobId: job.id };
}
