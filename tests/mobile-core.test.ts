import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { build } from "vite";
import { describe, expect, it } from "vitest";
import { analyzeAccount, analyzeAccountCore } from "../src/core/analysis/index.js";
import { fingerprint, redact } from "../src/core/redact.js";
import { GachaStore } from "../src/core/storage/store.js";
import type { AccountRow, GachaRecord, PoolInfo } from "../src/core/types.js";
import { createMobileTransport } from "../src/mobile/router.js";
import { createAndroidNativeBridge } from "../src/mobile/native-bridge.js";
import { MobileStore } from "../src/mobile/store.js";
import { MobileVault } from "../src/mobile/vault.js";
import type {
  AccountAnalysis,
  AccountSummary,
  ExportSaveResponse,
  ImportResponse,
  PassportInspectResponse,
  SyncJob,
} from "../src/web/api/types.js";

function nodeSha256Prefix(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex").slice(0, 8);
}

describe("pure TS redact parity with node:crypto", () => {
  it("matches SHA-256 prefix across empty, ASCII, multibyte UTF-8, and multi-block inputs", () => {
    const samples = [
      "",
      "synth_token_12345",
      "管理员_终末地_测试Token_🔒",
      "a".repeat(55),
      "a".repeat(56),
      "a".repeat(64),
      "中文长文本".repeat(30),
    ];
    for (const s of samples) {
      const expected = nodeSha256Prefix(s);
      expect(fingerprint(s)).toBe(expected);
      expect(redact(s)).toBe(`<LEN=${s.length}, SHA256_PREFIX=${expected}>`);
    }
  });
});

describe("MobileStore parity & MobileRouter Route-B flow", () => {
  it("matches GachaStore + analyzeAccount output on identical records and snapshot round-trip", () => {
    const acc: AccountRow = {
      accountKey: "cn_1_uid100_role200",
      region: "cn",
      channelMasterId: "1",
      bindingUid: "uid100",
      roleId: "role200",
      nickname: "合成管理员",
      serverId: "1",
      serverName: "国服",
      channelName: "官服",
      source: "passport",
      updatedAt: 1700000000000,
    };
    const pool: PoolInfo = {
      poolId: "special_1_0_1",
      gachaType: "char",
      poolName: "熔火测试寻访",
      poolType: "E_CharacterGachaPoolType_Special",
      up6Ids: ["chr_0016_laevat"],
      versionNum: "1.0",
    };
    const records: GachaRecord[] = [
      {
        type: "char",
        feed: "char:E_CharacterGachaPoolType_Special",
        poolType: "E_CharacterGachaPoolType_Special",
        poolId: "special_1_0_1",
        poolName: "熔火测试寻访",
        itemId: "chr_0016_laevat",
        itemName: "莱万汀",
        itemSubType: "",
        rarity: 6,
        isFree: false,
        isNew: true,
        gachaTs: "1700000001000",
        seqId: "10",
        kind: "draw",
      },
      {
        type: "char",
        feed: "char:E_CharacterGachaPoolType_Special",
        poolType: "E_CharacterGachaPoolType_Special",
        poolId: "special_1_0_1",
        poolName: "熔火测试寻访",
        itemId: "chr_0005_chen",
        itemName: "陈千语",
        itemSubType: "",
        rarity: 5,
        isFree: false,
        isNew: true,
        gachaTs: "1700000000500",
        seqId: "2",
        kind: "draw",
      },
    ];

    const sqliteStore = GachaStore.open(":memory:");
    const mobileStore = new MobileStore();
    try {
      sqliteStore.upsertAccount(acc);
      sqliteStore.upsertPool(pool);
      expect(sqliteStore.insertRecords(acc.accountKey, records)).toBe(2);
      expect(sqliteStore.insertRecords(acc.accountKey, records)).toBe(0);

      mobileStore.upsertAccount(acc);
      mobileStore.upsertPool(pool);
      expect(mobileStore.insertRecords(acc.accountKey, records)).toBe(2);
      expect(mobileStore.insertRecords(acc.accountKey, records)).toBe(0);

      expect(mobileStore.maxSeqId(acc.accountKey, "char:E_CharacterGachaPoolType_Special")).toBe("10");

      const snap = mobileStore.exportSnapshot();
      const restored = new MobileStore();
      restored.loadSnapshot(snap);

      const now = 1700001234567;
      const a1 = analyzeAccount({
        accountKey: acc.accountKey,
        records: sqliteStore.getRecords(acc.accountKey),
        pools: sqliteStore.getAllPools(),
        rerunChar: sqliteStore.getRerunCounts(acc.accountKey, "char"),
        rerunWeapon: sqliteStore.getRerunCounts(acc.accountKey, "weapon"),
        now,
      });
      const a2 = analyzeAccountCore({
        accountKey: acc.accountKey,
        records: restored.getRecords(acc.accountKey),
        pools: restored.getAllPools(),
        rerunChar: restored.getRerunCounts(acc.accountKey, "char"),
        rerunWeapon: restored.getRerunCounts(acc.accountKey, "weapon"),
        now,
      });
      expect(a2).toEqual(a1);
    } finally {
      sqliteStore.close();
    }
  });

  it("handles Route-B passport inspect, sync, analysis, export, and import via in-app transport", async () => {
    const fakeFetch: typeof fetch = async (input) => {
      const url = String(input);
      const jsonOk = (body: unknown) =>
        new Response(JSON.stringify(body), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      if (url.includes("/user/oauth2/v2/grant")) {
        return jsonOk({ status: 0, data: { token: "oauth_synth_1" } });
      }
      if (url.includes("/account/binding/v1/binding_list")) {
        return jsonOk({
          status: 0,
          data: {
            list: [
              {
                appCode: "endfield",
                bindingList: [
                  {
                    uid: "bind_synth_1",
                    channelMasterId: "1",
                    channelName: "官服",
                    isOfficial: true,
                    isDefault: true,
                    isDeleted: false,
                    isBanned: false,
                    roles: [
                      {
                        roleId: "role_synth_1",
                        nickName: "合成测试",
                        serverId: "1",
                        serverName: "国服",
                        level: 50,
                        isDefault: true,
                        isBanned: false,
                      },
                    ],
                  },
                ],
              },
            ],
          },
        });
      }
      if (url.includes("/account/binding/v1/u8_token_by_uid")) {
        return jsonOk({ status: 0, data: { token: "u8_synth_1" } });
      }
      if (url.includes("/game/role/v1/query_role_list")) {
        return jsonOk({
          status: 0,
          data: {
            uid: "bind_synth_1",
            roles: [{ roleId: "role_synth_1", nickName: "合成测试", serverId: "1", serverName: "国服" }],
          },
        });
      }
      if (url.includes("/api/record/char/meta")) {
        return jsonOk({ code: 0, data: { pool_types: ["E_CharacterGachaPoolType_Special"] } });
      }
      if (url.includes("/api/record/char?")) {
        if (!url.includes("pool_type=E_CharacterGachaPoolType_Special")) {
          return jsonOk({ code: 0, data: { list: [], hasMore: false } });
        }
        return jsonOk({
          code: 0,
          data: {
            list: [
              {
                poolId: "special_1_0_1",
                poolName: "熔火测试",
                charId: "chr_0016_laevat",
                charName: "莱万汀",
                rarity: 6,
                isFree: false,
                isNew: true,
                gachaTs: "1700000002000",
                seqId: "101",
                kind: "draw",
              },
            ],
            hasMore: false,
          },
        });
      }
      if (url.includes("/api/record/weapon/pool")) {
        return jsonOk({ code: 0, data: { list: [] } });
      }
      if (url.includes("/api/record/rerun_count")) {
        return jsonOk({ code: 0, data: { list: [] } });
      }
      if (url.includes("/api/content")) {
        return jsonOk({
          code: 0,
          data: {
            pool: {
              pool_id: "special_1_0_1",
              pool_gacha_type: "char",
              pool_name: "熔火测试",
              pool_type: "E_CharacterGachaPoolType_Special",
              up6_name: "莱万汀",
              version_num: "1.0",
            },
          },
        });
      }
      return new Response("Not Found", { status: 404 });
    };

    let persistedCount = 0;
    let exportedText = "";
    const store = new MobileStore(() => {
      persistedCount += 1;
    });
    const vault = new MobileVault();
    const transport = createMobileTransport({
      store,
      vault,
      fetch: fakeFetch,
      sleep: async () => {},
      onShareExport: async (o) => {
        exportedText = o.text;
        return true;
      },
    });

    await expect(transport("/api/sync", { method: "POST", body: { mode: "cache" } })).rejects.toMatchObject({
      status: 400,
    });

    const inspect = (await transport("/api/passport/inspect", {
      method: "POST",
      body: { input: "hy_synth_token_1234567890", provider: "hypergryph", save: true },
    })) as PassportInspectResponse;
    expect(inspect.vaultId).toBeTruthy();
    expect(inspect.bindings).toHaveLength(1);

    const { jobId } = (await transport("/api/sync", {
      method: "POST",
      body: { mode: "passport", vaultId: inspect.vaultId },
    })) as { jobId: string };

    let job: SyncJob | null = null;
    for (let i = 0; i < 30; i++) {
      job = (await transport(`/api/jobs/${jobId}`, {})) as SyncJob;
      if (job.state !== "running") break;
      await new Promise((r) => setTimeout(r, 10));
    }
    expect(job?.state).toBe("done");
    expect(persistedCount).toBeGreaterThan(0);

    const accounts = (await transport("/api/accounts", {})) as AccountSummary[];
    expect(accounts).toHaveLength(1);
    expect(accounts[0]!.counts.draws).toBe(1);

    const analysis = (await transport(
      `/api/accounts/${encodeURIComponent(accounts[0]!.accountKey)}/analysis`,
      {},
    )) as AccountAnalysis;
    expect(analysis.global?.totalDraws).toBe(1);

    const exp = (await transport("/api/export/save", {
      method: "POST",
      body: { format: "json" },
    })) as ExportSaveResponse;
    expect(exp.records).toBe(1);
    expect(exportedText).toContain("better-endfield-gacha/v1");

    const impStore = new MobileStore();
    const impTransport = createMobileTransport({ store: impStore, vault: new MobileVault() });
    const imp = (await impTransport("/api/import", {
      method: "POST",
      body: { text: exportedText, format: "v1", apply: true },
    })) as ImportResponse;
    expect(imp.applied).toBe(true);
    expect(imp.plans[0]?.added).toBe(1);

    const del = (await impTransport(`/api/accounts/${encodeURIComponent(accounts[0]!.accountKey)}`, {
      method: "DELETE",
    })) as { accountKey: string; deleted: boolean; records: number; backup?: string };
    expect(del.deleted).toBe(true);
    expect(del.records).toBe(1);
    expect(del.backup).toBeTruthy();
    expect(impStore.listAccounts()).toHaveLength(0);
  });

  it("builds mobile bundle cleanly via vite.mobile.config.ts without Node built-ins", async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    const outDir = path.resolve("dist-mobile");
    try {
      await build({
        configFile: path.resolve("vite.mobile.config.ts"),
        mode: "production",
        logLevel: "silent",
      });
    } finally {
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
    }

    expect(fs.existsSync(path.join(outDir, "index.html"))).toBe(true);
    expect(fs.existsSync(path.join(outDir, "media", "manifest.json"))).toBe(true);
  });

  it("wires Android JavascriptInterface callbacks into NativeMobileBridge", async () => {
    const g = globalThis as unknown as { window?: unknown };
    const prevWindow = g.window;
    const win: Record<string, unknown> = {};
    g.window = win;

    const calls: Array<{ action: string; payload: Record<string, unknown> }> = [];
    win.BegNativeAndroid = {
      postRequest(reqId: string, action: string, payloadJson: string) {
        const payload = JSON.parse(payloadJson) as Record<string, unknown>;
        calls.push({ action, payload });
        const cb = win.__begNativeCallback as (id: string, res: string) => void;
        if (action === "httpFetch") {
          cb(reqId, JSON.stringify({ ok: true, data: { status: 200, statusText: "OK", bodyText: '{"ok":1}' } }));
        } else if (action === "openPassportLogin") {
          cb(reqId, JSON.stringify({ ok: true, data: "hy_synth_webview_tok" }));
        } else {
          cb(reqId, JSON.stringify({ ok: true, data: null }));
        }
      },
    };

    try {
      const bridge = createAndroidNativeBridge();
      expect(bridge).toBeDefined();
      const res = await bridge!.fetch!("https://as.hypergryph.com/test", { method: "POST", body: "{}" });
      expect(res.status).toBe(200);
      expect(await res.text()).toBe('{"ok":1}');
      expect(await bridge!.openPassportLogin!("hypergryph")).toBe("hy_synth_webview_tok");
      expect(bridge!.update).toBeDefined();
      expect(calls.map((c) => c.action)).toEqual(["httpFetch", "openPassportLogin"]);
    } finally {
      if (prevWindow === undefined) delete g.window;
      else g.window = prevWindow;
    }
  });

  it("supports mobile update checks, mirror settings, APK download/install bridge, and live media/UP hot-patching", async () => {
    const store = new MobileStore();
    const acc: AccountRow = {
      accountKey: "cn_1_uid777_role777",
      region: "cn",
      channelMasterId: "1",
      bindingUid: "uid777",
      roleId: "role777",
      nickname: "热更测试员",
      serverId: "1",
      serverName: "国服",
      channelName: "官服",
      source: "passport",
      updatedAt: 1700000000000,
    };
    store.upsertAccount(acc);
    store.upsertPool({
      poolId: "special_9_9_1",
      gachaType: "char",
      poolName: "未来特许池",
      poolType: "E_CharacterGachaPoolType_Special",
      up6Ids: [],
      versionNum: "9.9",
    });
    store.insertRecords(acc.accountKey, [
      {
        feed: "char:E_CharacterGachaPoolType_Special",
        poolId: "special_9_9_1",
        poolName: "未来特许池",
        poolType: "E_CharacterGachaPoolType_Special",
        itemId: "chr_9999_future",
        itemName: "未来干员",
        itemSubType: "",
        rarity: 6,
        isFree: false,
        isNew: true,
        gachaTs: "1700000001000",
        seqId: "1",
        kind: "draw",
        type: "char",
      },
    ]);

    const fakeWebpHeader = Buffer.from("RIFF\x10\x00\x00\x00WEBPVP8 ", "ascii");
    const fakeWebpB64 = Buffer.concat([fakeWebpHeader, Buffer.from("TESTDATA")]).toString("base64");
    const savedOverrides: string[] = [];
    let persistedSettings = "";
    let persistedUpMap = "";
    let installedVer = "";

    const stubFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("/releases.atom")) {
        return new Response(
          `<?xml version="1.0" encoding="UTF-8"?><feed xmlns="http://www.w3.org/2005/Atom"><entry><id>tag:github.com,2008:Repository/1/android-v0.3.0</id><updated>2026-11-28T06:00:00Z</updated><link rel="alternate" href="https://github.com/Vodyanitsaaa/better-endfield-gacha/releases/tag/android-v0.3.0"/><title>android-v0.3.0</title><content type="html">Mobile fix</content></entry></feed>`,
          { status: 200 },
        );
      }
      if (url.endsWith("src/web/public/media/manifest.json")) {
        return new Response(
          JSON.stringify({
            version: 2,
            chars: ["chr_0016_laevat", "chr_9999_future"],
            weapons: [],
            boxes: [],
            currency: [],
            avatars: [],
            banners: {},
            itemAlias: {},
          }),
          { status: 200 },
        );
      }
      if (url.endsWith("src/core/data/up-map.json")) {
        return new Response(JSON.stringify({ special_9_9_1: { up6Ids: ["chr_9999_future"] } }), { status: 200 });
      }
      return new Response("not found", { status: 404 });
    };

    const transport = createMobileTransport({
      store,
      vault: new MobileVault(),
      version: "0.1.0",
      repo: { owner: "Vodyanitsaaa", name: "better-endfield-gacha" },
      fetch: stubFetch,
      fetchBytes: async (url) => {
        if (url.endsWith("chr_9999_future.webp")) {
          return { status: 200, bodyBase64: fakeWebpB64 };
        }
        return { status: 404, bodyBase64: "" };
      },
      initialUpdateState: {
        builtinManifestJson: JSON.stringify({
          version: 1,
          chars: ["chr_0016_laevat"],
          weapons: [],
          boxes: [],
          currency: [],
          avatars: [],
          banners: {},
          itemAlias: {},
        }),
        localOverridePaths: [],
      },
      update: {
        readState: async () => ({ localOverridePaths: savedOverrides }),
        writeSettings: async (json) => {
          persistedSettings = json;
        },
        writeMediaOverrides: async (files, delta) => {
          for (const f of files) savedOverrides.push(f.relPath);
          expect(JSON.parse(delta).chars).toEqual(["chr_9999_future"]);
        },
        writeRemoteUpMap: async (json) => {
          persistedUpMap = json;
        },
        importMediaZip: async () => ({
          addedAssets: ["weapons/wpn_zip_01.webp"],
          upMapJson: JSON.stringify({ weaponbox_zip: { up6Ids: ["wpn_zip_01"] } }),
          failed: [],
        }),
        downloadAndStageApk: async (opts) => ({
          version: opts.version,
          tagName: opts.tagName,
          assetName: opts.assetName,
          filePath: "/cache/updates/" + opts.assetName,
          sha256: "a".repeat(64),
          size: 7_800_000,
          mode: "android-apk",
          mirrorUsed: opts.candidateUrls[0]!.label,
          stagedAt: Date.now(),
        }),
        installStagedApk: async (opts) => {
          installedVer = opts.version;
          return { started: true, message: "ok" };
        },
        openReleasePage: async () => true,
      },
    });

    const info = (await transport("/api/update/info", { method: "GET" })) as {
      runtime: { mode: string; canApplyInPlace: boolean };
      mediaStats: { builtinCount: number; overrideCount: number; hasRemoteUpMap: boolean };
    };
    expect(info.runtime.mode).toBe("android-apk");
    expect(info.runtime.canApplyInPlace).toBe(true);
    expect(info.mediaStats).toEqual({ builtinCount: 1, overrideCount: 0, hasRemoteUpMap: false });

    await transport("/api/update/settings", {
      method: "PUT",
      body: { mirror: "ghfast", includePrerelease: false },
    });
    expect(JSON.parse(persistedSettings).mirror).toBe("ghfast");

    const checkRes = (await transport("/api/update/check", {
      method: "POST",
      body: {},
    })) as { hasUpdate: boolean; latestVersion: string; assetName: string };
    expect(checkRes.hasUpdate).toBe(true);
    expect(checkRes.latestVersion).toBe("0.3.0");
    expect(checkRes.assetName).toBe("better-endfield-gacha-0.3.0-android.apk");

    const { jobId: mediaJobId } = (await transport("/api/media/sync", {
      method: "POST",
      body: {},
    })) as { jobId: string };
    let mediaJob: SyncJob;
    for (let i = 0; i < 40; i++) {
      mediaJob = (await transport(`/api/jobs/${mediaJobId}`, { method: "GET" })) as SyncJob;
      if (mediaJob.state !== "running") break;
      await new Promise((r) => setTimeout(r, 10));
    }
    expect(mediaJob!.state).toBe("done");
    expect(savedOverrides).toEqual(["chars/chr_9999_future.webp"]);
    expect(persistedUpMap).toContain("special_9_9_1");

    // Hot-patched UP map takes effect immediately in analysis!
    const analysis = (await transport(`/api/accounts/${encodeURIComponent(acc.accountKey)}/analysis`, {
      method: "GET",
    })) as AccountAnalysis;
    expect(analysis.groups[0]!.upKnown).toBe(true);
    expect(analysis.groups[0]!.hits[0]!.isUp).toBe(true);

    // Offline zip import + APK download/apply
    const zipImport = (await transport("/api/media/import", {
      method: "POST",
      body: { fileName: "pack.zip", dataBase64: Buffer.from("PK").toString("base64") },
    })) as { downloaded: number; updatedUpPools: string[] };
    expect(zipImport.downloaded).toBe(1);
    expect(zipImport.updatedUpPools).toEqual(["weaponbox_zip"]);

    const { jobId: dlJobId } = (await transport("/api/update/download", {
      method: "POST",
      body: { version: "0.3.0", tagName: "android-v0.3.0" },
    })) as { jobId: string };
    for (let i = 0; i < 40; i++) {
      const j = (await transport(`/api/jobs/${dlJobId}`, { method: "GET" })) as SyncJob;
      if (j.state !== "running") break;
      await new Promise((r) => setTimeout(r, 10));
    }
    const applied = (await transport("/api/update/apply", {
      method: "POST",
      body: { version: "0.3.0" },
    })) as { started: boolean; version: string };
    expect(applied.started).toBe(true);
    expect(installedVer).toBe("0.3.0");
  });

  it("supports MobileStore prefs + v1 backward compat, analysis range filter, and /api/export/image bridge", async () => {
    const store = new MobileStore();
    // 旧版 v1 快照缺少 prefs 字段 -> 优雅回退默认值
    store.loadSnapshot({
      version: 1,
      accounts: [],
      records: [],
      pools: [],
      rerunCounts: [],
      avatars: [],
    });
    expect(store.getPrefs()).toEqual({ privacy: true, lastAccountKey: "", showFiveStar: false });

    const acc: AccountRow = {
      accountKey: "cn_2_MOB_UID_MOB_ROLE",
      region: "cn",
      channelMasterId: "2",
      bindingUid: "MOB_UID",
      roleId: "MOB_ROLE",
      nickname: "移动测试",
      serverId: "1",
      serverName: "China",
      channelName: "bilibili服",
      source: "passport",
      updatedAt: 1760000090000,
    };
    store.upsertAccount(acc);
    store.insertRecords(acc.accountKey, [
      {
        type: "char",
        feed: "char:E_CharacterGachaPoolType_Special",
        poolType: "E_CharacterGachaPoolType_Special",
        poolId: "sp_m",
        poolName: "移动测试池",
        itemId: "chr_1",
        itemName: "测试干员",
        itemSubType: "",
        rarity: 6,
        isFree: false,
        isNew: true,
        gachaTs: "1760000010000",
        seqId: "1",
        kind: "draw",
      },
      {
        type: "char",
        feed: "char:E_CharacterGachaPoolType_Special",
        poolType: "E_CharacterGachaPoolType_Special",
        poolId: "sp_m",
        poolName: "移动测试池",
        itemId: "chr_4",
        itemName: "四星",
        itemSubType: "",
        rarity: 4,
        isFree: false,
        isNew: false,
        gachaTs: "1760000090000",
        seqId: "2",
        kind: "draw",
      },
    ]);

    const sharedBatches: Array<{ filenames: string[]; images: string[] }> = [];
    const transport = createMobileTransport({
      store,
      vault: new MobileVault(),
      onShareExportImages: async (opts) => {
        sharedBatches.push(opts);
        return true;
      },
    });

    const putPrefs = (await transport("/api/prefs", {
      method: "PUT",
      body: { privacy: false, lastAccountKey: acc.accountKey, showFiveStar: true },
    })) as { privacy: boolean; lastAccountKey: string; showFiveStar: boolean };
    expect(putPrefs).toEqual({ privacy: false, lastAccountKey: acc.accountKey, showFiveStar: true });

    const snap = store.exportSnapshot();
    expect(snap.version).toBe(1);
    expect(snap.prefs).toEqual(putPrefs);

    const ranged = (await transport(
      `/api/accounts/${encodeURIComponent(acc.accountKey)}/analysis?from=1760000050000&to=1760000099000`,
      { method: "GET" },
    )) as AccountAnalysis;
    expect(ranged.global?.totalDraws).toBe(1);
    expect(ranged.groups[0]?.pending).toBe(1);

    const pngB64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x00]).toString("base64");
    const imgRes = (await transport("/api/export/image", {
      method: "POST",
      body: { images: [pngB64, pngB64] },
    })) as { count: number; files: string[] };
    expect(imgRes.count).toBe(2);
    expect(sharedBatches).toHaveLength(1);
    expect(sharedBatches[0]!.filenames).toHaveLength(2);

    // 删号同步清理 lastAccountKey
    await transport(`/api/accounts/${encodeURIComponent(acc.accountKey)}`, { method: "DELETE" });
    expect(store.getPrefs().lastAccountKey).toBe("");
  });

  it("enforces converged validation and merge-restore parity across records, import, passport/qr, and backup/restore", async () => {
    const store = new MobileStore();
    const acc: AccountRow = {
      accountKey: "cn_2_CONV_UID_CONV_ROLE",
      region: "cn",
      channelMasterId: "2",
      bindingUid: "CONV_UID",
      roleId: "CONV_ROLE",
      nickname: "收敛测试",
      serverId: "1",
      serverName: "China",
      channelName: "bilibili服",
      source: "passport",
      updatedAt: 1760000000000,
    };
    store.upsertAccount(acc);
    store.upsertPool({
      poolId: "special_1_0_1",
      gachaType: "char",
      poolName: "熔火灼痕",
      poolType: "E_CharacterGachaPoolType_Special",
      up6Ids: ["chr_0016_laevat"],
      versionNum: "1.0",
    });
    store.insertRecords(acc.accountKey, [
      {
        type: "char",
        feed: "char:E_CharacterGachaPoolType_Special",
        poolType: "E_CharacterGachaPoolType_Special",
        poolId: "special_1_0_1",
        poolName: "熔火灼痕",
        itemId: "chr_0016_laevat",
        itemName: "莱万汀",
        itemSubType: "",
        rarity: 6,
        isFree: false,
        isNew: true,
        gachaTs: "1770000100932",
        seqId: "501",
        kind: "draw",
      },
      {
        type: "char",
        feed: "char:E_CharacterGachaPoolType_Special",
        poolType: "E_CharacterGachaPoolType_Special",
        poolId: "special_1_0_1",
        poolName: "熔火灼痕",
        itemId: "chr_0004_pelica",
        itemName: "佩丽卡",
        itemSubType: "",
        rarity: 4,
        isFree: false,
        isNew: false,
        gachaTs: "1770000150000",
        seqId: "502",
        kind: "draw",
      },
    ]);
    store.setAccountAvatar(acc.accountKey, "media/avatars/preset_1.webp");
    store.replaceRerunCounts(acc.accountKey, "char", [
      { poolId: "special_rerun_1", poolName: "复刻测试", totalPullCount: 30 },
    ]);

    const transport = createMobileTransport({
      store,
      vault: new MobileVault(),
      fetch: async (input) => {
        const u = String(input);
        if (u.includes("/general/v1/gen_scan/login")) {
          return new Response(
            JSON.stringify({ status: 0, data: { scanId: "SCAN-MOB-1", scanUrl: "hypergryph://scan_login?scanId=SCAN-MOB-1" } }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        return new Response("not found", { status: 404 });
      },
    });

    // 1. records 严格参数校验返回 400
    const accPath = `/api/accounts/${encodeURIComponent(acc.accountKey)}/records`;
    for (const q of ["limit=0", "limit=-5", "limit=abc", "limit=1.5", "offset=-1", "offset=1.5", "order=random", "type=bad"]) {
      await expect(transport(`${accPath}?${q}`, { method: "GET" })).rejects.toMatchObject({
        status: 400,
        code: "bad_request",
      });
    }
    const paged = (await transport(`${accPath}?limit=1&offset=0&order=desc`, { method: "GET" })) as {
      total: number;
      items: GachaRecord[];
    };
    expect(paged.total).toBe(2);
    expect(paged.items.map((r) => r.seqId)).toEqual(["502"]);

    // 2. import poolMap 校验 + 离愁轩 createdAccount 与 truncatedMsDuplicates 警告
    const lcxPayload = JSON.stringify({
      code: 0,
      data: {
        uid: "SYNTH_LCX_MOB",
        export_timestamp: 1775000000,
        total: 2,
        list: [
          { seqId: "501", gachaTs: 1770000100, rarity: 6, poolName: "熔火灼痕", isFree: false, charName: "莱万汀" },
          { seqId: "503", gachaTs: 1770000200, rarity: 4, poolName: "基础寻访", isFree: false, charName: "佩丽卡" },
        ],
      },
    });

    await expect(
      transport("/api/import", {
        method: "POST",
        body: { text: lcxPayload, account: acc.accountKey, poolMap: ["bad"], apply: false },
      }),
    ).rejects.toMatchObject({ status: 400, code: "bad_pool_map" });

    await expect(
      transport("/api/import", {
        method: "POST",
        body: { text: lcxPayload, account: acc.accountKey, poolMap: { badPool: { feed: "x" } }, apply: false },
      }),
    ).rejects.toMatchObject({ status: 400, code: "bad_pool_map" });

    const lcxDupRes = (await transport("/api/import", {
      method: "POST",
      body: { text: lcxPayload, account: acc.accountKey, apply: false },
    })) as ImportResponse;
    expect(lcxDupRes.createdAccount).toBe(false);
    expect(lcxDupRes.plans[0]).toMatchObject({ added: 1, duplicates: 1, conflicts: 0 });
    expect(lcxDupRes.warnings.some((w) => w.includes("截断为 000"))).toBe(true);

    const lcxCreateRes = (await transport("/api/import", {
      method: "POST",
      body: { text: lcxPayload, createAccount: true, apply: false },
    })) as ImportResponse;
    expect(lcxCreateRes.createdAccount).toBe(true);
    expect(lcxCreateRes.warnings[0]).toContain("新建独立账号");

    // 3. passport/qr 非布尔 save 返回 400
    await expect(
      transport("/api/passport/qr", { method: "POST", body: { save: "false" } }),
    ).rejects.toMatchObject({ status: 400, code: "bad_request" });
    await expect(
      transport("/api/passport/qr", { method: "POST", body: { save: 1 } }),
    ).rejects.toMatchObject({ status: 400, code: "bad_request" });
    const qrOk = (await transport("/api/passport/qr", { method: "POST", body: { save: false } })) as {
      scanId: string;
    };
    expect(qrOk.scanId).toBe("SCAN-MOB-1");

    // 4. backup/restore 恢复 accounts/records/pools/avatars/rerunCounts 及校验
    await expect(transport("/api/backup/restore", { method: "POST", body: {} })).rejects.toMatchObject({
      status: 400,
      code: "bad_request",
    });
    await expect(transport("/api/backup/restore", { method: "POST", body: { file: "missing.json" } })).rejects.toMatchObject({
      status: 400,
      code: "bad_backup",
    });

    const bak = (await transport("/api/backup", { method: "POST", body: {} })) as { file: string };
    await transport(`/api/accounts/${encodeURIComponent(acc.accountKey)}`, { method: "DELETE" });
    expect(store.listAccounts()).toHaveLength(0);
    expect(store.getAccountAvatar(acc.accountKey)).toBe("");
    expect(store.getRerunCounts(acc.accountKey, "char")).toHaveLength(0);

    const dryRestore = (await transport("/api/backup/restore", {
      method: "POST",
      body: { file: bak.file, apply: false },
    })) as ImportResponse;
    expect(dryRestore.applied).toBe(false);
    expect(dryRestore.plans[0]?.added).toBe(2);
    expect(store.listAccounts()).toHaveLength(0);

    const appliedRestore = (await transport("/api/backup/restore", {
      method: "POST",
      body: { file: bak.file, apply: true },
    })) as ImportResponse;
    expect(appliedRestore.applied).toBe(true);
    expect(appliedRestore.backup).toBeTruthy();
    expect(store.listAccounts()).toHaveLength(1);
    expect(store.getRecords(acc.accountKey)).toHaveLength(2);
    expect(store.getPool("special_1_0_1")?.poolName).toBe("熔火灼痕");
    expect(store.getAccountAvatar(acc.accountKey)).toBe("media/avatars/preset_1.webp");
    expect(store.getRerunCounts(acc.accountKey, "char")).toEqual([
      { poolId: "special_rerun_1", poolName: "复刻测试", totalPullCount: 30 },
    ]);

    // 5. 静态守护：src/core/routes/ 严禁引入任何 node:* 内置模块
    const routesDir = path.resolve("src/core/routes");
    for (const ent of fs.readdirSync(routesDir, { withFileTypes: true })) {
      if (!ent.isFile() || !ent.name.endsWith(".ts")) continue;
      const code = fs.readFileSync(path.join(routesDir, ent.name), "utf8");
      expect(code).not.toMatch(/from\s+["']node:/);
    }
  });
});
