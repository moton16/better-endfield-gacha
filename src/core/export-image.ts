/**
 * 分享长图/组图的导出载荷校验（零 Node 依赖，Server 与 Mobile 路由共用）。
 * 客户端经 Canvas 生成 PNG（base64），后端只接收图片字节，绝不接受客户端路径。
 */

export const EXPORT_IMAGE_MAX_COUNT = 12;
/** 单张解码后字节上限（防 OOM / 恶意超大载荷） */
export const EXPORT_IMAGE_MAX_BYTES = 8 * 1024 * 1024;
/** Server `/api/export/image` 请求体上限（base64 JSON 包装） */
export const EXPORT_IMAGE_BODY_LIMIT = 32 * 1024 * 1024;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const DATA_URL_PREFIX = "data:image/png;base64,";
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

export class ExportImageError extends Error {}

/** 以 PNG 魔数校验 base64 头部（解码前 9 字节，不整体解码） */
export function isPngBase64(b64: string): boolean {
  if (b64.length < 16) return false;
  try {
    const head = atob(b64.slice(0, 12));
    return PNG_SIGNATURE.every((v, i) => head.charCodeAt(i) === v);
  } catch {
    return false;
  }
}

/** 校验并规整图片列表，返回纯 base64（已去 data URL 前缀） */
export function validateExportImages(raw: unknown): string[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new ExportImageError("images 必须是非空数组");
  }
  if (raw.length > EXPORT_IMAGE_MAX_COUNT) {
    throw new ExportImageError(`单次最多导出 ${EXPORT_IMAGE_MAX_COUNT} 张图片`);
  }
  return raw.map((item, idx) => {
    if (typeof item !== "string") throw new ExportImageError(`images[${idx}] 必须是字符串`);
    const b64 = item.startsWith(DATA_URL_PREFIX) ? item.slice(DATA_URL_PREFIX.length) : item;
    if (!BASE64_RE.test(b64)) throw new ExportImageError(`images[${idx}] 不是合法 base64`);
    if (Math.floor((b64.length * 3) / 4) > EXPORT_IMAGE_MAX_BYTES) {
      throw new ExportImageError(`images[${idx}] 超过单张 ${EXPORT_IMAGE_MAX_BYTES / 1024 / 1024} MB 上限`);
    }
    if (!isPngBase64(b64)) throw new ExportImageError(`images[${idx}] 不是 PNG 图片`);
    return b64;
  });
}

/** 分页文件名：单张 `<base>.png`；多张 `page-01.png` … */
export function exportImagePartName(index: number, total: number, base = "beg-share"): string {
  if (total <= 1) return `${base}.png`;
  return `page-${String(index + 1).padStart(2, "0")}.png`;
}
