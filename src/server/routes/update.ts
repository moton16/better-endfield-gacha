import fs from "node:fs";
import path from "node:path";
import { ApiRouteError } from "../../core/routes/types.js";
import {
  handleMediaCheck,
  handleMediaImport,
  handleMediaSync,
  handleUpdateApply,
  handleUpdateCheck,
  handleUpdateDownload,
  handleUpdateInfo,
  handleUpdateOpenRelease,
  handleUpdateSettings,
  MAX_MEDIA_PACK_BASE64_BODY,
  MAX_MEDIA_PACK_RAW_BYTES,
  type UpdateRouteAdapter,
} from "../../core/routes/update.js";
import {
  applyStagedUpdate,
  checkMediaUpdates,
  collectManifestAssetPaths,
  detectRuntimeEnv,
  downloadAndVerifyUpdate,
  hasLocalMediaAsset,
  importOfflineMediaPack,
  mediaOverrideDir,
  readJsonIfExists,
  readMergedManifest,
  readStagedUpdate,
  readUpdateSettings,
  syncMediaUpdates,
  writeUpdateSettings,
  type RuntimeEnvInfo,
} from "../../core/update/index.js";
import type { Router } from "../http.js";
import type { AppDeps } from "../index.js";
import { openExternalUrl } from "../open-window.js";

function resolveRuntime(deps: AppDeps) {
  return (
    deps.runtime ??
    detectRuntimeEnv({
      dataDir: deps.dataDir,
      webDir: deps.webDir ?? "",
    })
  );
}

function getMediaStats(webDir: string, dataDir: string) {
  const builtin = readMergedManifest(webDir, undefined);
  const builtinAssets = collectManifestAssetPaths(builtin).filter((rel) => hasLocalMediaAsset(webDir, undefined, rel));
  let overrideFiles = 0;
  const overrideRoot = dataDir && dataDir !== ":memory:" ? mediaOverrideDir(dataDir) : "";
  if (overrideRoot && fs.existsSync(overrideRoot)) {
    const merged = readMergedManifest(webDir, dataDir);
    for (const rel of collectManifestAssetPaths(merged)) {
      if (fs.existsSync(path.join(overrideRoot, rel))) {
        overrideFiles += 1;
      }
    }
  }
  const hasRemoteUpMap = overrideRoot !== "" && readJsonIfExists(path.join(overrideRoot, "up-map.json")) !== null;
  return {
    builtinCount: builtinAssets.length,
    overrideCount: overrideFiles,
    hasRemoteUpMap,
  };
}

function createServerUpdateAdapter(deps: AppDeps): UpdateRouteAdapter<RuntimeEnvInfo> {
  const assertDisk = (msg: string) => {
    if (deps.dataDir === ":memory:") {
      throw new ApiRouteError(400, "bad_request", msg);
    }
  };

  return {
    version: deps.version,
    fetch: deps.fetch,
    jobs: deps.jobs,
    getRuntime: () => resolveRuntime(deps),
    readSettings: () => readUpdateSettings(deps.dataDir, deps.version),
    writeSettings: (next) => writeUpdateSettings(deps.dataDir, next, deps.version),
    getStagedUpdate: () => readStagedUpdate(deps.dataDir),
    getMediaStats: () => {
      const runtime = resolveRuntime(deps);
      return getMediaStats(deps.webDir ?? runtime.webDir, deps.dataDir);
    },
    allowedTargetModes: ["tauri-nsis", "tauri-portable", "cli-portable", "source"],
    defaultTagName: (v) => `v${v}`,
    assertCanDownload: () => assertDisk("内存数据库模式不支持下载更新包"),
    downloadUpdate: ({ version, tagName, targetMode, settings, onProgress }) =>
      downloadAndVerifyUpdate({
        version,
        tagName,
        targetMode,
        runtime: resolveRuntime(deps),
        settings,
        dataDir: deps.dataDir,
        fetch: deps.fetch,
        onProgress,
      }),
    assertCanApply: () => assertDisk("内存数据库模式不支持原地更新"),
    applyUpdate: (staged) =>
      Promise.resolve(
        applyStagedUpdate({
          staged,
          runtime: resolveRuntime(deps),
          store: deps.store,
          dataDir: deps.dataDir,
          parentPid: deps.parentPid,
          spawnDetached: deps.spawnDetached,
          requestShutdown: () => {
            if (deps.requestShutdown) {
              const timer = setTimeout(() => {
                deps.requestShutdown?.();
              }, 150);
              timer.unref?.();
            }
          },
        }),
      ),
    openReleasePage: (url) => {
      (deps.openExternal ?? openExternalUrl)(url);
      return true;
    },
    checkMedia: ({ settings, ref }) => {
      const runtime = resolveRuntime(deps);
      return checkMediaUpdates({
        dataDir: deps.dataDir,
        webDir: deps.webDir ?? runtime.webDir,
        settings,
        ref,
        fetch: deps.fetch,
      });
    },
    assertCanSyncMedia: () => assertDisk("内存数据库模式不支持同步图片资源"),
    syncMedia: ({ settings, ref, onProgress }) => {
      const runtime = resolveRuntime(deps);
      return syncMediaUpdates({
        dataDir: deps.dataDir,
        webDir: deps.webDir ?? runtime.webDir,
        settings,
        ref,
        fetch: deps.fetch,
        onProgress,
      });
    },
    assertCanImportMedia: () => assertDisk("内存数据库模式不支持导入离线资源包"),
    importMedia: async ({ cleanBase64 }) => {
      const zipBuffer = Buffer.from(cleanBase64, "base64");
      if (zipBuffer.length === 0 || zipBuffer.length > MAX_MEDIA_PACK_RAW_BYTES) {
        throw new ApiRouteError(400, "bad_request", "离线压缩包大小无效或超过 64 MB 上限");
      }
      const runtime = resolveRuntime(deps);
      return importOfflineMediaPack({
        dataDir: deps.dataDir,
        webDir: deps.webDir ?? runtime.webDir,
        zipBuffer,
      });
    },
  };
}

export function register(router: Router, deps: AppDeps): void {
  const adapter = createServerUpdateAdapter(deps);

  router.get("/api/update/info", () => handleUpdateInfo(adapter));

  router.add("PUT", "/api/update/settings", async (c) => {
    const body = await c.json<{ mirror?: unknown; customMirror?: unknown; includePrerelease?: unknown }>();
    return handleUpdateSettings(adapter, body);
  });

  router.post("/api/update/check", async (c) => {
    const body = await c.json<{ mirror?: unknown; customMirror?: unknown; includePrerelease?: unknown }>();
    return handleUpdateCheck(adapter, body);
  });

  router.post("/api/update/download", async (c) => {
    const body = await c.json<{
      version?: unknown;
      tagName?: unknown;
      targetMode?: unknown;
      mirror?: unknown;
      customMirror?: unknown;
      includePrerelease?: unknown;
    }>();
    return handleUpdateDownload(adapter, body);
  });

  router.post("/api/update/apply", async (c) => {
    const body = await c.json<{ version?: unknown }>();
    return handleUpdateApply(adapter, body);
  });

  router.post("/api/update/open-release", async (c) => {
    const body = await c.json<{ releaseUrl?: unknown }>();
    return handleUpdateOpenRelease(adapter, body);
  });

  router.post("/api/media/check", async (c) => {
    const body = await c.json<{ ref?: unknown; mirror?: unknown; customMirror?: unknown }>();
    return handleMediaCheck(adapter, body);
  });

  router.post("/api/media/sync", async (c) => {
    const body = await c.json<{ ref?: unknown; mirror?: unknown; customMirror?: unknown }>();
    return handleMediaSync(adapter, body);
  });

  router.post("/api/media/import", async (c) => {
    const body = await c.json<{ dataBase64?: unknown; fileName?: unknown }>(MAX_MEDIA_PACK_BASE64_BODY);
    return handleMediaImport(adapter, body);
  });
}
