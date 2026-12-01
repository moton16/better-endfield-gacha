import { CHAR_JOINT } from "../../core/analysis/config.js";
import type {
  AccountAnalysis,
  AccountGlobalSummary,
  AccountSummary,
  PoolGroup,
  SixStarHit,
  SubHitSummary,
} from "../api/types.js";
import {
  barWidth,
  deriveCostSummary,
  deriveGlobalSummary,
  deriveUiCards,
  fmtCompactCost,
  fmtMonthDay,
  fmtShortDateRange,
  fmtStatStartDate,
  groupArsenalQuota,
  groupMatchesUiTab,
  LUCK_LABEL,
  maskName,
  pendingTone,
  UI_TAB_META,
  type UiCostSummary,
  type UiStatCard,
  type UiTab,
} from "./bar.js";
import { anonymousAvatarUrl, bannerFor, currencyIconFor, iconFor, resolveAccountAvatarUrl } from "./media.js";

export type ShareExportMode = "long" | "paged";

export interface ShareRenderOptions {
  account: AccountSummary;
  analysis: AccountAnalysis;
  tab: UiTab;
  privacy: boolean;
  showFiveStar: boolean;
  mode: ShareExportMode;
  rangeLabel: string;
  storedAvatar?: string;
}

export interface RenderedImagePart {
  dataUrl: string;
  base64: string;
  width: number;
  height: number;
  logicalHeight: number;
}

export interface ShareRenderResult {
  parts: RenderedImagePart[];
  dpr: number;
  downgradedDpr: boolean;
  exceedsLimit: boolean;
}

const W = 480;
const PAD = 12;
const INNER_W = W - PAD * 2;
const PAGE_MAX_H = 1340;
const CONT_HEAD_H = 44;
const FOOTER_H = 42;
const MAX_PHYS_H = 12000;

const FN = '"Public Sans BEG","Helvetica Neue",Arial,sans-serif';
const FT = '"Public Sans BEG","PingFang SC","Noto Sans CJK SC","Microsoft YaHei",sans-serif';

const C = {
  bg: "#eef0f3",
  panel: "#f2f2f2",
  card: "#fcfcfc",
  soft: "#efefef",
  text: "#14191e",
  strong: "#000",
  muted: "rgba(0,0,0,.52)",
  light: "rgba(0,0,0,.36)",
  line: "rgba(0,0,0,.08)",
  green: "#27e29b",
  yellow: "#fadd00",
  pink: "#ff83cd",
  stampGreen: "#09b372",
  stampYellow: "#d19b00",
  stampPink: "#e23e73",
  white: "#fff",
};

const TONE_HEX: Record<string, string> = { green: C.green, yellow: C.yellow, pink: C.pink };
const STAMP_HEX: Record<string, string> = { green: C.stampGreen, yellow: C.stampYellow, pink: C.stampPink };

type EntryItem =
  | { kind: "pending"; pending: number; max: number; subs: SubHitSummary[] }
  | { kind: "hit"; hit: SixStarHit; max: number; goldCnt: number; showRibbon: boolean }
  | { kind: "freeEmpty"; gachaTs: string; size: number };

export interface PoolSlice {
  group: PoolGroup;
  continued: boolean;
  items: EntryItem[];
  showHeader: boolean;
  emptyNotice: boolean;
  height: number;
}

export interface PagePlan {
  kind: "first" | "cont";
  slices: PoolSlice[];
  hasFooter: boolean;
  logicalHeight: number;
}

function buildGroupItems(group: PoolGroup): EntryItem[] {
  const items: EntryItem[] = [];
  const isShared = group.kind === "char" && group.poolType !== CHAR_JOINT;
  if (group.pending > 0 && (group.isCurrent || !isShared)) {
    items.push({ kind: "pending", pending: group.pending, max: group.smallPityMax, subs: group.pendingSubHits5 ?? [] });
  }
  const paidHits = group.hits.filter((h) => !h.isFree);
  const freeHits = group.hits.filter((h) => h.isFree);
  const batchGold = new Map<string, number>();
  for (const h of paidHits) {
    const k = `${h.gachaTs}|0`;
    batchGold.set(k, (batchGold.get(k) ?? 0) + 1);
  }
  const seen = new Set<string>();
  for (const h of paidHits) {
    const k = `${h.gachaTs}|0`;
    const goldCnt = batchGold.get(k) ?? 0;
    const showRibbon = goldCnt >= 2 && !seen.has(k);
    if (showRibbon) seen.add(k);
    items.push({ kind: "hit", hit: h, max: group.smallPityMax, goldCnt, showRibbon });
  }

  type FreeEntry = { kind: "hits"; ts: string; hits: SixStarHit[] } | { kind: "empty"; ts: string; size: number };
  const freeEntries: FreeEntry[] = [];
  const buckets = new Map<string, SixStarHit[]>();
  for (const h of freeHits) {
    const ts = h.gachaTs || "0";
    (buckets.get(ts) ?? buckets.set(ts, []).get(ts)!).push(h);
  }
  for (const [ts, hits] of buckets) freeEntries.push({ kind: "hits", ts, hits });
  for (const fb of group.freeBatches ?? []) freeEntries.push({ kind: "empty", ts: fb.gachaTs || "0", size: fb.size });
  freeEntries.sort((a, b) => Number(b.ts) - Number(a.ts));

  for (const fe of freeEntries) {
    if (fe.kind === "hits") {
      fe.hits.forEach((hit, idx) => items.push({ kind: "hit", hit, max: group.smallPityMax, goldCnt: 0, showRibbon: idx === 0 }));
    } else {
      items.push({ kind: "freeEmpty", gachaTs: fe.ts, size: fe.size });
    }
  }
  return items;
}

function itemHeight(item: EntryItem, showFiveStar: boolean): number {
  const sub = showFiveStar ? 22 : 0;
  if (item.kind === "pending") return 44 + sub;
  if (item.kind === "freeEmpty") return 56 + (showFiveStar ? 18 : 0);
  const desc = item.showRibbon && (item.hit.isFree || item.goldCnt >= 2) ? 18 : 0;
  return 44 + desc + sub;
}

function sliceHeight(showHeader: boolean, items: EntryItem[], emptyNotice: boolean, showFiveStar: boolean): number {
  const head = showHeader ? 58 : 30;
  if (emptyNotice) return head + 38;
  let h = head + 14;
  for (const it of items) h += itemHeight(it, showFiveStar);
  return h;
}

function firstHeaderHeight(globalSummary: AccountGlobalSummary): number {
  const badgesLen =
    globalSummary.globalBadges.length +
    (globalSummary.globalLuckCounts.ou > 0 ? 1 : 0) +
    (globalSummary.globalLuckCounts.fei > 0 ? 1 : 0);
  const badgeH = badgesLen > 0 ? 32 : 8;
  return 112 + (54 + 82 + badgeH + 10) + 46;
}

/**
 * 纯布局分页规划器（供渲染器与单测共用）：
 * 优先整池不腰斩；仅当单池自身超出整页可用高度时，才在条目之间切分。
 */
export function planExportPages(
  groups: PoolGroup[],
  globalSummary: AccountGlobalSummary,
  showFiveStar: boolean,
  mode: ShareExportMode,
): PagePlan[] {
  const firstHeadH = firstHeaderHeight(globalSummary);
  if (mode === "long") {
    const slices: PoolSlice[] = groups.map((g) => {
      const items = buildGroupItems(g);
      const emptyNotice = items.length === 0;
      return {
        group: g,
        continued: false,
        items,
        showHeader: true,
        emptyNotice,
        height: sliceHeight(true, items, emptyNotice, showFiveStar),
      };
    });
    const bodyH = slices.length > 0 ? slices.reduce((s, sl, idx) => s + sl.height + (idx > 0 ? 8 : 0), 0) : 56;
    return [{ kind: "first", slices, hasFooter: true, logicalHeight: firstHeadH + bodyH + FOOTER_H + 16 }];
  }

  const pages: PagePlan[] = [];
  let curSlices: PoolSlice[] = [];
  let curKind: "first" | "cont" = "first";
  let curBodyH = 0;

  const capFor = (kind: "first" | "cont") => PAGE_MAX_H - (kind === "first" ? firstHeadH : CONT_HEAD_H + 16) - FOOTER_H;

  const flushPage = (hasFooter: boolean) => {
    const body = curSlices.length > 0 ? curBodyH : 56;
    const base = curKind === "first" ? firstHeadH : CONT_HEAD_H + 16;
    pages.push({ kind: curKind, slices: curSlices, hasFooter, logicalHeight: base + body + (hasFooter ? FOOTER_H : 12) + 12 });
    curKind = "cont";
    curSlices = [];
    curBodyH = 0;
  };

  if (groups.length === 0) {
    flushPage(true);
    return pages;
  }

  for (const g of groups) {
    const items = buildGroupItems(g);
    const emptyNotice = items.length === 0;
    const fullH = sliceHeight(true, items, emptyNotice, showFiveStar);
    const gap = curSlices.length > 0 ? 8 : 0;

    if (curBodyH + gap + fullH <= capFor(curKind)) {
      curSlices.push({ group: g, continued: false, items, showHeader: true, emptyNotice, height: fullH });
      curBodyH += gap + fullH;
      continue;
    }

    if (curSlices.length > 0) flushPage(false);

    if (fullH <= capFor(curKind)) {
      curSlices.push({ group: g, continued: false, items, showHeader: true, emptyNotice, height: fullH });
      curBodyH = fullH;
      continue;
    }

    let offset = 0;
    let firstPart = true;
    while (offset < items.length) {
      const cap = capFor(curKind);
      let acc = (firstPart ? 66 : 38) + 6;
      let count = 0;
      while (offset + count < items.length) {
        const ih = itemHeight(items[offset + count]!, showFiveStar);
        if (count > 0 && acc + ih > cap) break;
        acc += ih;
        count += 1;
      }
      const chunk = items.slice(offset, offset + count);
      const h = sliceHeight(firstPart, chunk, false, showFiveStar);
      curSlices.push({ group: g, continued: !firstPart, items: chunk, showHeader: firstPart, emptyNotice: false, height: h });
      curBodyH = h;
      offset += count;
      firstPart = false;
      if (offset < items.length) flushPage(false);
    }
  }

  flushPage(true);
  return pages;
}

const imgCache = new Map<string, Promise<HTMLImageElement | null>>();

function loadImageSafe(src: string | null | undefined): Promise<HTMLImageElement | null> {
  if (!src) return Promise.resolve(null);
  const hit = imgCache.get(src);
  if (hit) return hit;
  const p = new Promise<HTMLImageElement | null>((resolve) => {
    if (typeof Image === "undefined") return resolve(null);
    const img = new Image();
    let done = false;
    const finish = (v: HTMLImageElement | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(v);
    };
    const timer = setTimeout(() => finish(null), 2500);
    img.onload = () => finish(img);
    img.onerror = () => finish(null);
    img.src = src;
  });
  imgCache.set(src, p);
  return p;
}

async function waitForFonts(): Promise<void> {
  try {
    const fonts = (document as unknown as { fonts?: FontFaceSet }).fonts;
    if (!fonts) return;
    await Promise.race([
      Promise.all([fonts.ready, fonts.load?.('700 20px "Public Sans BEG"')].filter(Boolean)),
      new Promise((r) => setTimeout(r, 1200)),
    ]);
  } catch {
    // 忽略
  }
}

function rrect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function box(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number, fill: string, stroke?: string, lw = 1) {
  rrect(ctx, x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lw;
    ctx.stroke();
  }
}

function txt(
  ctx: CanvasRenderingContext2D,
  s: string,
  x: number,
  y: number,
  font: string,
  color: string,
  align: CanvasTextAlign = "left",
  base: CanvasTextBaseline = "middle",
) {
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = base;
  ctx.fillText(s, x, y);
}

function fitText(ctx: CanvasRenderingContext2D, text: string, maxW: number): string {
  if (maxW <= 4) return "";
  if (ctx.measureText(text).width <= maxW) return text;
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (ctx.measureText(text.slice(0, mid) + "…").width <= maxW) lo = mid;
    else hi = mid - 1;
  }
  return lo > 0 ? text.slice(0, lo) + "…" : "…";
}

function coverImg(ctx: CanvasRenderingContext2D, img: HTMLImageElement, x: number, y: number, w: number, h: number, r = 3) {
  ctx.save();
  rrect(ctx, x, y, w, h, r);
  ctx.clip();
  const iw = img.naturalWidth || img.width || 1;
  const ih = img.naturalHeight || img.height || 1;
  const s = Math.max(w / iw, h / ih);
  ctx.drawImage(img, x + (w - iw * s) / 2, y + (h - ih * s) / 2, iw * s, ih * s);
  ctx.restore();
}

function tileOrChar(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement | null,
  x: number,
  y: number,
  size: number,
  bg: string,
  ch: string,
  fontSz: number,
  r = 3,
) {
  if (img) return coverImg(ctx, img, x, y, size, size, r);
  box(ctx, x, y, size, size, r, bg);
  txt(ctx, ch, x + size / 2, y + size / 2 + 0.5, `600 ${fontSz}px ${FT}`, C.text, "center");
}

function drawPlayerHeader(
  ctx: CanvasRenderingContext2D,
  opts: ShareRenderOptions,
  globalSummary: AccountGlobalSummary,
  cost: UiCostSummary,
  imgs: Map<string, HTMLImageElement | null>,
): number {
  const { account, privacy, storedAvatar } = opts;
  ctx.fillStyle = C.white;
  ctx.fillRect(0, 0, W, 112);

  ctx.save();
  ctx.strokeStyle = "rgba(0,0,0,.045)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, 38);
  ctx.quadraticCurveTo(140, 12, 260, 44);
  ctx.quadraticCurveTo(370, 22, 480, 50);
  ctx.moveTo(0, 68);
  ctx.quadraticCurveTo(160, 32, 300, 72);
  ctx.quadraticCurveTo(400, 52, 480, 78);
  ctx.stroke();
  ctx.restore();

  box(ctx, PAD, 12, 48, 48, 3, C.white, C.line);
  const rawAv = account.avatar || storedAvatar || "";
  const avUrl = privacy ? anonymousAvatarUrl() : rawAv ? resolveAccountAvatarUrl(rawAv) : null;
  tileOrChar(
    ctx,
    avUrl ? imgs.get(avUrl) ?? null : null,
    PAD + 2,
    14,
    44,
    "#e4e8ee",
    privacy ? "终" : ([...account.nickname][0] ?? "终"),
    18,
    2,
  );

  const nameX = PAD + 58;
  ctx.font = `600 16px ${FT}`;
  txt(ctx, fitText(ctx, maskName(account.nickname, !privacy), 210), nameX, 32, `600 16px ${FT}`, C.strong, "left", "alphabetic");
  txt(ctx, account.channelName || "未知渠道", nameX, 50, `400 11px ${FT}`, C.muted, "left", "alphabetic");

  if (!privacy) {
    txt(ctx, `ID:${account.accountKey.slice(-10)}`, W - PAD, 28, `400 10px ${FN}`, C.muted, "right", "alphabetic");
  }

  const sy = 72;
  const midY = sy + 14;
  box(ctx, PAD, sy, INNER_W, 28, 3, C.soft);
  txt(ctx, "总抽取", PAD + 26, midY, `400 10.5px ${FT}`, C.muted);
  txt(ctx, String(globalSummary.totalDraws), PAD + 64, midY, `600 11.5px ${FN}`, C.strong);
  ctx.fillStyle = "rgba(0,0,0,.16)";
  ctx.fillRect(PAD + 126, sy + 7, 1, 14);
  txt(ctx, "总消耗", PAD + 144, midY, `400 10.5px ${FT}`, C.muted);

  let cx = PAD + 186;
  const drawCostItem = (id: string, fallback: string, fw: number, val: number) => {
    const u = currencyIconFor(id);
    const im = u ? imgs.get(u) ?? null : null;
    if (im) {
      ctx.drawImage(im, cx, midY - 7, 14, 14);
      cx += 18;
    } else {
      txt(ctx, fallback, cx, midY, `400 10.5px ${FT}`, C.muted);
      cx += fw;
    }
    const s = fmtCompactCost(val);
    txt(ctx, s, cx, midY, `600 11.5px ${FN}`, C.strong);
    cx += ctx.measureText(s).width + 14;
  };
  drawCostItem("item_diamond", "嵌晶玉", 36, cost.charCost);
  drawCostItem("item_gachabyproducts_weapongold", "武库配额", 46, cost.weaponCost);

  return 112;
}

function drawStatPanel(
  ctx: CanvasRenderingContext2D,
  startY: number,
  cards: UiStatCard[],
  activeTab: UiTab,
  globalSummary: AccountGlobalSummary,
): number {
  const badges: Array<{ label: string; count: number; color: string }> = [
    ...globalSummary.globalBadges.map((b) => ({ label: b.label, count: b.count, color: C.green })),
    ...(globalSummary.globalLuckCounts.ou > 0 ? [{ label: "超欧", count: globalSummary.globalLuckCounts.ou, color: C.green }] : []),
    ...(globalSummary.globalLuckCounts.fei > 0 ? [{ label: "超非", count: globalSummary.globalLuckCounts.fei, color: C.pink }] : []),
  ];
  const panelH = 54 + 82 + (badges.length > 0 ? 32 : 8) + 10;
  box(ctx, PAD, startY, INNER_W, panelH, 8, C.panel);

  const ribY = startY + 10;
  ctx.fillStyle = globalSummary.isLucky ? C.green : C.pink;
  ctx.beginPath();
  ctx.moveTo(PAD, ribY);
  ctx.lineTo(PAD + 240, ribY);
  ctx.lineTo(PAD + 231, ribY + 34);
  ctx.lineTo(PAD, ribY + 34);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = C.text;
  ctx.fillRect(PAD + 6, ribY + 7, 3, 20);
  txt(ctx, "本地", PAD + 14, ribY + 12, `500 9px ${FT}`, C.text);
  txt(ctx, "评分", PAD + 14, ribY + 23, `500 9px ${FT}`, C.text);
  ctx.font = `700 14.5px ${FT}`;
  txt(ctx, fitText(ctx, globalSummary.ratingLabel, 190), PAD + 44, ribY + 18, `700 14.5px ${FT}`, C.text);

  ctx.save();
  ctx.translate(PAD + INNER_W - 62, startY + 28);
  ctx.rotate(-0.08);
  ctx.strokeStyle = "rgba(0,0,0,.18)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.ellipse(0, 0, 48, 21, 0, 0, Math.PI * 2);
  ctx.stroke();
  txt(ctx, "本地统计自", 0, -6, `500 8.5px ${FT}`, "rgba(0,0,0,.48)", "center");
  txt(ctx, fmtStatStartDate(globalSummary.firstRecordTs), 0, 6, `600 8.5px ${FN}`, "rgba(0,0,0,.48)", "center");
  ctx.restore();

  const idx = cards.findIndex((c) => c.tab === activeTab);
  const shown = idx >= 3 ? cards.slice(3) : cards.slice(0, 3);
  const cardW = (INNER_W - 32) / 3;
  const cardY = startY + 54;
  shown.forEach((card, i) => {
    const cx = PAD + 8 + i * (cardW + 8);
    const sel = card.tab === activeTab;
    box(ctx, cx, cardY, cardW, 82, 6, sel ? C.white : C.card, sel ? C.text : C.line, sel ? 1.5 : 1);
    txt(ctx, card.label, cx + 8, cardY + 20, `600 12px ${FT}`, C.text, "left", "alphabetic");
    txt(ctx, `${card.total}抽`, cx + cardW - 8, cardY + 22, `700 16px ${FN}`, C.strong, "right", "alphabetic");
    txt(ctx, card.showMiss ? `${card.count6}/${card.offBanner}` : String(card.count6), cx + 8, cardY + 54, `600 12px ${FN}`, C.strong, "left", "alphabetic");
    txt(ctx, card.showMiss ? "出卡/歪" : "出卡数", cx + 8, cardY + 69, `400 9.5px ${FT}`, C.muted, "left", "alphabetic");
    txt(ctx, card.rightValue === null ? "—" : String(card.rightValue), cx + cardW - 8, cardY + 54, `600 12px ${FN}`, C.strong, "right", "alphabetic");
    txt(ctx, card.rightLabel, cx + cardW - 8, cardY + 69, `400 9.5px ${FT}`, C.muted, "right", "alphabetic");
  });

  let bx = PAD + 8;
  const by = cardY + 92;
  for (const b of badges) {
    const s = `${b.label}×${b.count}`;
    ctx.font = `500 10px ${FT}`;
    const bw = ctx.measureText(s).width + 14;
    if (bx + bw > W - PAD - 8) break;
    box(ctx, bx, by, bw, 20, 3, b.color);
    txt(ctx, s, bx + 7, by + 10.5, `500 10px ${FT}`, C.text);
    bx += bw + 6;
  }

  return startY + panelH;
}

function drawSubHits(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  dateTxt: string,
  subs: SubHitSummary[],
  imgs: Map<string, HTMLImageElement | null>,
) {
  txt(ctx, dateTxt, x, y + 8, `400 10px ${FN}`, C.muted);
  if (subs.length === 0) return txt(ctx, "无五星", x + 38, y + 8, `400 9.5px ${FT}`, C.light);
  let sx = x + 38;
  for (const s of subs) {
    if (sx + 20 > W - PAD - 10) break;
    const u = s.itemId ? iconFor(s.itemId) : null;
    tileOrChar(ctx, u ? imgs.get(u) ?? null : null, sx, y, 16, "#e0d8f0", [...s.itemName][0] ?? "5", 9, 2);
    if (s.count > 1) {
      txt(ctx, `×${s.count}`, sx + 18, y + 8.5, `600 9.5px ${FN}`, C.muted);
      sx += 34;
    } else sx += 20;
  }
}

function drawPoolSlice(
  ctx: CanvasRenderingContext2D,
  y: number,
  slice: PoolSlice,
  showFiveStar: boolean,
  imgs: Map<string, HTMLImageElement | null>,
): number {
  const g = slice.group;
  box(ctx, PAD, y, INNER_W, slice.height, 8, C.panel);

  let cy = y;
  if (slice.showHeader) {
    ctx.save();
    rrect(ctx, PAD, cy, INNER_W, 56, 8);
    ctx.clip();
    const grad = ctx.createLinearGradient(PAD, cy, PAD + INNER_W, cy);
    grad.addColorStop(0, C.panel);
    grad.addColorStop(0.55, C.panel);
    grad.addColorStop(
      1,
      g.kind === "weapon"
        ? "rgba(244,192,142,.32)"
        : g.poolType.includes("Rerun")
          ? "rgba(155,102,225,.22)"
          : g.poolType.includes("Standard") || g.poolType.includes("Beginner")
            ? "rgba(180,190,205,.24)"
            : "rgba(235,195,108,.25)",
    );
    ctx.fillStyle = grad;
    ctx.fillRect(PAD, cy, INNER_W, 56);
    const artId = g.up6Ids[0] ?? g.hits[0]?.itemId ?? "";
    const artUrl = g.kind === "weapon" ? (artId ? iconFor(artId) : null) : bannerFor(g.poolId) ?? (artId ? iconFor(artId) : null);
    const artImg = artUrl ? imgs.get(artUrl) ?? null : null;
    if (artImg) {
      ctx.globalAlpha = 0.25;
      coverImg(ctx, artImg, PAD + INNER_W - 160, cy, 160, 56, 0);
      ctx.globalAlpha = 1;
    }
    ctx.restore();

    ctx.font = `600 13px ${FT}`;
    const titleStr = fitText(ctx, g.title, INNER_W - 140);
    txt(ctx, titleStr, PAD + 10, cy + 22, `600 13px ${FT}`, C.strong, "left", "alphabetic");
    const dr = fmtShortDateRange(g.firstTs, g.lastTs);
    if (dr) txt(ctx, dr, PAD + 16 + ctx.measureText(titleStr).width, cy + 22, `400 10px ${FN}`, C.light, "left", "alphabetic");

    const quota = groupArsenalQuota(g);
    txt(ctx, `合计 ${g.total} 抽  ·  垫 ${g.pending}${quota !== null ? `  ·  配额 ${quota}` : ""}`, PAD + 10, cy + 42, `400 10.5px ${FT}`, C.muted, "left", "alphabetic");

    let ux = PAD + INNER_W - 10;
    for (let i = g.up6Ids.length - 1; i >= 0; i--) {
      ux -= 24;
      const u = iconFor(g.up6Ids[i]!);
      tileOrChar(ctx, u ? imgs.get(u) ?? null : null, ux, cy + 24, 22, "#e3e6eb", "", 10);
      ux -= 4;
    }
    cy += 58;
  } else {
    txt(ctx, `${g.title}（续）`, PAD + 10, cy + 15, `500 11px ${FT}`, C.muted);
    cy += 30;
  }

  if (slice.emptyNotice) {
    txt(ctx, "该卡池未抽出六星", PAD + INNER_W / 2, cy + 19, `400 11px ${FT}`, C.light, "center");
    return y + slice.height;
  }

  cy += 8;
  const barLeft = PAD + 50;
  const barMaxW = INNER_W - 62;

  for (const item of slice.items) {
    if (item.kind === "pending") {
      tileOrChar(ctx, null, PAD + 10, cy + 4, 32, "#dfe3e8", "?", 14);
      const bw = Math.max(70, Math.round((barMaxW * barWidth(item.pending, item.max)) / 100));
      box(ctx, barLeft, cy + 8, bw, 22, 3, TONE_HEX[pendingTone(item.pending, item.max)] ?? C.yellow);
      txt(ctx, `${item.pending} 抽`, barLeft + 8, cy + 19.5, `700 11.5px ${FN}`, C.text);
      txt(ctx, "当前已垫", barLeft + bw + 8, cy + 19.5, `400 10.5px ${FT}`, C.muted);
      if (showFiveStar) drawSubHits(ctx, PAD + 10, cy + 40, "至今", item.subs, imgs);
      cy += itemHeight(item, showFiveStar);
      continue;
    }

    if (item.kind === "freeEmpty") {
      txt(ctx, "免费十连", PAD + 10, cy + 8, `500 10px ${FT}`, C.muted);
      tileOrChar(ctx, null, PAD + 10, cy + 18, 32, "#e6ece9", "×", 14);
      const bw = Math.max(70, Math.round((barMaxW * barWidth(item.size, g.smallPityMax)) / 100));
      box(ctx, barLeft, cy + 22, bw, 22, 3, C.green);
      txt(ctx, `${item.size} 抽`, barLeft + 8, cy + 33.5, `700 11.5px ${FN}`, C.text);
      if (showFiveStar) txt(ctx, fmtMonthDay(item.gachaTs), PAD + 12, cy + 60, `400 10px ${FN}`, C.muted);
      cy += itemHeight(item, showFiveStar);
      continue;
    }

    const hit = item.hit;
    let ry = cy;
    if (item.showRibbon && (hit.isFree || item.goldCnt >= 2)) {
      const desc = hit.isFree ? "免费十连" : item.goldCnt >= 3 ? `十连${item.goldCnt}金` : "十连双金";
      txt(ctx, desc, PAD + 10, ry + 8, `600 10px ${FT}`, hit.isFree ? C.stampGreen : C.stampYellow);
      ry += 18;
    }

    const hUrl = hit.itemId ? iconFor(hit.itemId) : null;
    tileOrChar(ctx, hUrl ? imgs.get(hUrl) ?? null : null, PAD + 10, ry + 4, 32, hit.isUp === false ? "#fce3ee" : "#e3e8ef", [...hit.itemName][0] ?? "?", 13);

    const bw = Math.max(70, Math.round((barMaxW * barWidth(hit.pity, item.max)) / 100));
    box(ctx, barLeft, ry + 8, bw, 22, 3, TONE_HEX[hit.tone] ?? C.yellow);
    txt(ctx, `${hit.pity} 抽`, barLeft + 8, ry + 19.5, `700 11.5px ${FN}`, C.text);

    const nameStart = barLeft + bw + 6;
    const availW = Math.max(40, W - PAD - 10 - nameStart - (hit.isUp === false ? 22 : 0));
    const tags: string[] = [];
    if (!hit.isFree && hit.luck) tags.push(LUCK_LABEL[hit.luck]);
    if (!hit.isFree && hit.prevPoolDiff) tags.push(`已垫${hit.prevPoolDiff}抽`);
    const labelStr = tags.length > 0 ? `${hit.itemName} · ${tags.join(" ")}` : hit.itemName;
    ctx.font = `500 11.5px ${FT}`;
    txt(ctx, fitText(ctx, labelStr, availW), nameStart, ry + 19.5, `500 11.5px ${FT}`, C.strong);

    if (hit.isUp === false) txt(ctx, "歪", W - PAD - 10, ry + 19.5, `700 11px ${FT}`, STAMP_HEX[hit.tone] ?? C.stampPink, "right");
    if (showFiveStar) drawSubHits(ctx, PAD + 10, ry + 40, fmtMonthDay(hit.gachaTs), hit.subHits5 ?? [], imgs);
    cy += itemHeight(item, showFiveStar);
  }

  return y + slice.height;
}

export async function renderShareImages(opts: ShareRenderOptions): Promise<ShareRenderResult> {
  await waitForFonts();

  const { analysis, tab, mode, privacy, showFiveStar, account, storedAvatar } = opts;
  const globalSummary = deriveGlobalSummary(analysis);
  const cost = deriveCostSummary(analysis);
  const cards = deriveUiCards(analysis);
  const tabMeta = UI_TAB_META.find((m) => m.tab === tab) ?? UI_TAB_META[0]!;
  const tabGroups = analysis.groups.filter((g) => groupMatchesUiTab(g, tab) && g.total > 0);
  const tabDraws = tabGroups.reduce((s, g) => s + g.total, 0);

  const urls = new Set<string>();
  const addUrl = (u: string | null) => {
    if (u) urls.add(u);
  };
  const rawAv = account.avatar || storedAvatar || "";
  addUrl(privacy ? anonymousAvatarUrl() : rawAv ? resolveAccountAvatarUrl(rawAv) : null);
  addUrl(currencyIconFor("item_diamond"));
  addUrl(currencyIconFor("item_gachabyproducts_weapongold"));
  for (const g of tabGroups) {
    const artId = g.up6Ids[0] ?? g.hits[0]?.itemId ?? "";
    addUrl(g.kind === "weapon" ? (artId ? iconFor(artId) : null) : bannerFor(g.poolId) ?? (artId ? iconFor(artId) : null));
    for (const id of g.up6Ids) addUrl(iconFor(id));
    for (const h of g.hits) {
      if (h.itemId) addUrl(iconFor(h.itemId));
      if (showFiveStar) for (const s of h.subHits5 ?? []) if (s.itemId) addUrl(iconFor(s.itemId));
    }
    if (showFiveStar) for (const s of g.pendingSubHits5 ?? []) if (s.itemId) addUrl(iconFor(s.itemId));
  }

  const loaded = new Map<string, HTMLImageElement | null>();
  await Promise.all([...urls].map(async (u) => loaded.set(u, await loadImageSafe(u))));

  const pages = planExportPages(tabGroups, globalSummary, showFiveStar, mode);
  const maxLogicalH = Math.max(...pages.map((p) => p.logicalHeight));
  const downgradedDpr = mode === "long" && maxLogicalH * 2 > MAX_PHYS_H;
  const dpr = downgradedDpr ? 1 : 2;
  const exceedsLimit = maxLogicalH * dpr > MAX_PHYS_H;

  const parts: RenderedImagePart[] = [];
  for (let pi = 0; pi < pages.length; pi++) {
    const page = pages[pi]!;
    const canvas = document.createElement("canvas");
    canvas.width = W * dpr;
    canvas.height = page.logicalHeight * dpr;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("当前环境不支持 Canvas 2D 绘图");

    ctx.scale(dpr, dpr);
    ctx.fillStyle = C.bg;
    ctx.fillRect(0, 0, W, page.logicalHeight);

    let y = 0;
    if (page.kind === "first") {
      y = drawPlayerHeader(ctx, opts, globalSummary, cost, loaded);
      y = drawStatPanel(ctx, y + 6, cards, tab, globalSummary) + 12;
      txt(ctx, tabMeta.tabLabel, PAD + 4, y + 12, `600 13px ${FT}`, C.strong);
      txt(ctx, `${tabGroups.length} 个卡池 · ${tabDraws} 抽`, W - PAD - 4, y + 12, `400 10.5px ${FT}`, C.muted, "right");
      y += 28;
    } else {
      ctx.fillStyle = C.white;
      ctx.fillRect(0, 0, W, CONT_HEAD_H);
      ctx.font = `600 12px ${FT}`;
      txt(ctx, fitText(ctx, `${maskName(account.nickname, !privacy)} · ${account.channelName || "未知渠道"}`, 260), PAD, CONT_HEAD_H / 2, `600 12px ${FT}`, C.text);
      txt(ctx, `${tabMeta.tabLabel} (${pi + 1}/${pages.length})`, W - PAD, CONT_HEAD_H / 2, `500 11px ${FN}`, C.muted, "right");
      y = CONT_HEAD_H + 12;
    }

    if (page.slices.length === 0) {
      box(ctx, PAD, y, INNER_W, 56, 8, C.panel);
      txt(ctx, "当前分类及时间范围内暂无抽卡记录", W / 2, y + 28, `400 12px ${FT}`, C.muted, "center");
    } else {
      for (let si = 0; si < page.slices.length; si++) {
        if (si > 0) y += 8;
        y = drawPoolSlice(ctx, y, page.slices[si]!, showFiveStar, loaded);
      }
    }

    if (page.hasFooter) {
      txt(ctx, `时间范围：${opts.rangeLabel}  ·  Better Endfield Gacha 本地统计`, W / 2, page.logicalHeight - 20, `400 10px ${FT}`, C.light, "center");
    }

    const dataUrl = canvas.toDataURL("image/png");
    const prefix = "data:image/png;base64,";
    parts.push({
      dataUrl,
      base64: dataUrl.startsWith(prefix) ? dataUrl.slice(prefix.length) : dataUrl,
      width: canvas.width,
      height: canvas.height,
      logicalHeight: page.logicalHeight,
    });
  }

  return { parts, dpr, downgradedDpr, exceedsLimit };
}
