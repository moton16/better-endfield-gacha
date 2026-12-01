import { ExportImageError, exportImagePartName, validateExportImages } from "../export-image.js";
import { toCsv } from "../io/csv.js";
import { looksLikeLcx, parseLcx, readLcxMeta, resolveLcxAccount, type PoolMapEntry } from "../io/lcx.js";
import { planImport, type ImportPlan } from "../io/plan.js";
import { parseV1 } from "../io/v1.js";
import { ImportError } from "../io/validate.js";
import { maskKey } from "../mask.js";
import type { GachaStoreLike } from "../storage/types.js";
import type { AccountRow, PoolInfo, RecordType, RerunCount } from "../types.js";
import {
  ApiRouteError,
  formatStamp,
  utf8ByteLength,
  type BackupAdapter,
  type BackupListResult,
  type BackupPlanLike,
  type ImportPlanSummary,
  type ImportResult,
  type MobileSnapshotLike,
} from "./types.js";

export const IMPORT_BODY_LIMIT = 60 * 1024 * 1024;

export interface ImportBody {
  text?: unknown;
  format?: unknown;
  account?: unknown;
  poolMap?: unknown;
  apply?: unknown;
  createAccount?: unknown;
}

export function validatePoolMap(raw: unknown): Record<string, PoolMapEntry> {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw new ApiRouteError(400, "bad_pool_map", "poolMap 必须是对象映射");
  }
  const out: Record<string, PoolMapEntry> = {};
  for (const [poolName, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!v || typeof v !== "object" || Array.isArray(v)) {
      throw new ApiRouteError(400, "bad_pool_map", `poolMap["${poolName}"] 必须是对象`);
    }
    const entry = v as Record<string, unknown>;
    if (typeof entry.feed !== "string" || typeof entry.poolId !== "string" || typeof entry.poolType !== "string") {
      throw new ApiRouteError(400, "bad_pool_map", `poolMap["${poolName}"] 必须包含字符串字段 feed/poolId/poolType`);
    }
    out[poolName] = { feed: entry.feed, poolId: entry.poolId, poolType: entry.poolType };
  }
  return out;
}

export function detectImportFormat(text: string): "v1" | "lcx" {
  const clean = text.startsWith("\uFEFF") ? text.slice(1) : text;
  let doc: unknown;
  try {
    doc = JSON.parse(clean);
  } catch {
    throw new ImportError("导入文件不是合法 JSON");
  }
  if (
    doc &&
    typeof doc === "object" &&
    !Array.isArray(doc) &&
    (doc as Record<string, unknown>).format === "better-endfield-gacha/v1"
  ) {
    return "v1";
  }
  if (looksLikeLcx(doc)) return "lcx";
  throw new ImportError("无法识别导入格式（支持 better-endfield-gacha/v1 与离愁轩 JSON）");
}

function summarizePlan(plan: ImportPlan): ImportPlanSummary {
  return {
    maskedKey: maskKey(plan.accountKey, false),
    total: plan.total,
    added: plan.newRecords.length,
    duplicates: plan.duplicates,
    conflicts: plan.conflicts.length,
    skipped: plan.skipped.length,
  };
}

export function buildExportDocument(
  store: GachaStoreLike,
  opts: { format: "json" | "csv"; account?: string; includeGifts: boolean },
): { text: string; mime: string; bytes: number; records: number; accounts: number } {
  const list = opts.account
    ? (() => {
        const acc = store.getAccount(opts.account);
        if (!acc) throw new ApiRouteError(404, "not_found", "账号不存在");
        return [acc];
      })()
    : store.listAccounts();

  if (opts.format === "csv") {
    const records = list.flatMap((a) => store.getRecords(a.accountKey));
    const text = toCsv(records, { includeGifts: opts.includeGifts });
    const n = records.filter((r) => opts.includeGifts || r.kind === "draw").length;
    return {
      text,
      mime: "text/csv; charset=utf-8",
      bytes: utf8ByteLength(text),
      records: n,
      accounts: list.length,
    };
  }

  let n = 0;
  const doc = {
    format: "better-endfield-gacha/v1",
    exportedAt: new Date().toISOString(),
    accounts: list.map((a) => {
      const recs = store.getRecords(a.accountKey);
      const kept = opts.includeGifts ? recs : recs.filter((r) => r.kind === "draw");
      n += kept.length;
      return { ...a, records: kept };
    }),
  };
  const text = JSON.stringify(doc, null, 2);
  return {
    text,
    mime: "application/json; charset=utf-8",
    bytes: utf8ByteLength(text),
    records: n,
    accounts: list.length,
  };
}

export async function handleExportSave(
  deps: {
    store: GachaStoreLike;
    assertReady?: () => void;
    writeExport: (doc: {
      filenameBase: string;
      format: "json" | "csv";
      mime: string;
      text: string;
      bytes: number;
    }) => Promise<{ file: string; dir: string }> | { file: string; dir: string };
  },
  body: { format?: unknown; account?: unknown; includeGifts?: unknown },
): Promise<{ file: string; dir: string; bytes: number; accounts: number; records: number }> {
  deps.assertReady?.();
  const fmt = body.format;
  if (fmt !== "json" && fmt !== "csv") {
    throw new ApiRouteError(400, "bad_request", "不支持的导出格式（可选 json|csv）");
  }
  if (body.account !== undefined && body.account !== "" && typeof body.account !== "string") {
    throw new ApiRouteError(400, "bad_request", "account 必须是字符串");
  }
  const includeGifts = fmt === "csv" ? body.includeGifts === true : body.includeGifts !== false;
  const out = buildExportDocument(deps.store, {
    format: fmt,
    account: typeof body.account === "string" && body.account ? body.account : undefined,
    includeGifts,
  });
  const saved = await deps.writeExport({
    filenameBase: `beg-export-${formatStamp()}`,
    format: fmt,
    mime: out.mime,
    text: out.text,
    bytes: out.bytes,
  });
  return {
    file: saved.file,
    dir: saved.dir,
    bytes: out.bytes,
    accounts: out.accounts,
    records: out.records,
  };
}

export async function handleExportImage(
  deps: {
    assertReady?: () => void;
    writeImages: (opts: {
      baseName: string;
      images: string[];
      partNames: string[];
    }) => Promise<{ dir: string; files: string[]; bytes: number }> | { dir: string; files: string[]; bytes: number };
  },
  body: { images?: unknown },
): Promise<{ dir: string; files: string[]; count: number; bytes: number }> {
  deps.assertReady?.();
  let images: string[];
  try {
    images = validateExportImages(body.images);
  } catch (err) {
    if (err instanceof ExportImageError) {
      throw new ApiRouteError(400, "bad_request", err.message);
    }
    throw err;
  }
  const baseName = `beg-share-${formatStamp()}`;
  const partNames = images.map((_, i) => exportImagePartName(i, images.length, baseName));
  const saved = await deps.writeImages({ baseName, images, partNames });
  return {
    dir: saved.dir,
    files: saved.files,
    count: saved.files.length,
    bytes: saved.bytes,
  };
}

export async function handleImport(
  deps: {
    store: GachaStoreLike;
    assertCanApply?: () => void;
    persistV1: (plans: Array<{ account: AccountRow; plan: ImportPlan }>) => Promise<string | undefined> | string | undefined;
    persistLcx: (account: AccountRow, plan: ImportPlan) => Promise<string | undefined> | string | undefined;
  },
  body: ImportBody,
): Promise<ImportResult> {
  if (typeof body.text !== "string" || !body.text.trim()) {
    throw new ApiRouteError(400, "bad_request", "缺少导入内容 text");
  }

  const rawFormat = body.format ?? "auto";
  if (rawFormat !== "auto" && rawFormat !== "v1" && rawFormat !== "lcx") {
    throw new ApiRouteError(400, "bad_request", "format 仅支持 auto|v1|lcx");
  }

  let targetAccount: string | undefined;
  if (body.account !== undefined && body.account !== "") {
    if (typeof body.account !== "string") {
      throw new ApiRouteError(400, "bad_request", "account 必须是字符串");
    }
    targetAccount = body.account;
  }

  const poolMap = validatePoolMap(body.poolMap);
  const apply = body.apply === true;
  if (apply) {
    deps.assertCanApply?.();
  }

  let format: "v1" | "lcx";
  try {
    format = rawFormat === "auto" ? detectImportFormat(body.text) : rawFormat;
  } catch (err) {
    throw new ApiRouteError(400, "bad_import", err instanceof Error ? err.message : String(err));
  }

  if (format === "v1") {
    let parsed;
    try {
      parsed = parseV1(body.text);
    } catch (err) {
      if (err instanceof ImportError) {
        throw new ApiRouteError(400, "bad_import", err.message);
      }
      throw err;
    }

    const selected = targetAccount ? parsed.filter((p) => p.account.accountKey === targetAccount) : parsed;
    if (targetAccount && selected.length === 0) {
      throw new ApiRouteError(404, "not_found", "导入文件中不包含指定账号");
    }

    const plans = selected.map((p) => ({
      account: p.account,
      plan: planImport(deps.store, p.account, p.records, p.skipped),
    }));

    let backupFile: string | undefined;
    if (apply) {
      backupFile = await deps.persistV1(plans);
    }

    return {
      plans: plans.map(({ plan }) => summarizePlan(plan)),
      warnings: [],
      unresolvedPools: [],
      applied: apply,
      ...(backupFile ? { backup: backupFile } : {}),
    };
  }

  // format === "lcx"
  let account: AccountRow;
  let createdAccount = false;
  if (targetAccount) {
    const found = deps.store.getAccount(targetAccount);
    if (!found) {
      throw new ApiRouteError(404, "not_found", "本地不存在指定账号");
    }
    account = found;
  } else if (body.createAccount === true) {
    try {
      const r = resolveLcxAccount(readLcxMeta(body.text), deps.store.listAccounts());
      account = r.account;
      createdAccount = !r.matched;
    } catch (err) {
      if (err instanceof ImportError) {
        throw new ApiRouteError(400, "bad_import", err.message);
      }
      throw err;
    }
  } else {
    throw new ApiRouteError(
      400,
      "bad_request",
      "离愁轩导入必须指定目标账号 account（或传 createAccount: true 按文件 UID 自动匹配/新建）",
    );
  }

  let lcxRes;
  try {
    lcxRes = parseLcx(body.text, {
      localRecords: deps.store.getRecords(account.accountKey),
      poolMap,
    });
  } catch (err) {
    if (err instanceof ImportError) {
      throw new ApiRouteError(400, "bad_import", err.message);
    }
    throw err;
  }

  const plan = planImport(deps.store, account, lcxRes.records, [], { allowTruncatedMs: true });
  let backupFile: string | undefined;
  if (apply) {
    backupFile = await deps.persistLcx(account, plan);
  }

  const warnings = [...lcxRes.warnings];
  if (createdAccount) {
    warnings.unshift(
      "本地没有对应账号，将按离愁轩文件内的 UID 新建独立账号；之后用官方方式同步的账号会是另一个账号。如要合并到官方账号，请先同步一次官方账号，再把离愁轩文件导入到该账号。",
    );
  }
  if (plan.truncatedMsDuplicates > 0) {
    warnings.push(
      `其中 ${plan.truncatedMsDuplicates} 条重复记录仅毫秒位因离愁轩导出截断为 000，已按同一秒归入重复并保留本地精确记录`,
    );
  }

  return {
    plans: [summarizePlan(plan)],
    warnings,
    unresolvedPools: lcxRes.unresolvedPools,
    applied: apply,
    createdAccount,
    ...(backupFile ? { backup: backupFile } : {}),
  };
}

export interface SnapshotRestorePlan extends BackupPlanLike {
  pools: PoolInfo[];
  avatars: Array<{ accountKey: string; avatar: string }>;
  reruns: Array<{ accountKey: string; type: RecordType; counts: RerunCount[] }>;
}

/** 与 `core/io/restore.ts` 等价的零 Node 快照合并恢复规划（仅补回本地缺失的账号/记录/卡池/头像/重构计数）。 */
export function planSnapshotRestore(store: GachaStoreLike, snap: MobileSnapshotLike): SnapshotRestorePlan {
  const byAcc = new Map<string, typeof snap.records>();
  for (const r of snap.records) {
    let list = byAcc.get(r.accountKey);
    if (!list) {
      list = [];
      byAcc.set(r.accountKey, list);
    }
    list.push(r);
  }

  const accounts = snap.accounts.map((account) => {
    const recs = (byAcc.get(account.accountKey) ?? []).map(({ accountKey: _ak, ...rest }) => rest);
    return { account, plan: planImport(store, account, recs) };
  });

  const pools = snap.pools.filter((p) => store.getPool(p.poolId) === null);
  const avatars = snap.avatars.filter((a) => a.avatar !== "" && store.getAccountAvatar(a.accountKey) === "");
  const reruns = snap.rerunCounts.filter(
    (rc) => rc.counts.length > 0 && store.getRerunCounts(rc.accountKey, rc.type).length === 0,
  );

  return { accounts, pools, avatars, reruns };
}

export function applySnapshotRestore(store: GachaStoreLike, plan: SnapshotRestorePlan): number {
  let added = 0;
  for (const { account, plan: p } of plan.accounts) {
    if (!p.accountExists) store.upsertAccount(account);
    added += store.insertRecords(account.accountKey, p.newRecords);
  }
  for (const pool of plan.pools) store.upsertPool(pool);
  for (const r of plan.reruns) store.replaceRerunCounts(r.accountKey, r.type, r.counts);
  for (const a of plan.avatars) store.setAccountAvatar(a.accountKey, a.avatar);
  return added;
}

export function handleListBackups(adapter: BackupAdapter): Promise<BackupListResult> | BackupListResult {
  return adapter.listBackups();
}

export async function handleCreateBackup(adapter: BackupAdapter): Promise<{ file: string }> {
  return { file: await adapter.createBackup() };
}

export async function handleBackupRestore<P extends BackupPlanLike>(
  adapter: BackupAdapter<P>,
  body: { file?: unknown; apply?: unknown },
): Promise<ImportResult> {
  if (typeof body.file !== "string" || !body.file) {
    throw new ApiRouteError(400, "bad_request", "缺少备份文件名 file");
  }
  const apply = body.apply === true;

  let plan: P;
  try {
    plan = await adapter.planRestore(body.file);
  } catch (err) {
    if (err instanceof ImportError) {
      throw new ApiRouteError(400, "bad_backup", err.message);
    }
    throw err;
  }

  let backupFile: string | undefined;
  if (apply) {
    backupFile = (await adapter.applyRestore(plan)).backup;
  }

  return {
    plans: plan.accounts.map(({ plan: p }) => summarizePlan(p)),
    warnings: plan.accounts.length === 0 ? ["该备份中没有任何账号"] : [],
    unresolvedPools: [],
    applied: apply,
    ...(backupFile ? { backup: backupFile } : {}),
  };
}
