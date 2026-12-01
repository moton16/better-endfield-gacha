import type { StagedUpdateInfo } from "../core/update/types.js";
import type { MobileVaultRecord } from "./vault.js";

export interface MobileUpdatePersistedState {
  settingsJson?: string;
  builtinManifestJson?: string;
  overrideManifestJson?: string;
  remoteUpMapJson?: string;
  localOverridePaths: string[];
  staged?: StagedUpdateInfo | null;
}

export interface MobileDownloadUrlCandidate {
  label: string;
  url: string;
}

export interface MobileZipImportOutput {
  addedAssets: string[];
  explicitManifestJson?: string;
  upMapJson?: string;
  failed: Array<{ path: string; reason: string }>;
}

export interface MobileUpdateBridge {
  readState(): Promise<MobileUpdatePersistedState>;
  writeSettings(settingsJson: string): Promise<void>;
  writeMediaOverrides(
    files: Array<{ relPath: string; base64: string }>,
    deltaManifestJson: string,
  ): Promise<void>;
  writeRemoteUpMap(remoteUpMapJson: string): Promise<void>;
  importMediaZip(zipBase64: string): Promise<MobileZipImportOutput>;
  downloadAndStageApk(opts: {
    version: string;
    tagName: string;
    assetName: string;
    candidateUrls: MobileDownloadUrlCandidate[];
    sha256CandidateUrls: MobileDownloadUrlCandidate[];
  }): Promise<StagedUpdateInfo>;
  installStagedApk(opts: { version: string }): Promise<{ started: boolean; message: string }>;
  openReleasePage(url: string): Promise<boolean>;
}

/**
 * 移动端原生桥接契约（由 Android `BegNativeAndroid` 或测试桩挂载）。
 */
export interface NativeMobileBridge {
  fetch?: typeof fetch;
  fetchBytes?: (url: string) => Promise<{ status: number; bodyBase64: string }>;
  loadSnapshot?: () => Promise<unknown>;
  saveSnapshot?: (snapshot: unknown) => Promise<void>;
  vault?: {
    readAll(): Promise<MobileVaultRecord[]>;
    writeAll(entries: MobileVaultRecord[]): Promise<void>;
    clearAll(): Promise<void>;
  };
  openPassportLogin?: (provider: "hypergryph" | "gryphline") => Promise<string | null>;
  shareExportFile?: (opts: { filename: string; mime: string; text: string }) => Promise<boolean>;
  /** 逐张写入 `cacheDir/exports/`（`reset` 为 true 时先清理旧分享图），避免单次巨型 JSON 传参 OOM */
  saveExportImagePart?: (opts: { filename: string; base64: string; reset?: boolean }) => Promise<boolean>;
  /** 对已落盘的多张图片发起一次系统分享（单图 ACTION_SEND / 多图 ACTION_SEND_MULTIPLE） */
  shareExportImages?: (opts: { filenames: string[] }) => Promise<boolean>;
  update?: MobileUpdateBridge;
}
