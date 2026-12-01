import {
  formatBindingsLabel,
  grantOAuth,
  listBindings,
  parseHyTokenInput,
  PassportError,
  qrCreate,
  qrExchange,
  qrPollStatus,
  type Binding,
  type Provider,
} from "../auth/passport.js";
import { fingerprint, scrubUrl } from "../redact.js";
import { inspectPassport } from "../route-b.js";
import {
  ApiRouteError,
  type PassportBindingSummary,
  type VaultAdapter,
  type VaultEntryMeta,
} from "./types.js";

const QR_SESSION_TTL_MS = 5 * 60 * 1000;
const QR_MAX_SESSIONS = 32;
const QR_MAX_CONSECUTIVE_ERRORS = 3;

export interface QrConfirmedResult {
  status: "confirmed";
  vaultId?: string;
  label: string;
  bindings: PassportBindingSummary[];
}

export interface QrErrorResult {
  status: "error";
  error: string;
}

export type QrPollResult =
  | {
      status: "pending";
      consecutiveErrors?: number;
      transientError?: string;
      hint?: string;
    }
  | QrErrorResult
  | QrConfirmedResult;

interface QrSession {
  provider: Provider;
  save: boolean;
  createdAt: number;
  consecutiveErrors: number;
  result?: QrConfirmedResult;
  errorResult?: QrErrorResult;
  /** 防止并发轮询同时消费一次性 scanCode */
  confirmPromise?: Promise<QrConfirmedResult | QrErrorResult>;
}

export interface QrSessionStore {
  create(scanId: string, provider: Provider, save: boolean): void;
  getActive(scanId: string): QrSession | null;
}

export function createQrSessionStore(): QrSessionStore {
  const sessions = new Map<string, QrSession>();

  const prune = (now: number) => {
    for (const [id, s] of sessions) {
      if (now - s.createdAt > QR_SESSION_TTL_MS) {
        sessions.delete(id);
      }
    }
    while (sessions.size >= QR_MAX_SESSIONS) {
      const oldest = sessions.keys().next().value;
      if (oldest === undefined) break;
      sessions.delete(oldest);
    }
  };

  return {
    create(scanId: string, provider: Provider, save: boolean) {
      const now = Date.now();
      prune(now);
      // 先删后插保证重复 scanId 刷新 Map 插入顺序并重置状态
      sessions.delete(scanId);
      sessions.set(scanId, {
        provider,
        save,
        createdAt: now,
        consecutiveErrors: 0,
      });
    },
    getActive(scanId: string): QrSession | null {
      const session = sessions.get(scanId);
      if (!session || Date.now() - session.createdAt > QR_SESSION_TTL_MS) {
        if (session) sessions.delete(scanId);
        return null;
      }
      return session;
    },
  };
}

export function parseProviderField(raw: unknown): Provider {
  if (raw === undefined || raw === "") return "hypergryph";
  if (raw !== "hypergryph" && raw !== "gryphline") {
    throw new ApiRouteError(400, "bad_request", "provider 仅支持 hypergryph 或 gryphline");
  }
  return raw;
}

function toPassportRouteError(err: PassportError): ApiRouteError {
  const status = err.status === undefined || (typeof err.status === "number" && err.status >= 500) ? 502 : 400;
  return new ApiRouteError(status, "passport_error", err.message);
}

export function redactBindings(rawBindings: Binding[]): PassportBindingSummary[] {
  return rawBindings
    .filter((b) => !b.isDeleted)
    .map((b) => ({
      channelName: b.channelName,
      channelMasterId: b.channelMasterId,
      roleCount: b.roles.length,
      isDefault: b.isDefault,
      uidFingerprint: fingerprint(b.uid),
    }));
}

async function finalizeQrConfirm(
  vault: VaultAdapter,
  fetchFn: typeof fetch | undefined,
  session: QrSession,
  scanCode: string,
): Promise<QrConfirmedResult | QrErrorResult> {
  try {
    const hytoken = await qrExchange(scanCode, fetchFn);
    const oauth = await grantOAuth(hytoken, session.provider, fetchFn);
    const rawBindings = await listBindings(oauth, session.provider, fetchFn);
    const bindings = redactBindings(rawBindings);
    const label = formatBindingsLabel(rawBindings);

    let vaultId: string | undefined;
    if (session.save) {
      if (!vault.canSave()) {
        throw new ApiRouteError(400, "bad_request", "内存模式不支持保存通行证保险库");
      }
      vaultId = fingerprint(hytoken);
      await vault.save(vaultId, session.provider, hytoken, label);
    }

    const confirmed: QrConfirmedResult = {
      status: "confirmed",
      ...(vaultId ? { vaultId } : {}),
      label,
      bindings,
    };
    session.result = confirmed;
    return confirmed;
  } catch (err) {
    if (err instanceof ApiRouteError) throw err;
    const errRes: QrErrorResult = {
      status: "error",
      error: scrubUrl(err instanceof Error ? err.message : String(err)),
    };
    session.errorResult = errRes;
    return errRes;
  } finally {
    session.confirmPromise = undefined;
  }
}

export async function handlePassportInspect(
  deps: { vault: VaultAdapter; fetch?: typeof fetch },
  body: { input?: unknown; provider?: unknown; save?: unknown },
): Promise<{ bindings: PassportBindingSummary[]; vaultId?: string }> {
  if (typeof body.input !== "string" || !body.input.trim()) {
    throw new ApiRouteError(400, "bad_request", "请提供通行证 token 或 JSON 内容");
  }
  const provider = parseProviderField(body.provider);

  const token = parseHyTokenInput(body.input);
  if (!token) {
    throw new ApiRouteError(400, "bad_token", "无法识别通行证 token（请粘贴 hytoken 或 /account/info/hg 的 JSON）");
  }

  let rawBindings: Binding[];
  try {
    rawBindings = await inspectPassport(token, provider, deps.fetch);
  } catch (err) {
    if (err instanceof PassportError) throw toPassportRouteError(err);
    throw err;
  }

  const bindings = redactBindings(rawBindings);

  if (body.save === true) {
    if (!deps.vault.canSave()) {
      throw new ApiRouteError(400, "bad_request", "内存模式不支持保存通行证保险库");
    }
    const vaultId = fingerprint(token);
    const label = formatBindingsLabel(rawBindings);
    await deps.vault.save(vaultId, provider, token, label);
    return { bindings, vaultId };
  }

  return { bindings };
}

export async function handleQrCreate(
  deps: { vault: VaultAdapter; qrStore: QrSessionStore; fetch?: typeof fetch },
  body: { provider?: unknown; save?: unknown },
): Promise<{ scanId: string; scanUrl: string }> {
  const provider = parseProviderField(body.provider);
  if (provider === "gryphline") {
    throw new ApiRouteError(400, "bad_request", "国际服暂不支持扫码登录，请使用通行证 token");
  }
  if (body.save !== undefined && typeof body.save !== "boolean") {
    throw new ApiRouteError(400, "bad_request", "save 必须是布尔值");
  }
  const save = body.save ?? true;
  if (save && !deps.vault.canSave()) {
    throw new ApiRouteError(400, "bad_request", "内存模式不支持保存通行证保险库");
  }

  let created;
  try {
    created = await qrCreate(deps.fetch);
  } catch (err) {
    if (err instanceof PassportError) throw toPassportRouteError(err);
    throw err;
  }

  deps.qrStore.create(created.scanId, provider, save);
  return { scanId: created.scanId, scanUrl: created.scanUrl };
}

export async function handleQrPoll(
  deps: { vault: VaultAdapter; qrStore: QrSessionStore; fetch?: typeof fetch },
  scanId: string,
): Promise<QrPollResult> {
  const session = deps.qrStore.getActive(scanId);
  if (!session) {
    throw new ApiRouteError(404, "qr_expired", "扫码会话不存在或已过期，请重新生成二维码");
  }

  if (session.result) return session.result;
  if (session.errorResult) return session.errorResult;
  if (session.confirmPromise) return session.confirmPromise;

  const res = await qrPollStatus(scanId, deps.fetch);

  if (session.result) return session.result;
  if (session.errorResult) return session.errorResult;
  if (session.confirmPromise) return session.confirmPromise;

  if (!res.ok) {
    session.consecutiveErrors += 1;
    const errMsg = scrubUrl(res.error);
    if (session.consecutiveErrors >= QR_MAX_CONSECUTIVE_ERRORS) {
      const errRes: QrErrorResult = {
        status: "error",
        error: `连续 ${session.consecutiveErrors} 次轮询扫码状态失败：${errMsg}`,
      };
      session.errorResult = errRes;
      return errRes;
    }
    return {
      status: "pending",
      consecutiveErrors: session.consecutiveErrors,
      transientError: errMsg,
    };
  }

  if (res.state === "pending") {
    session.consecutiveErrors = 0;
    return {
      status: "pending",
      ...(res.status !== 100 && res.msg ? { hint: res.msg } : {}),
    };
  }

  session.consecutiveErrors = 0;
  session.confirmPromise = finalizeQrConfirm(deps.vault, deps.fetch, session, res.scanCode);
  return session.confirmPromise;
}

export async function handleVaultList(vault: VaultAdapter): Promise<VaultEntryMeta[]> {
  if (!vault.canSave()) return [];
  const list = await vault.list();
  return list.map(({ id, provider, label, createdAt }) => ({
    id,
    provider,
    label: label ?? "",
    createdAt,
  }));
}

export async function handleVaultClear(vault: VaultAdapter): Promise<{ cleared: number }> {
  if (!vault.canSave()) return { cleared: 0 };
  return { cleared: await vault.clear() };
}
