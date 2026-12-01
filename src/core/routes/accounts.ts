import { parseRangeQuery, type AnalysisRange } from "../analysis/range.js";
import { maskKey } from "../mask.js";
import { parsePrefsPatch, PrefsError, type UserPrefs } from "../prefs.js";
import type { GachaStoreLike } from "../storage/types.js";
import type { GachaRecord, RecordType } from "../types.js";
import type { JobManager } from "./jobs.js";
import { ApiRouteError, utf8ByteLength } from "./types.js";

export const MAX_AVATAR_BYTES = 64 * 1024;
/** 预留 JSON 包装字节，确保 64 KB DataURL 能完整解析后再精确返回 400 bad_avatar */
export const AVATAR_BODY_LIMIT = 128 * 1024;
const AVATAR_MEDIA_RE = /^media\/(?:avatars|chars)\/[A-Za-z0-9_.-]+\.webp$/;
const AVATAR_DATA_URL_RE = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;

export function validateAvatar(raw: unknown): string {
  if (typeof raw !== "string") {
    throw new ApiRouteError(400, "bad_avatar", "avatar 必须是字符串");
  }
  if (raw === "") return "";
  if (AVATAR_MEDIA_RE.test(raw) && !raw.includes("..")) {
    return raw;
  }
  if (raw.startsWith("data:")) {
    if (utf8ByteLength(raw) > MAX_AVATAR_BYTES) {
      throw new ApiRouteError(400, "bad_avatar", "头像 DataURL 超过 64 KB 上限");
    }
    if (AVATAR_DATA_URL_RE.test(raw)) {
      return raw;
    }
    throw new ApiRouteError(400, "bad_avatar", "仅支持 PNG/JPEG/WebP 格式的 base64 DataURL");
  }
  throw new ApiRouteError(
    400,
    "bad_avatar",
    "头像格式非法（仅支持空串、本地 media/avatars|chars/*.webp 或不超过 64 KB 的光栅 DataURL）",
  );
}

export function handleListAccounts(store: GachaStoreLike) {
  const avatars = store.getAccountAvatars();
  return store.listAccounts().map((a) => {
    const c = store.countRecords(a.accountKey);
    return {
      accountKey: a.accountKey,
      maskedKey: maskKey(a.accountKey, false),
      region: a.region,
      channelName: a.channelName,
      nickname: a.nickname,
      source: a.source,
      updatedAt: a.updatedAt,
      counts: { total: c.total, draws: c.draws },
      avatar: avatars.get(a.accountKey) ?? "",
    };
  });
}

export function handleGetPrefs(store: GachaStoreLike): UserPrefs {
  return store.getPrefs();
}

export async function handlePutPrefs(
  store: GachaStoreLike,
  body: unknown,
  onFlush?: () => Promise<void> | void,
): Promise<UserPrefs> {
  try {
    const next = store.setPrefs(parsePrefsPatch(body));
    await onFlush?.();
    return next;
  } catch (err) {
    if (err instanceof PrefsError) {
      throw new ApiRouteError(400, "bad_request", err.message);
    }
    throw err;
  }
}

export async function handleSetAccountAvatar(
  deps: { store: GachaStoreLike; onFlush?: () => Promise<void> | void },
  key: string,
  body: { avatar?: unknown },
): Promise<{ accountKey: string; avatar: string }> {
  if (!deps.store.getAccount(key)) {
    throw new ApiRouteError(404, "not_found", "账号不存在");
  }
  const avatar = validateAvatar(body.avatar);
  deps.store.setAccountAvatar(key, avatar);
  await deps.onFlush?.();
  return { accountKey: key, avatar };
}

export async function handleDeleteAccount(
  deps: {
    store: GachaStoreLike;
    jobs: JobManager;
    createBackup?: () => Promise<string | undefined> | string | undefined;
    onFlush?: () => Promise<void> | void;
  },
  key: string,
): Promise<{ accountKey: string; deleted: boolean; records: number; backup?: string }> {
  if (!deps.store.getAccount(key)) {
    throw new ApiRouteError(404, "not_found", "账号不存在");
  }
  if (deps.jobs.hasRunning("sync")) {
    throw new ApiRouteError(409, "conflict", "已有同步任务正在运行，请等待同步完成后再删除");
  }
  const backup = await deps.createBackup?.();
  const res = deps.store.deleteAccount(key);
  await deps.onFlush?.();
  return {
    accountKey: key,
    deleted: res.deleted,
    records: res.records,
    ...(backup ? { backup } : {}),
  };
}

export function handleAccountAnalysis(
  deps: { store: GachaStoreLike; analyze: (accountKey: string, range?: AnalysisRange) => unknown },
  key: string,
  searchParams: URLSearchParams,
): unknown {
  if (!deps.store.getAccount(key)) {
    throw new ApiRouteError(404, "not_found", "账号不存在");
  }
  let range: AnalysisRange | undefined;
  try {
    range = parseRangeQuery(searchParams);
  } catch (err) {
    if (err instanceof RangeError) {
      throw new ApiRouteError(400, "bad_request", err.message);
    }
    throw err;
  }
  return deps.analyze(key, range);
}

export function handleAccountRecords(
  store: GachaStoreLike,
  key: string,
  searchParams: URLSearchParams,
): { total: number; items: GachaRecord[] } {
  if (!store.getAccount(key)) {
    throw new ApiRouteError(404, "not_found", "账号不存在");
  }

  const feed = searchParams.get("feed") || undefined;
  const rawType = searchParams.get("type") || undefined;
  let type: RecordType | undefined;
  if (rawType !== undefined) {
    if (rawType !== "char" && rawType !== "weapon") {
      throw new ApiRouteError(400, "bad_request", "无效的 type 参数（仅支持 char|weapon）");
    }
    type = rawType;
  }

  let limit = 200;
  const rawLimit = searchParams.get("limit");
  if (rawLimit !== null && rawLimit !== "") {
    const n = Number(rawLimit);
    if (!Number.isInteger(n) || n <= 0) {
      throw new ApiRouteError(400, "bad_request", "limit 必须是正整数");
    }
    limit = Math.min(1000, n);
  }

  let offset = 0;
  const rawOffset = searchParams.get("offset");
  if (rawOffset !== null && rawOffset !== "") {
    const n = Number(rawOffset);
    if (!Number.isInteger(n) || n < 0) {
      throw new ApiRouteError(400, "bad_request", "offset 必须是非负整数");
    }
    offset = n;
  }

  const rawOrder = searchParams.get("order");
  let order: "asc" | "desc" = "asc";
  if (rawOrder !== null && rawOrder !== "") {
    if (rawOrder !== "asc" && rawOrder !== "desc") {
      throw new ApiRouteError(400, "bad_request", "order 仅支持 asc|desc");
    }
    order = rawOrder;
  }

  const total = store.countRecordsFiltered(key, { type, feed });
  const items = store.getRecordsPaged(key, { type, feed, limit, offset, order });
  return { total, items };
}
