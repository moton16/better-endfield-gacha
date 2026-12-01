import type { Provider } from "../auth/passport.js";
import type { ImportPlan } from "../io/plan.js";
import type { AccountRow, GachaRecord, PoolInfo, RecordType, RerunCount } from "../types.js";

/** 跨端共享路由错误（Server 映射为 HttpError / HTTP JSON，Mobile 映射为 ApiError）。 */
export class ApiRouteError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "ApiRouteError";
  }
}

export interface SyncSummaryFeed {
  label: string;
  fetched: number;
  added: number;
  status: "ok" | "skipped" | "error";
  error?: string;
}

export interface SyncSummaryItem {
  channelName: string;
  maskedKey: string;
  ok: boolean;
  feeds: SyncSummaryFeed[];
  warnings: string[];
  error?: string;
}

export interface SyncSummary {
  items: SyncSummaryItem[];
}

export interface PassportBindingSummary {
  channelName: string;
  channelMasterId: string;
  roleCount: number;
  isDefault: boolean;
  uidFingerprint: string;
}

export interface VaultEntryMeta {
  id: string;
  provider: Provider;
  label: string;
  createdAt: number;
}

/** 通行证保险库适配器（兼容桌面同步 Vault 与移动端异步 MobileVault）。 */
export interface VaultAdapter {
  canSave(): boolean;
  save(id: string, provider: Provider, token: string, label: string): Promise<void> | void;
  list(): Promise<VaultEntryMeta[]> | VaultEntryMeta[];
  load(id: string): Promise<{ provider: Provider; token: string } | null> | { provider: Provider; token: string } | null;
  clear(): Promise<number> | number;
}

export interface ImportPlanSummary {
  maskedKey: string;
  total: number;
  added: number;
  duplicates: number;
  conflicts: number;
  skipped: number;
}

export interface ImportResult {
  plans: ImportPlanSummary[];
  warnings: string[];
  unresolvedPools: string[];
  applied: boolean;
  backup?: string;
  createdAccount?: boolean;
}

export interface BackupFileItem {
  file: string;
  size: number;
  mtime: number;
}

export interface BackupListResult {
  dir: string;
  files: BackupFileItem[];
}

export interface BackupPlanLike {
  accounts: Array<{ account: AccountRow; plan: ImportPlan }>;
}

export interface BackupAdapter<P extends BackupPlanLike = BackupPlanLike> {
  listBackups(): Promise<BackupListResult> | BackupListResult;
  createBackup(): Promise<string> | string;
  planRestore(file: string): Promise<P> | P;
  applyRestore(plan: P): Promise<{ backup: string }> | { backup: string };
}

export interface MobileSnapshotLike {
  version: 1;
  accounts: AccountRow[];
  records: Array<GachaRecord & { accountKey: string }>;
  pools: PoolInfo[];
  rerunCounts: Array<{ accountKey: string; type: RecordType; counts: RerunCount[] }>;
  avatars: Array<{ accountKey: string; avatar: string }>;
}

const textEncoder = new TextEncoder();

/** 零 Node 依赖的 UTF-8 字节长度计算。 */
export function utf8ByteLength(text: string): number {
  return textEncoder.encode(text).length;
}

/** 生成 `YYYYMMDD-HHmmss` 时间戳文件名片段。 */
export function formatStamp(now = new Date()): string {
  const raw = now.toISOString().replace(/[-:T]/g, "").slice(0, 14);
  return `${raw.slice(0, 8)}-${raw.slice(8, 14)}`;
}
