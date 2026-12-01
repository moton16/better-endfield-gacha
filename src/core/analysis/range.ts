import type { GachaRecord } from "../types.js";
import { charGroupKey } from "./char.js";
import { isDraw, tabOf } from "./common.js";
import { ARSENAL_QUOTA_BY_RARITY } from "./config.js";
import { analyzeAccountCore, type AnalyzeCoreInput } from "./engine.js";
import { globalSummaryFor, overviewFor } from "./summary.js";
import type { AccountAnalysis, PoolGroup, Tab } from "./types.js";

/** 闭区间毫秒时间窗（缺省端点表示不限）。零 Node 依赖，供 Server 与 Mobile 共用。 */
export interface AnalysisRange {
  from?: number;
  to?: number;
}

const TABS: readonly Tab[] = ["limited", "weapon", "standard", "beginner"];

/** 秒/毫秒时间戳统一为毫秒（< 1e11 视为秒）；非法值返回 null */
export function tsToMs(raw: string | number | null | undefined): number | null {
  if (raw === null || raw === undefined || raw === "") return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return null;
  return n < 1e11 ? n * 1000 : n;
}

export function hasRange(r: AnalysisRange | undefined): r is AnalysisRange {
  return !!r && (r.from !== undefined || r.to !== undefined);
}

/** 解析 `?from=<ms>&to=<ms>` 查询参数；非法抛 `RangeError`（调用方映射为 400） */
export function parseRangeQuery(sp: { get(name: string): string | null }): AnalysisRange | undefined {
  const read = (name: "from" | "to"): number | undefined => {
    const raw = sp.get(name);
    if (raw === null || raw === "") return undefined;
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0 || !Number.isInteger(n)) {
      throw new RangeError(`${name} 必须是非负整数毫秒时间戳`);
    }
    return n;
  };
  const from = read("from");
  const to = read("to");
  if (from !== undefined && to !== undefined && from > to) {
    throw new RangeError("from 不能晚于 to");
  }
  return from === undefined && to === undefined ? undefined : { from, to };
}

function groupKeyOf(r: GachaRecord): string {
  if (r.feed.startsWith("char:")) return `char:${r.feed.slice(5)}:${charGroupKey(r.feed.slice(5), r)}`;
  if (r.feed.startsWith("weapon:")) return `weapon:${r.feed.slice(7)}`;
  return "";
}

/**
 * 先全量定保底，再按窗口重算：
 * 1. 仅丢弃晚于 `to` 的记录再跑引擎（保底只依赖过去，6★ 的 pity/tone/luck/isUp/prevPoolDiff 与全量一致；
 *    `pending`/`pendingSubHits5` 自然截止到 `to`）；
 * 2. 对早于 `from` 的部分只做展示层剔除：命中、免费批次、十连聚合按窗口过滤，
 *    各池计数/起止时间用窗口内记录重算；
 * 3. 用窗口内 groups/records 重算 overview 与 global（评分、徽章、统计起始邮戳）。
 */
export function analyzeAccountInRange(i: AnalyzeCoreInput, range: AnalysisRange | undefined): AccountAnalysis {
  if (!hasRange(range)) return analyzeAccountCore(i);

  const msOf = (r: GachaRecord): number => tsToMs(r.gachaTs) ?? 0;
  const upto = range.to === undefined ? i.records : i.records.filter((r) => msOf(r) <= range.to!);
  const base = analyzeAccountCore({ ...i, records: upto });

  const from = range.from;
  const inWin = (ts: string): boolean => from === undefined || (tsToMs(ts) ?? 0) >= from;
  const win = from === undefined ? upto : upto.filter((r) => msOf(r) >= from);

  const drawsByGroup = new Map<string, GachaRecord[]>();
  for (const r of win) {
    if (!isDraw(r)) continue;
    const k = groupKeyOf(r);
    (drawsByGroup.get(k) ?? drawsByGroup.set(k, []).get(k)!).push(r);
  }

  const groups: PoolGroup[] = [];
  for (const g of base.groups) {
    const draws = drawsByGroup.get(g.key);
    if (!draws?.length) continue;
    const count6 = draws.filter((r) => r.rarity === 6).length;
    const count5 = draws.filter((r) => r.rarity === 5).length;
    const count4 = draws.filter((r) => r.rarity === 4).length;
    const free = draws.filter((r) => r.isFree).length;
    const next: PoolGroup = {
      ...g,
      total: draws.length,
      paid: draws.length - free,
      free,
      count6,
      count5,
      count4,
      hits: g.hits.filter((h) => inWin(h.gachaTs)),
      freeBatches: g.freeBatches.filter((b) => inWin(b.gachaTs)),
      firstTs: draws[0]!.gachaTs,
      lastTs: draws[draws.length - 1]!.gachaTs,
    };
    if (g.arsenalQuota !== undefined) {
      next.arsenalQuota =
        count6 * ARSENAL_QUOTA_BY_RARITY[6] + count5 * ARSENAL_QUOTA_BY_RARITY[5] + count4 * ARSENAL_QUOTA_BY_RARITY[4];
    }
    if (g.weaponTenRolls) next.weaponTenRolls = g.weaponTenRolls.filter((w) => inWin(w.gachaTs));
    groups.push(next);
  }

  const overview = Object.fromEntries(
    TABS.map((t) => [t, overviewFor(t, groups, win.filter((r) => tabOf(r) === t))]),
  ) as AccountAnalysis["overview"];

  return {
    accountKey: base.accountKey,
    generatedAt: base.generatedAt,
    overview,
    global: globalSummaryFor(win, groups, overview),
    groups,
    notes: base.notes.filter((n) => groups.some((g) => n.includes(`「${g.title}」`))),
  };
}
