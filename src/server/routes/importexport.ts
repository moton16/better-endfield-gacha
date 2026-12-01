import fs from "node:fs";
import path from "node:path";
import { EXPORT_IMAGE_BODY_LIMIT, exportImagePartName } from "../../core/export-image.js";
import { applyImport, createBackup } from "../../core/io/importer.js";
import {
  applyRestore,
  backupsDir,
  listBackups,
  planRestore,
  resolveBackupFile,
  type RestorePlan,
} from "../../core/io/restore.js";
import {
  buildExportDocument,
  handleBackupRestore,
  handleCreateBackup,
  handleExportImage,
  handleExportSave,
  handleImport,
  handleListBackups,
  IMPORT_BODY_LIMIT,
  type ImportBody,
} from "../../core/routes/importexport.js";
import { ApiRouteError, type BackupAdapter } from "../../core/routes/types.js";
import { HttpError, type Router } from "../http.js";
import type { AppDeps } from "../index.js";
import { openFolder } from "../open-window.js";

function writeUnique(dir: string, base: string, ext: string, data: string | Buffer): string {
  fs.mkdirSync(dir, { recursive: true });
  for (let i = 0; i < 10_000; i++) {
    const name = i === 0 ? `${base}.${ext}` : `${base}-${i}.${ext}`;
    const full = path.join(dir, name);
    try {
      fs.writeFileSync(full, data, { encoding: "utf8", flag: "wx" });
      return full;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    }
  }
  throw new HttpError(500, "无法生成导出文件名", "export_failed");
}

/** 创建不冲突的子目录（非递归 mkdir，EEXIST 时加序号重试） */
function mkdirUnique(parent: string, base: string): string {
  fs.mkdirSync(parent, { recursive: true });
  for (let i = 0; i < 10_000; i++) {
    const full = path.join(parent, i === 0 ? base : `${base}-${i}`);
    try {
      fs.mkdirSync(full);
      return full;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    }
  }
  throw new HttpError(500, "无法生成导出目录名", "export_failed");
}

function requireDiskDataDir(deps: AppDeps, what: string): string {
  if (deps.dataDir === ":memory:") {
    throw new ApiRouteError(400, "bad_request", `内存数据库不支持${what}，请使用磁盘数据目录`);
  }
  return path.resolve(deps.dataDir);
}

function createServerBackupAdapter(deps: AppDeps): BackupAdapter<RestorePlan> {
  return {
    listBackups() {
      const root = requireDiskDataDir(deps, "文件备份");
      return { dir: backupsDir(root), files: listBackups(root) };
    },
    createBackup() {
      if (deps.dataDir === ":memory:") {
        throw new ApiRouteError(400, "bad_request", "内存数据库不支持文件备份");
      }
      return path.basename(createBackup(deps.store, deps.dataDir));
    },
    planRestore(file) {
      const root = requireDiskDataDir(deps, "文件备份");
      return planRestore(deps.store, root, resolveBackupFile(root, file));
    },
    applyRestore(plan) {
      const root = requireDiskDataDir(deps, "文件备份");
      return { backup: path.basename(applyRestore(deps.store, root, plan).backup) };
    },
  };
}

export function register(router: Router, deps: AppDeps): void {
  const backupAdapter = createServerBackupAdapter(deps);

  router.get("/api/export", (c) => {
    const sp = c.url.searchParams;
    const format = sp.get("format") ?? "json";
    if (format !== "json" && format !== "csv") {
      throw new HttpError(400, "不支持的导出格式（可选 json|csv）", "bad_request");
    }
    const rawGifts = sp.get("includeGifts");
    const includeGifts =
      format === "csv" ? rawGifts === "1" || rawGifts === "true" : rawGifts !== "0" && rawGifts !== "false";
    const out = buildExportDocument(deps.store, {
      format,
      account: sp.get("account") || undefined,
      includeGifts,
    });
    c.res.writeHead(200, {
      "Content-Type": out.mime,
      "Content-Disposition": `attachment; filename="beg-export.${format}"`,
      "Content-Length": out.bytes,
    });
    c.res.end(out.text);
    return undefined;
  });

  /** 直接保存到 <数据目录>/exports/，并返回位置（桌面壳里的浏览器下载常无任何可见反馈） */
  router.post("/api/export/save", async (c) => {
    const body = await c.json<{ format?: unknown; account?: unknown; includeGifts?: unknown }>();
    return handleExportSave(
      {
        store: deps.store,
        assertReady: () => {
          requireDiskDataDir(deps, "文件导出");
        },
        writeExport: ({ filenameBase, format, text }) => {
          const dir = path.join(requireDiskDataDir(deps, "文件导出"), "exports");
          const full = writeUnique(dir, filenameBase, format, text);
          return { file: path.basename(full), dir };
        },
      },
      body,
    );
  });

  /** 分享长图/组图落盘到 <数据目录>/exports/：只收 PNG 字节（校验魔数），文件名由服务端生成 */
  router.post("/api/export/image", async (c) => {
    const body = await c.json<{ images?: unknown }>(EXPORT_IMAGE_BODY_LIMIT);
    return handleExportImage(
      {
        assertReady: () => {
          requireDiskDataDir(deps, "图片导出");
        },
        writeImages: ({ baseName, images }) => {
          const exportsDir = path.join(requireDiskDataDir(deps, "图片导出"), "exports");
          const bufs = images.map((b64) => Buffer.from(b64, "base64"));
          const bytes = bufs.reduce((s, b) => s + b.length, 0);
          if (bufs.length === 1) {
            const full = writeUnique(exportsDir, baseName, "png", bufs[0]!);
            return { dir: exportsDir, files: [path.basename(full)], bytes };
          }
          const dir = mkdirUnique(exportsDir, baseName);
          const files = bufs.map((buf, i) => {
            const name = exportImagePartName(i, bufs.length);
            fs.writeFileSync(path.join(dir, name), buf, { flag: "wx" });
            return name;
          });
          return { dir, files, bytes };
        },
      },
      body,
    );
  });

  router.post("/api/open-folder", async (c) => {
    const body = await c.json<{ target?: unknown }>();
    const root = requireDiskDataDir(deps, "打开文件夹");
    if (body.target !== "exports" && body.target !== "backups") {
      throw new HttpError(400, "target 仅支持 exports|backups", "bad_request");
    }
    const dir = path.join(root, body.target);
    fs.mkdirSync(dir, { recursive: true });
    (deps.openFolder ?? openFolder)(dir);
    return { dir };
  });

  router.post("/api/import", async (c) => {
    const body = await c.json<ImportBody>(IMPORT_BODY_LIMIT);
    return handleImport(
      {
        store: deps.store,
        assertCanApply: () => {
          if (deps.dataDir === ":memory:") {
            throw new ApiRouteError(400, "bad_request", "内存数据库不支持落库备份，请使用磁盘数据目录");
          }
        },
        persistV1: (plans) => {
          let backupFile: string | undefined;
          for (const { account, plan } of plans) {
            const res = applyImport(deps.store, deps.dataDir, account, plan);
            backupFile = path.basename(res.backup);
          }
          return backupFile;
        },
        persistLcx: (account, plan) => {
          const res = applyImport(deps.store, deps.dataDir, account, plan);
          return path.basename(res.backup);
        },
      },
      body,
    );
  });

  router.post("/api/backup", async (c) => {
    await c.json();
    return handleCreateBackup(backupAdapter);
  });

  router.get("/api/backups", () => handleListBackups(backupAdapter));

  /** 从 backups/ 下的备份合并恢复（先干跑预览，apply:true 才写入；写入前自动再备份一次） */
  router.post("/api/backup/restore", async (c) => {
    const body = await c.json<{ file?: unknown; apply?: unknown }>();
    return handleBackupRestore(backupAdapter, body);
  });
}
