import { checkAppUpdate } from "../update/checker.js";
import { MAX_TOTAL_PACK_BYTES } from "../update/media-pure.js";
import {
  DEFAULT_REPO,
  isMirrorId,
  MIRROR_OPTIONS,
  normalizeCustomMirrorUrl,
  repoWebUrl,
  type RepoRef,
} from "../update/mirrors-pure.js";
import { runtimeModeLabel } from "../update/semver.js";
import type {
  InstallMode,
  MediaCheckResult,
  MediaSyncResult,
  MirrorId,
  StagedUpdateInfo,
  UpdateApplyResult,
  UpdateCheckResult,
  UpdateSettings,
} from "../update/types.js";
import type { JobManager } from "./jobs.js";
import { ApiRouteError } from "./types.js";

export const MAX_MEDIA_PACK_BASE64_BODY = 90 * 1024 * 1024;
export const MAX_MEDIA_PACK_RAW_BYTES = MAX_TOTAL_PACK_BYTES;

export interface UpdateRouteRuntime {
  mode: InstallMode;
  canApplyInPlace: boolean;
}

export interface UpdateRouteAdapter<R extends UpdateRouteRuntime = UpdateRouteRuntime> {
  version: string;
  repo?: RepoRef;
  fetch?: typeof fetch;
  jobs: JobManager;
  getRuntime(): R;
  readSettings(): UpdateSettings;
  writeSettings(next: UpdateSettings): Promise<UpdateSettings> | UpdateSettings;
  getStagedUpdate(): StagedUpdateInfo | null;
  getMediaStats(): { builtinCount: number; overrideCount: number; hasRemoteUpMap: boolean };
  allowedTargetModes?: readonly InstallMode[];
  defaultTagName(version: string): string;
  assertCanDownload?(): void;
  downloadUpdate(opts: {
    version: string;
    tagName: string;
    targetMode?: InstallMode;
    settings: UpdateSettings;
    onProgress: (msg: string) => void;
  }): Promise<StagedUpdateInfo>;
  assertCanApply?(): void;
  applyUpdate(staged: StagedUpdateInfo): Promise<UpdateApplyResult>;
  openReleasePage(url: string): Promise<boolean> | boolean;
  checkMedia(opts: { settings: UpdateSettings; ref?: string }): Promise<MediaCheckResult>;
  assertCanSyncMedia?(): void;
  syncMedia(opts: {
    settings: UpdateSettings;
    ref?: string;
    onProgress: (msg: string) => void;
  }): Promise<MediaSyncResult>;
  assertCanImportMedia?(): void;
  importMedia(opts: { cleanBase64: string }): Promise<MediaSyncResult>;
}

export function resolveEffectiveUpdateSettings(
  saved: UpdateSettings,
  overrides?: { mirror?: unknown; customMirror?: unknown; includePrerelease?: unknown },
): UpdateSettings {
  if (!overrides) return saved;

  let mirror: MirrorId = saved.mirror;
  if (overrides.mirror !== undefined && overrides.mirror !== "") {
    if (!isMirrorId(overrides.mirror)) {
      throw new ApiRouteError(400, "bad_mirror", "不支持的镜像源选项");
    }
    mirror = overrides.mirror;
  }

  let customMirror = saved.customMirror;
  if (overrides.customMirror !== undefined) {
    if (typeof overrides.customMirror !== "string") {
      throw new ApiRouteError(400, "bad_mirror", "customMirror 必须是字符串");
    }
    try {
      customMirror = normalizeCustomMirrorUrl(overrides.customMirror);
    } catch (e) {
      throw new ApiRouteError(400, "bad_mirror", e instanceof Error ? e.message : String(e));
    }
  }

  const includePrerelease =
    typeof overrides.includePrerelease === "boolean" ? overrides.includePrerelease : saved.includePrerelease;

  if (mirror === "custom" && !customMirror) {
    throw new ApiRouteError(400, "bad_mirror", "请先填写自定义镜像地址");
  }
  return { mirror, customMirror, includePrerelease };
}

export function handleUpdateInfo<R extends UpdateRouteRuntime>(adapter: UpdateRouteAdapter<R>) {
  const runtime = adapter.getRuntime();
  return {
    version: adapter.version,
    runtime: {
      ...runtime,
      modeLabel: runtimeModeLabel(runtime.mode),
    },
    settings: adapter.readSettings(),
    mirrors: MIRROR_OPTIONS,
    staged: adapter.getStagedUpdate(),
    mediaStats: adapter.getMediaStats(),
  };
}

export async function handleUpdateSettings<R extends UpdateRouteRuntime>(
  adapter: UpdateRouteAdapter<R>,
  body: { mirror?: unknown; customMirror?: unknown; includePrerelease?: unknown },
): Promise<{ settings: UpdateSettings }> {
  const next = resolveEffectiveUpdateSettings(adapter.readSettings(), body);
  try {
    const saved = await adapter.writeSettings(next);
    return { settings: saved };
  } catch (e) {
    if (e instanceof ApiRouteError) throw e;
    throw new ApiRouteError(400, "bad_settings", e instanceof Error ? e.message : String(e));
  }
}

export async function handleUpdateCheck<R extends UpdateRouteRuntime>(
  adapter: UpdateRouteAdapter<R>,
  body: { mirror?: unknown; customMirror?: unknown; includePrerelease?: unknown },
): Promise<UpdateCheckResult> {
  const settings = resolveEffectiveUpdateSettings(adapter.readSettings(), body);
  const runtime = adapter.getRuntime();
  try {
    return await checkAppUpdate({
      currentVersion: adapter.version,
      settings,
      runtime,
      repo: adapter.repo,
      fetch: adapter.fetch,
    });
  } catch (e) {
    throw new ApiRouteError(502, "update_check_failed", e instanceof Error ? e.message : String(e));
  }
}

export function handleUpdateDownload<R extends UpdateRouteRuntime>(
  adapter: UpdateRouteAdapter<R>,
  body: {
    version?: unknown;
    tagName?: unknown;
    targetMode?: unknown;
    mirror?: unknown;
    customMirror?: unknown;
    includePrerelease?: unknown;
  },
): { jobId: string } {
  adapter.assertCanDownload?.();
  if (typeof body.version !== "string" || !body.version.trim()) {
    throw new ApiRouteError(400, "bad_request", "缺少目标版本号 version");
  }
  const version = body.version.trim();
  const tagName =
    typeof body.tagName === "string" && body.tagName.trim() ? body.tagName.trim() : adapter.defaultTagName(version);

  let targetMode: InstallMode | undefined;
  if (body.targetMode !== undefined && body.targetMode !== "") {
    const allowed = adapter.allowedTargetModes ?? ["tauri-nsis", "tauri-portable", "cli-portable", "source"];
    if (typeof body.targetMode !== "string" || !allowed.includes(body.targetMode as InstallMode)) {
      throw new ApiRouteError(400, "bad_request", "无效的 targetMode");
    }
    targetMode = body.targetMode as InstallMode;
  }

  if (adapter.jobs.hasRunning("update-download")) {
    throw new ApiRouteError(409, "conflict", "已有更新下载任务正在运行");
  }

  const settings = resolveEffectiveUpdateSettings(adapter.readSettings(), body);
  const job = adapter.jobs.start("update-download", (log) =>
    adapter.downloadUpdate({
      version,
      tagName,
      targetMode,
      settings,
      onProgress: log,
    }),
  );
  return { jobId: job.id };
}

export async function handleUpdateApply<R extends UpdateRouteRuntime>(
  adapter: UpdateRouteAdapter<R>,
  body: { version?: unknown },
): Promise<UpdateApplyResult> {
  adapter.assertCanApply?.();
  const staged = adapter.getStagedUpdate();
  if (!staged) {
    throw new ApiRouteError(404, "not_found", "尚未下载并校验完成可用的更新包");
  }
  if (typeof body.version === "string" && body.version.trim() && body.version.trim() !== staged.version) {
    throw new ApiRouteError(409, "conflict", `当前已暂存安装包为 v${staged.version}，与请求版本不一致`);
  }
  try {
    return await adapter.applyUpdate(staged);
  } catch (e) {
    if (e instanceof ApiRouteError) throw e;
    throw new ApiRouteError(400, "update_apply_failed", e instanceof Error ? e.message : String(e));
  }
}

export async function handleUpdateOpenRelease<R extends UpdateRouteRuntime>(
  adapter: UpdateRouteAdapter<R>,
  body: { releaseUrl?: unknown },
): Promise<{ ok: boolean; url: string }> {
  const releasesBase = `${repoWebUrl(adapter.repo ?? DEFAULT_REPO)}/releases`;
  const rawUrl =
    typeof body.releaseUrl === "string" && body.releaseUrl.trim() ? body.releaseUrl.trim() : releasesBase;
  if (!rawUrl.startsWith(releasesBase)) {
    throw new ApiRouteError(400, "bad_url", "仅允许打开本项目官方 Releases 页面");
  }
  const ok = await adapter.openReleasePage(rawUrl);
  return { ok, url: rawUrl };
}

export async function handleMediaCheck<R extends UpdateRouteRuntime>(
  adapter: UpdateRouteAdapter<R>,
  body: { ref?: unknown; mirror?: unknown; customMirror?: unknown },
): Promise<MediaCheckResult> {
  const settings = resolveEffectiveUpdateSettings(adapter.readSettings(), body);
  const ref = typeof body.ref === "string" && body.ref.trim() ? body.ref.trim() : undefined;
  try {
    return await adapter.checkMedia({ settings, ref });
  } catch (e) {
    if (e instanceof ApiRouteError) throw e;
    throw new ApiRouteError(502, "media_check_failed", e instanceof Error ? e.message : String(e));
  }
}

export function handleMediaSync<R extends UpdateRouteRuntime>(
  adapter: UpdateRouteAdapter<R>,
  body: { ref?: unknown; mirror?: unknown; customMirror?: unknown },
): { jobId: string } {
  adapter.assertCanSyncMedia?.();
  if (adapter.jobs.hasRunning("media-sync")) {
    throw new ApiRouteError(409, "conflict", "已有图片资源同步任务正在运行");
  }
  const settings = resolveEffectiveUpdateSettings(adapter.readSettings(), body);
  const ref = typeof body.ref === "string" && body.ref.trim() ? body.ref.trim() : undefined;

  const job = adapter.jobs.start("media-sync", (log) =>
    adapter.syncMedia({
      settings,
      ref,
      onProgress: log,
    }),
  );
  return { jobId: job.id };
}

export async function handleMediaImport<R extends UpdateRouteRuntime>(
  adapter: UpdateRouteAdapter<R>,
  body: { dataBase64?: unknown },
): Promise<MediaSyncResult> {
  adapter.assertCanImportMedia?.();
  if (typeof body.dataBase64 !== "string" || !body.dataBase64.trim()) {
    throw new ApiRouteError(400, "bad_request", "缺少离线资源压缩包数据");
  }
  const cleanBase64 = body.dataBase64.trim().replace(/^data:[^;]+;base64,/i, "");
  const approxBytes = Math.floor((cleanBase64.length * 3) / 4);
  if (!cleanBase64 || approxBytes === 0 || approxBytes > MAX_MEDIA_PACK_RAW_BYTES) {
    throw new ApiRouteError(400, "bad_request", "离线压缩包大小无效或超过 64 MB 上限");
  }
  try {
    return await adapter.importMedia({ cleanBase64 });
  } catch (e) {
    if (e instanceof ApiRouteError) throw e;
    throw new ApiRouteError(400, "bad_media_pack", e instanceof Error ? e.message : String(e));
  }
}
