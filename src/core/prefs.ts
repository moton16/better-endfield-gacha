/**
 * 界面偏好（零 Node 依赖，供 Server / Mobile / Web 共用）。
 * 桌面端随机端口导致 localStorage 跨重启失效，故由后端存储持久化：
 * - Server：`meta` 表 `ui_prefs`（JSON）；
 * - Mobile：`MobileSnapshot.prefs`（可选字段，`version` 仍为 1）。
 */

export interface UserPrefs {
  /** 隐私遮罩（匿名）；首次默认 true */
  privacy: boolean;
  /** 上次选中的账号键；空串 = 无 */
  lastAccountKey: string;
  /** 展示五星；默认 false */
  showFiveStar: boolean;
}

export const PREFS_META_KEY = "ui_prefs";

export const DEFAULT_USER_PREFS: Readonly<UserPrefs> = Object.freeze({
  privacy: true,
  lastAccountKey: "",
  showFiveStar: false,
});

/** 账号键由 `buildAccountKey` 清洗，仅含字母数字/下划线/连字符 */
const ACCOUNT_KEY_RE = /^[A-Za-z0-9_-]{0,256}$/;

export class PrefsError extends Error {}

function isObj(raw: unknown): raw is Record<string, unknown> {
  return !!raw && typeof raw === "object" && !Array.isArray(raw);
}

/** 宽松归一化：损坏/缺失字段回退默认值（读取路径，永不抛错） */
export function normalizePrefs(raw: unknown): UserPrefs {
  const o = isObj(raw) ? raw : {};
  return {
    privacy: typeof o.privacy === "boolean" ? o.privacy : DEFAULT_USER_PREFS.privacy,
    lastAccountKey:
      typeof o.lastAccountKey === "string" && ACCOUNT_KEY_RE.test(o.lastAccountKey) ? o.lastAccountKey : "",
    showFiveStar: typeof o.showFiveStar === "boolean" ? o.showFiveStar : DEFAULT_USER_PREFS.showFiveStar,
  };
}

/** 严格解析 PUT 增量补丁（写入路径）：未知字段忽略，类型错误抛 `PrefsError` */
export function parsePrefsPatch(raw: unknown): Partial<UserPrefs> {
  if (!isObj(raw)) throw new PrefsError("请求体必须是对象");
  const patch: Partial<UserPrefs> = {};
  if (raw.privacy !== undefined) {
    if (typeof raw.privacy !== "boolean") throw new PrefsError("privacy 必须是布尔值");
    patch.privacy = raw.privacy;
  }
  if (raw.showFiveStar !== undefined) {
    if (typeof raw.showFiveStar !== "boolean") throw new PrefsError("showFiveStar 必须是布尔值");
    patch.showFiveStar = raw.showFiveStar;
  }
  if (raw.lastAccountKey !== undefined) {
    if (typeof raw.lastAccountKey !== "string" || !ACCOUNT_KEY_RE.test(raw.lastAccountKey)) {
      throw new PrefsError("lastAccountKey 格式非法");
    }
    patch.lastAccountKey = raw.lastAccountKey;
  }
  return patch;
}

export function mergePrefs(current: UserPrefs, patch: Partial<UserPrefs>): UserPrefs {
  return normalizePrefs({ ...current, ...patch });
}
