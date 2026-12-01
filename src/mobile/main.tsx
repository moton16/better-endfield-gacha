import { render } from "preact";
import { VERSION } from "../version.js";
import { parseRepoSlug } from "../core/update/mirrors-pure.js";
import { App } from "../web/App.js";
import { setApiTransport } from "../web/api/client.js";
import { setPlatformCapabilities } from "../web/lib/platform.js";
import "../web/styles/tokens.css";
import "../web/styles/base.css";
import "../web/styles/components.css";
import "./mobile.css";
import type { MobileUpdatePersistedState, NativeMobileBridge } from "./bridge-types.js";
import { createAndroidNativeBridge } from "./native-bridge.js";
import { createMobileTransport } from "./router.js";
import { MobileStore } from "./store.js";
import { MobileVault } from "./vault.js";

export type { NativeMobileBridge };

declare const __BEG_MOBILE_REPO__: string | undefined;

declare global {
  interface Window {
    __BEG_NATIVE__?: NativeMobileBridge;
  }
}

async function downloadTextFallback(opts: { filename: string; mime: string; text: string }): Promise<boolean> {
  const blob = new Blob([opts.text], { type: opts.mime });
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), { href: url, download: opts.filename });
  a.click();
  URL.revokeObjectURL(url);
  return true;
}

export const MOBILE_VERSION = VERSION;

/** 非原生浏览器预览：逐张 `<a download>`（data URL 不经 CSP img-src 约束） */
async function downloadImagesFallback(opts: { filenames: string[]; images: string[] }): Promise<boolean> {
  opts.images.forEach((b64, i) => {
    const a = Object.assign(document.createElement("a"), {
      href: `data:image/png;base64,${b64}`,
      download: opts.filenames[i] ?? `beg-share-${i + 1}.png`,
    });
    a.click();
  });
  return true;
}

async function bootstrapMobile(): Promise<void> {
  const native = window.__BEG_NATIVE__ ?? createAndroidNativeBridge();
  const store = new MobileStore(native?.saveSnapshot ? (snap) => native.saveSnapshot!(snap) : undefined);

  if (native?.loadSnapshot) {
    try {
      const snap = await native.loadSnapshot();
      store.loadSnapshot(snap);
    } catch {
      // 忽略损坏快照，视为空库
    }
  }

  let initialUpdateState: MobileUpdatePersistedState | undefined;
  let initialSettingsJson: string | undefined;
  if (native?.update) {
    try {
      initialUpdateState = await native.update.readState();
      initialSettingsJson = initialUpdateState?.settingsJson;
    } catch {
      // 忽略未初始化或损坏的热更状态
    }
  }

  const repo =
    parseRepoSlug(typeof __BEG_MOBILE_REPO__ !== "undefined" ? __BEG_MOBILE_REPO__ : undefined) ?? {
      owner: "Vodyanitsaaa",
      name: "better-endfield-gacha",
    };

  const vault = new MobileVault(native?.vault);
  const shareExportFile = native?.shareExportFile ?? downloadTextFallback;
  const shareExportImages =
    native?.saveExportImagePart && native.shareExportImages
      ? async (opts: { filenames: string[]; images: string[] }): Promise<boolean> => {
          // 逐张写入，避免单次大 JSON 传参；首张携带 reset 以清理旧分享图
          for (let i = 0; i < opts.images.length; i++) {
            await native.saveExportImagePart!({
              filename: opts.filenames[i]!,
              base64: opts.images[i]!,
              reset: i === 0,
            });
          }
          return native.shareExportImages!({ filenames: opts.filenames });
        }
      : downloadImagesFallback;

  setPlatformCapabilities({
    isMobile: true,
    hasCacheRoute: false,
    hasOpenFolder: false,
    hasSelfUpdate: true,
    openPassportLogin: native?.openPassportLogin,
    shareExportFile,
  });

  setApiTransport(
    createMobileTransport({
      store,
      vault,
      version: MOBILE_VERSION,
      repo,
      fetch: native?.fetch,
      fetchBytes: native?.fetchBytes,
      update: native?.update,
      initialUpdateState,
      initialSettingsJson,
      onShareExport: shareExportFile,
      onShareExportImages: shareExportImages,
    }),
  );

  const root = document.getElementById("app");
  if (root) {
    render(<App />, root);
  }
}

void bootstrapMobile();
