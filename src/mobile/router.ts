import { analyzeAccountInRange } from "../core/analysis/range.js";
import {
  applySnapshotRestore,
  createQrSessionStore,
  handleAccountAnalysis,
  handleAccountRecords,
  handleBackupRestore,
  handleCreateBackup,
  handleDeleteAccount,
  handleExportImage,
  handleExportSave,
  handleGetJob,
  handleGetPrefs,
  handleImport,
  handleListAccounts,
  handleListBackups,
  handleMediaCheck,
  handleMediaImport,
  handleMediaSync,
  handlePassportInspect,
  handlePutPrefs,
  handleQrCreate,
  handleQrPoll,
  handleSetAccountAvatar,
  handleStartSync,
  handleUpdateApply,
  handleUpdateCheck,
  handleUpdateDownload,
  handleUpdateInfo,
  handleUpdateOpenRelease,
  handleUpdateSettings,
  handleVaultClear,
  handleVaultList,
  JobManager,
  planSnapshotRestore,
  type ImportBody,
  type SnapshotRestorePlan,
} from "../core/routes/index.js";
import {
  ApiRouteError,
  formatStamp,
  utf8ByteLength,
  type BackupAdapter,
  type VaultAdapter,
} from "../core/routes/types.js";
import { ImportError } from "../core/io/validate.js";
import {
  buildDeltaManifestDoc,
  collectManifestAssetPaths,
  diffRemoteUpPools,
  inferManifestFromAssetPaths,
  isValidWebpBytes,
  mergeRawManifestDocs,
  normalizeRawManifestDoc,
  runMediaCheckCore,
  SAFE_CATEGORY_REL_RE,
  sanitizeRemoteUpMap,
  type RawManifestDoc,
} from "../core/update/media-pure.js";
import {
  buildGitHubReleaseCandidates,
  buildRawRepoCandidates,
  DEFAULT_MEDIA_REF,
  DEFAULT_REPO,
  fetchWithMirrorFallback,
  parseUpdateSettingsObject,
  type MirrorCandidate,
  type RepoRef,
} from "../core/update/mirrors-pure.js";
import { expectedAssetNameForMode, runtimeModeLabel } from "../core/update/semver.js";
import type { MediaSyncResult, StagedUpdateInfo, UpdateSettings } from "../core/update/types.js";
import { VERSION } from "../version.js";
import { ApiError, type ApiTransport } from "../web/api/errors.js";
import type { MobileUpdateBridge, MobileUpdatePersistedState } from "./bridge-types.js";
import type { MobileSnapshot, MobileStore } from "./store.js";
import type { MobileVault } from "./vault.js";

interface MobileBackupEntry {
  file: string;
  size: number;
  mtime: number;
  snapshot: MobileSnapshot;
}

export interface MobileRouterDeps {
  store: MobileStore;
  vault: MobileVault;
  version?: string;
  repo?: RepoRef;
  fetch?: typeof fetch;
  fetchBytes?: (url: string) => Promise<{ status: number; bodyBase64: string }>;
  sleep?: (ms: number) => Promise<void>;
  upOverride?: Record<string, { up6Ids?: string[] }>;
  update?: MobileUpdateBridge;
  initialUpdateState?: MobileUpdatePersistedState;
  initialSettingsJson?: string;
  onShareExport?: (opts: { filename: string; mime: string; text: string }) => Promise<boolean>;
  /** 分享长图/组图：逐张落盘 + 一次系统分享（避免单次巨型 JSON 触发 OOM） */
  onShareExportImages?: (opts: { filenames: string[]; images: string[] }) => Promise<boolean>;
}

function parseJsonSafe(raw: string | undefined): unknown {
  if (!raw || !raw.trim()) return null;
  try {
    return JSON.parse(raw.replace(/^\uFEFF/, ""));
  } catch {
    return null;
  }
}

function base64ToUint8Array(b64: string): Uint8Array {
  const clean = b64.replace(/\s+/g, "");
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function decodeParam(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    throw new ApiError(400, "bad_request", "路径参数编码非法");
  }
}

/** 创建移动端应用内 API 调度器，实现与桌面本地服务同构的 `/api/*` 契约。 */
export function createMobileTransport(deps: MobileRouterDeps): ApiTransport {
  const doFetch = deps.fetch ?? fetch;
  const currentVersion = deps.version ?? VERSION;
  const repo = deps.repo ?? DEFAULT_REPO;
  const jobs = new JobManager();
  const qrStore = createQrSessionStore();
  const backups: MobileBackupEntry[] = [];
  const flush = () => deps.store.flushPersist();

  const vaultAdapter: VaultAdapter = {
    canSave: () => true,
    save: (id, provider, token, label) => deps.vault.save(id, provider, token, label),
    list: () => deps.vault.list(),
    load: (id) => deps.vault.load(id),
    clear: () => deps.vault.clear(),
  };

  // 移动端热更与镜像状态（启动时由原生 updateReadState 注入，内存与原生沙盒保持同步）
  let updateSettings: UpdateSettings = parseUpdateSettingsObject(
    parseJsonSafe(deps.initialSettingsJson),
    currentVersion,
  );
  const builtinManifestRaw = parseJsonSafe(deps.initialUpdateState?.builtinManifestJson);
  const builtinManifest: RawManifestDoc = normalizeRawManifestDoc(builtinManifestRaw);
  let overrideManifest: RawManifestDoc = normalizeRawManifestDoc(
    parseJsonSafe(deps.initialUpdateState?.overrideManifestJson),
  );
  let remoteUpOverride: Record<string, { up6Ids: string[] }> = sanitizeRemoteUpMap(
    parseJsonSafe(deps.initialUpdateState?.remoteUpMapJson),
  );
  const localOverrideFiles = new Set<string>(
    (deps.initialUpdateState?.localOverridePaths ?? []).filter((rel) => SAFE_CATEGORY_REL_RE.test(rel)),
  );
  let stagedUpdate: StagedUpdateInfo | null = deps.initialUpdateState?.staged ?? null;

  const builtinAssetPaths = () => new Set(collectManifestAssetPaths(builtinManifest));
  const hasLocalAsset = (relPath: string) =>
    SAFE_CATEGORY_REL_RE.test(relPath) && (builtinAssetPaths().has(relPath) || localOverrideFiles.has(relPath));
  const mergedManifestDoc = () => mergeRawManifestDocs(builtinManifest, overrideManifest);

  function activeUpOverride(): Record<string, { up6Ids?: string[] }> | undefined {
    const hasDeps = deps.upOverride && Object.keys(deps.upOverride).length > 0;
    const hasRemote = Object.keys(remoteUpOverride).length > 0;
    if (!hasDeps && !hasRemote) return undefined;
    return { ...(deps.upOverride ?? {}), ...remoteUpOverride };
  }

  function createSnapshotBackup(): string {
    const snapshot = deps.store.exportSnapshot();
    const json = JSON.stringify(snapshot);
    const file = `gacha-${formatStamp()}-${backups.length + 1}.json`;
    backups.unshift({
      file,
      size: utf8ByteLength(json),
      mtime: Date.now(),
      snapshot,
    });
    if (backups.length > 10) backups.length = 10;
    return file;
  }

  const backupAdapter: BackupAdapter<SnapshotRestorePlan> = {
    listBackups: () => ({
      dir: "app-sandbox",
      files: backups.map(({ file, size, mtime }) => ({ file, size, mtime })),
    }),
    createBackup: () => createSnapshotBackup(),
    planRestore: (file) => {
      const target = backups.find((b) => b.file === file);
      if (!target) throw new ImportError("备份文件不存在");
      return planSnapshotRestore(deps.store, target.snapshot);
    },
    applyRestore: async (plan) => {
      const backup = createSnapshotBackup();
      applySnapshotRestore(deps.store, plan);
      await flush();
      return { backup };
    },
  };

  async function downloadBinaryWithMirrorFallback(candidates: MirrorCandidate[]): Promise<{
    bytes: Uint8Array;
    base64: string;
  }> {
    if (deps.fetchBytes) {
      const errs: string[] = [];
      for (const c of candidates) {
        try {
          const res = await deps.fetchBytes(c.url);
          if (res.status < 200 || res.status >= 300) {
            errs.push(`${c.label}: HTTP ${res.status}`);
            continue;
          }
          return { bytes: base64ToUint8Array(res.bodyBase64), base64: res.bodyBase64 };
        } catch (e) {
          errs.push(`${c.label}: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
      throw new Error(`所有下载源均不可用：${errs.join("；")}`);
    }
    const { response } = await fetchWithMirrorFallback(candidates, { fetch: doFetch, timeoutMs: 12_000 });
    const bytes = new Uint8Array(await response.arrayBuffer());
    return { bytes, base64: uint8ArrayToBase64(bytes) };
  }

  const updateAdapter = {
    version: currentVersion,
    repo,
    fetch: doFetch,
    jobs,
    getRuntime: () => ({
      mode: "android-apk" as const,
      modeLabel: runtimeModeLabel("android-apk"),
      webDir: "android-assets",
      dataDir: "app-sandbox",
      canApplyInPlace: Boolean(deps.update),
    }),
    readSettings: () => updateSettings,
    writeSettings: async (next: UpdateSettings) => {
      if (deps.update) await deps.update.writeSettings(JSON.stringify(next, null, 2) + "\n");
      updateSettings = next;
      return updateSettings;
    },
    getStagedUpdate: () => stagedUpdate,
    getMediaStats: () => ({
      builtinCount: collectManifestAssetPaths(builtinManifest).length,
      overrideCount: collectManifestAssetPaths(mergedManifestDoc()).filter((rel) => localOverrideFiles.has(rel)).length,
      hasRemoteUpMap: Object.keys(remoteUpOverride).length > 0,
    }),
    allowedTargetModes: ["android-apk"] as const,
    defaultTagName: (v: string) => `android-v${v.replace(/^v/i, "")}`,
    assertCanDownload: () => {
      if (!deps.update) throw new ApiRouteError(400, "unsupported", "当前测试/网页环境未挂载 Android 安装器桥接");
    },
    downloadUpdate: async (opts: {
      version: string;
      tagName: string;
      settings: UpdateSettings;
      onProgress: (msg: string) => void;
    }) => {
      const assetName = expectedAssetNameForMode(opts.version, "android-apk");
      const assetRel = `releases/download/${encodeURIComponent(opts.tagName)}/${encodeURIComponent(assetName)}`;
      const assetCandidates = buildGitHubReleaseCandidates(assetRel, opts.settings, repo);
      const shaCandidates = buildGitHubReleaseCandidates(`${assetRel}.sha256`, opts.settings, repo);
      opts.onProgress(`正在下载并校验 ${assetName}…`);
      const info = await deps.update!.downloadAndStageApk({
        version: opts.version,
        tagName: opts.tagName,
        assetName,
        candidateUrls: assetCandidates.map((c) => ({ label: c.label, url: c.url })),
        sha256CandidateUrls: shaCandidates.map((c) => ({ label: c.label, url: c.url })),
      });
      stagedUpdate = info;
      opts.onProgress(`SHA256 校验通过（${info.mirrorUsed}），安装包已就绪`);
      return info;
    },
    assertCanApply: () => {
      if (!deps.update) throw new ApiRouteError(400, "unsupported", "当前环境不支持应用 Android APK 更新");
    },
    applyUpdate: async (staged: StagedUpdateInfo) => {
      const applyOut = await deps.update!.installStagedApk({ version: staged.version });
      return {
        started: applyOut.started,
        mode: "android-apk" as const,
        version: staged.version,
        backupFile: "",
        message: applyOut.message,
        shuttingDown: false,
      };
    },
    openReleasePage: async (url: string) => (deps.update ? deps.update.openReleasePage(url) : false),
    checkMedia: ({ settings, ref }: { settings: UpdateSettings; ref?: string }) =>
      runMediaCheckCore({
        settings,
        ref,
        repo,
        fetch: doFetch,
        localManifest: mergedManifestDoc(),
        hasLocalAsset,
        userUpOverride: deps.upOverride,
        remoteUpOverride,
      }),
    syncMedia: async ({ settings, ref: rawRef, onProgress }: { settings: UpdateSettings; ref?: string; onProgress: (msg: string) => void }): Promise<MediaSyncResult> => {
      const ref = rawRef || DEFAULT_MEDIA_REF;
      onProgress("正在检查远端图鉴清单…");
      const manifestCands = buildRawRepoCandidates("src/web/public/media/manifest.json", ref, settings, repo);
      const { candidate: manifestCand, response: manifestRes } = await fetchWithMirrorFallback(manifestCands, {
        fetch: doFetch,
        timeoutMs: 10_000,
        accept: "application/json, text/plain, */*",
      });
      const remoteDoc = normalizeRawManifestDoc((await manifestRes.json()) as unknown);
      const remoteAssets = collectManifestAssetPaths(remoteDoc);
      const missingAssets = remoteAssets.filter((rel) => !hasLocalAsset(rel));
      onProgress(`远端清单共 ${remoteAssets.length} 项，待补充 ${missingAssets.length} 张图片`);

      const addedAssets: string[] = [];
      const failed: Array<{ path: string; reason: string }> = [];
      const downloadedFiles: Array<{ relPath: string; base64: string }> = [];
      let cursor = 0;

      const worker = async () => {
        while (cursor < missingAssets.length) {
          const rel = missingAssets[cursor++]!;
          try {
            const fileCands = buildRawRepoCandidates(`src/web/public/media/${rel}`, ref, settings, repo);
            const { bytes, base64 } = await downloadBinaryWithMirrorFallback(fileCands);
            if (!isValidWebpBytes(bytes)) throw new Error("非有效 WebP 文件头");
            localOverrideFiles.add(rel);
            addedAssets.push(rel);
            downloadedFiles.push({ relPath: rel, base64 });
            onProgress(`已同步 ${addedAssets.length}/${missingAssets.length}：${rel}`);
          } catch (e) {
            failed.push({ path: rel, reason: e instanceof Error ? e.message : String(e) });
          }
        }
      };

      if (missingAssets.length > 0) {
        await Promise.all(Array.from({ length: Math.min(4, missingAssets.length) }, () => worker()));
      }

      const combinedOverride = mergeRawManifestDocs(overrideManifest, remoteDoc);
      const cleanDelta = buildDeltaManifestDoc(combinedOverride, builtinManifestRaw, hasLocalAsset);
      overrideManifest = cleanDelta;
      if (deps.update) {
        await deps.update.writeMediaOverrides(downloadedFiles, JSON.stringify(cleanDelta, null, 2) + "\n");
      }

      let updatedUpPools: string[] = [];
      try {
        onProgress("正在检查卡池 UP 规则表 (up-map.json)…");
        const upCands = buildRawRepoCandidates("src/core/data/up-map.json", ref, settings, repo);
        const { response: upRes } = await fetchWithMirrorFallback(upCands, {
          fetch: doFetch,
          timeoutMs: 10_000,
          accept: "application/json, */*",
        });
        const remoteUp = sanitizeRemoteUpMap(await upRes.json());
        updatedUpPools = diffRemoteUpPools(remoteUp, deps.upOverride, remoteUpOverride);
        remoteUpOverride = remoteUp;
        if (deps.update) {
          await deps.update.writeRemoteUpMap(
            JSON.stringify({ _comment: "由 BEGT 移动端热补丁维护", ...remoteUp }, null, 2) + "\n",
          );
        }
        if (updatedUpPools.length > 0) onProgress(`已更新 ${updatedUpPools.length} 个卡池 UP 规则`);
      } catch (e) {
        onProgress(`卡池 UP 规则跳过更新：${e instanceof Error ? e.message : String(e)}`);
      }

      return {
        mirrorUsed: manifestCand.label,
        downloaded: addedAssets.length,
        skipped: remoteAssets.length - missingAssets.length,
        failed,
        addedAssets,
        updatedUpPools,
        manifestVersion: mergedManifestDoc().version,
      };
    },
    assertCanImportMedia: () => {
      if (!deps.update) throw new ApiRouteError(400, "unsupported", "当前环境未挂载移动端离线包解压桥接");
    },
    importMedia: async ({ cleanBase64 }: { cleanBase64: string }): Promise<MediaSyncResult> => {
      const zipOut = await deps.update!.importMediaZip(cleanBase64);
      const validAdded = zipOut.addedAssets.filter((rel) => SAFE_CATEGORY_REL_RE.test(rel));
      for (const rel of validAdded) localOverrideFiles.add(rel);
      const inferred = inferManifestFromAssetPaths(validAdded);

      let updatedUpPools: string[] = [];
      const parsedUpRaw = parseJsonSafe(zipOut.upMapJson);
      if (parsedUpRaw !== null) {
        const parsedUp = sanitizeRemoteUpMap(parsedUpRaw);
        updatedUpPools = diffRemoteUpPools(parsedUp, deps.upOverride, remoteUpOverride);
        remoteUpOverride = { ...remoteUpOverride, ...parsedUp };
        await deps.update!.writeRemoteUpMap(
          JSON.stringify({ _comment: "离线资源包导入的卡池 UP 规则", ...remoteUpOverride }, null, 2) + "\n",
        );
      }

      const explicitRaw = parseJsonSafe(zipOut.explicitManifestJson);
      if (zipOut.addedAssets.length === 0 && updatedUpPools.length === 0 && explicitRaw === null) {
        throw new ApiRouteError(400, "bad_media_pack", "压缩包中未发现可用的 .webp 图片、manifest.json 或 up-map.json");
      }

      let mergedDoc = mergeRawManifestDocs(overrideManifest, inferred);
      if (explicitRaw !== null) {
        mergedDoc = mergeRawManifestDocs(mergedDoc, normalizeRawManifestDoc(explicitRaw));
      }
      const cleanDelta = buildDeltaManifestDoc(mergedDoc, builtinManifestRaw, hasLocalAsset);
      overrideManifest = cleanDelta;
      await deps.update!.writeMediaOverrides([], JSON.stringify(cleanDelta, null, 2) + "\n");

      return {
        mirrorUsed: "本地离线压缩包",
        downloaded: zipOut.addedAssets.length,
        skipped: 0,
        failed: zipOut.failed,
        addedAssets: zipOut.addedAssets,
        updatedUpPools,
        manifestVersion: mergedManifestDoc().version,
      };
    },
  };

  async function dispatch(rawPath: string, init: { method?: string; body?: unknown }): Promise<unknown> {
    const method = (init.method ?? "GET").toUpperCase();
    const url = new URL(rawPath, "http://mobile.local");
    const pathname = url.pathname;
    const body = (init.body ?? {}) as Record<string, unknown>;

    if (method === "GET" && pathname === "/api/health") {
      return { ok: true, version: currentVersion };
    }
    if (method === "GET" && pathname === "/api/accounts") {
      return handleListAccounts(deps.store);
    }
    if (method === "GET" && pathname === "/api/prefs") {
      return handleGetPrefs(deps.store);
    }
    if (method === "PUT" && pathname === "/api/prefs") {
      return handlePutPrefs(deps.store, body, flush);
    }

    const avatarMatch = /^\/api\/accounts\/([^/]+)\/avatar$/.exec(pathname);
    if (method === "PUT" && avatarMatch) {
      return handleSetAccountAvatar({ store: deps.store, onFlush: flush }, decodeParam(avatarMatch[1]!), body);
    }

    const accountMatch = /^\/api\/accounts\/([^/]+)$/.exec(pathname);
    if (method === "DELETE" && accountMatch) {
      return handleDeleteAccount(
        { store: deps.store, jobs, createBackup: createSnapshotBackup, onFlush: flush },
        decodeParam(accountMatch[1]!),
      );
    }

    const analysisMatch = /^\/api\/accounts\/([^/]+)\/analysis$/.exec(pathname);
    if (method === "GET" && analysisMatch) {
      return handleAccountAnalysis(
        {
          store: deps.store,
          analyze: (accountKey, range) =>
            analyzeAccountInRange(
              {
                accountKey,
                records: deps.store.getRecords(accountKey),
                pools: deps.store.getAllPools(),
                rerunChar: deps.store.getRerunCounts(accountKey, "char"),
                rerunWeapon: deps.store.getRerunCounts(accountKey, "weapon"),
                upOverride: activeUpOverride(),
              },
              range,
            ),
        },
        decodeParam(analysisMatch[1]!),
        url.searchParams,
      );
    }

    const recordsMatch = /^\/api\/accounts\/([^/]+)\/records$/.exec(pathname);
    if (method === "GET" && recordsMatch) {
      return handleAccountRecords(deps.store, decodeParam(recordsMatch[1]!), url.searchParams);
    }

    const jobMatch = /^\/api\/jobs\/([^/]+)$/.exec(pathname);
    if (method === "GET" && jobMatch) {
      return handleGetJob(jobs, decodeParam(jobMatch[1]!));
    }

    if (method === "POST" && pathname === "/api/sync") {
      return handleStartSync(
        {
          store: deps.store,
          vault: vaultAdapter,
          jobs,
          allowCacheMode: false,
          fetch: doFetch,
          sleep: deps.sleep,
          onFlush: flush,
        },
        body,
      );
    }

    if (method === "POST" && pathname === "/api/passport/inspect") {
      return handlePassportInspect({ vault: vaultAdapter, fetch: doFetch }, body);
    }
    if (method === "POST" && pathname === "/api/passport/qr") {
      return handleQrCreate({ vault: vaultAdapter, qrStore, fetch: doFetch }, body);
    }
    const qrMatch = /^\/api\/passport\/qr\/([^/]+)$/.exec(pathname);
    if (method === "GET" && qrMatch) {
      return handleQrPoll({ vault: vaultAdapter, qrStore, fetch: doFetch }, decodeParam(qrMatch[1]!));
    }
    if (method === "GET" && pathname === "/api/passport/vault") {
      return handleVaultList(vaultAdapter);
    }
    if (method === "DELETE" && pathname === "/api/passport/vault") {
      return handleVaultClear(vaultAdapter);
    }

    if (method === "POST" && pathname === "/api/export/image") {
      return handleExportImage(
        {
          writeImages: async ({ baseName, images, partNames }) => {
            const files = images.map((_, i) => (images.length === 1 ? partNames[0]! : `${baseName}-${partNames[i]!}`));
            if (deps.onShareExportImages) {
              await deps.onShareExportImages({ filenames: files, images });
            }
            return {
              dir: "app-share",
              files,
              bytes: images.reduce((s, b64) => s + Math.floor((b64.length * 3) / 4), 0),
            };
          },
        },
        body,
      );
    }

    if (method === "POST" && pathname === "/api/export/save") {
      return handleExportSave(
        {
          store: deps.store,
          writeExport: async ({ filenameBase, format, mime, text }) => {
            const filename = `${filenameBase}.${format}`;
            if (deps.onShareExport) {
              await deps.onShareExport({ filename, mime, text });
            }
            return { file: filename, dir: "app-share" };
          },
        },
        body,
      );
    }

    if (method === "POST" && pathname === "/api/import") {
      return handleImport(
        {
          store: deps.store,
          persistV1: async (plans) => {
            const backup = createSnapshotBackup();
            for (const { account, plan } of plans) {
              if (!plan.accountExists) deps.store.upsertAccount(account);
              deps.store.insertRecords(account.accountKey, plan.newRecords);
            }
            await flush();
            return backup;
          },
          persistLcx: async (account, plan) => {
            const backup = createSnapshotBackup();
            if (!plan.accountExists) deps.store.upsertAccount(account);
            deps.store.insertRecords(account.accountKey, plan.newRecords);
            await flush();
            return backup;
          },
        },
        body as ImportBody,
      );
    }

    if (method === "GET" && pathname === "/api/backups") {
      return handleListBackups(backupAdapter);
    }
    if (method === "POST" && pathname === "/api/backup") {
      return handleCreateBackup(backupAdapter);
    }
    if (method === "POST" && pathname === "/api/backup/restore") {
      return handleBackupRestore(backupAdapter, body);
    }

    if (method === "GET" && pathname === "/api/update/info") {
      return handleUpdateInfo(updateAdapter);
    }
    if (method === "PUT" && pathname === "/api/update/settings") {
      return handleUpdateSettings(updateAdapter, body);
    }
    if (method === "POST" && pathname === "/api/update/check") {
      return handleUpdateCheck(updateAdapter, body);
    }
    if (method === "POST" && pathname === "/api/update/download") {
      return handleUpdateDownload(updateAdapter, body);
    }
    if (method === "POST" && pathname === "/api/update/apply") {
      return handleUpdateApply(updateAdapter, body);
    }
    if (method === "POST" && pathname === "/api/update/open-release") {
      return handleUpdateOpenRelease(updateAdapter, body);
    }
    if (method === "POST" && pathname === "/api/media/check") {
      return handleMediaCheck(updateAdapter, body);
    }
    if (method === "POST" && pathname === "/api/media/sync") {
      return handleMediaSync(updateAdapter, body);
    }
    if (method === "POST" && pathname === "/api/media/import") {
      return handleMediaImport(updateAdapter, body);
    }

    throw new ApiError(404, "not_found", `移动端暂不支持接口：${method} ${pathname}`);
  }

  return async (rawPath, init) => {
    try {
      return await dispatch(rawPath, init);
    } catch (err) {
      if (err instanceof ApiRouteError) {
        throw new ApiError(err.status, err.code, err.message);
      }
      throw err;
    }
  };
}
