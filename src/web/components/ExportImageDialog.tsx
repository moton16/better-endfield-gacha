import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { api } from "../api/client.js";
import type { AccountAnalysis, AccountSummary, ExportImageResponse } from "../api/types.js";
import { groupMatchesUiTab, UI_TAB_META, type UiTab } from "../lib/bar.js";
import { getPlatformCapabilities } from "../lib/platform.js";
import { renderShareImages, type ShareExportMode, type ShareRenderResult } from "../lib/share-image.js";
import { readStoredAvatar } from "./Header.js";

type RangePreset = "all" | "30d" | "90d" | "custom";

function formatLocalDate(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function parseLocalDayBound(dateStr: string, endOfDay: boolean): number | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!m) return undefined;
  const y = Number(m[1]);
  const mo = Number(m[2]) - 1;
  const d = Number(m[3]);
  const dt = endOfDay ? new Date(y, mo, d, 23, 59, 59, 999) : new Date(y, mo, d, 0, 0, 0, 0);
  const ms = dt.getTime();
  return Number.isFinite(ms) ? ms : undefined;
}

function computeDateRange(
  preset: RangePreset,
  customFrom: string,
  customTo: string,
): { from?: number; to?: number; label: string; valid: boolean } {
  if (preset === "all") return { label: "全部时间", valid: true };
  if (preset === "30d" || preset === "90d") {
    const days = preset === "30d" ? 30 : 90;
    const now = new Date();
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (days - 1), 0, 0, 0, 0);
    return {
      from: start.getTime(),
      to: end.getTime(),
      label: `${formatLocalDate(start)} ~ ${formatLocalDate(end)}（近 ${days} 天）`,
      valid: true,
    };
  }
  const from = customFrom ? parseLocalDayBound(customFrom, false) : undefined;
  const to = customTo ? parseLocalDayBound(customTo, true) : undefined;
  if (from !== undefined && to !== undefined && from > to) {
    return { from, to, label: "日期范围无效", valid: false };
  }
  const label =
    customFrom || customTo ? `${customFrom || "最早"} ~ ${customTo || "至今"}` : "全部时间";
  return { from, to, label, valid: true };
}

export function ExportImageDialog({
  account,
  analysis: initialAnalysis,
  tab,
  privacy: initialPrivacy,
  showFiveStar: initialShowFiveStar,
  onClose,
  onToast,
  onAuthError,
}: {
  account: AccountSummary;
  analysis: AccountAnalysis;
  tab: UiTab;
  privacy: boolean;
  showFiveStar: boolean;
  onClose: () => void;
  onToast: (msg: string) => void;
  onAuthError: (err: unknown) => boolean;
}) {
  const caps = getPlatformCapabilities();
  const todayStr = useMemo(() => formatLocalDate(new Date()), []);
  const monthAgoStr = useMemo(() => {
    const d = new Date();
    d.setDate(d.getDate() - 29);
    return formatLocalDate(d);
  }, []);

  const [mode, setMode] = useState<ShareExportMode>("long");
  const [privacy, setPrivacy] = useState(initialPrivacy);
  const [showFiveStar, setShowFiveStar] = useState(initialShowFiveStar);
  const [preset, setPreset] = useState<RangePreset>("all");
  const [customFrom, setCustomFrom] = useState(monthAgoStr);
  const [customTo, setCustomTo] = useState(todayStr);

  const [rangeAnalysis, setRangeAnalysis] = useState<AccountAnalysis>(initialAnalysis);
  const [loadingRange, setLoadingRange] = useState(false);
  const [rendering, setRendering] = useState(false);
  const [saving, setSaving] = useState(false);
  const [rendered, setRendered] = useState<ShareRenderResult | null>(null);
  const [savedResult, setSavedResult] = useState<ExportImageResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const rangeSeq = useRef(0);
  const renderSeq = useRef(0);
  const tabMeta = UI_TAB_META.find((m) => m.tab === tab) ?? UI_TAB_META[0]!;
  const rangeInfo = useMemo(
    () => computeDateRange(preset, customFrom, customTo),
    [preset, customFrom, customTo],
  );

  // 时间范围变化时向后端/移动端路由拉取重算分析；全部时间直接复用首屏分析
  useEffect(() => {
    setSavedResult(null);
    if (!rangeInfo.valid) {
      setError("开始日期不能晚于结束日期");
      return;
    }
    setError(null);
    if (preset === "all") {
      setRangeAnalysis(initialAnalysis);
      setLoadingRange(false);
      return;
    }
    const seq = ++rangeSeq.current;
    setLoadingRange(true);
    const qs = new URLSearchParams();
    if (rangeInfo.from !== undefined) qs.set("from", String(rangeInfo.from));
    if (rangeInfo.to !== undefined) qs.set("to", String(rangeInfo.to));
    void api<AccountAnalysis>(
      `/api/accounts/${encodeURIComponent(account.accountKey)}/analysis?${qs.toString()}`,
    )
      .then((res) => {
        if (rangeSeq.current === seq) setRangeAnalysis(res);
      })
      .catch((err) => {
        if (rangeSeq.current !== seq) return;
        if (onAuthError(err)) return;
        setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (rangeSeq.current === seq) setLoadingRange(false);
      });
  }, [account.accountKey, initialAnalysis, preset, rangeInfo.from, rangeInfo.to, rangeInfo.valid, onAuthError]);

  const matchedGroups = useMemo(
    () => rangeAnalysis.groups.filter((g) => groupMatchesUiTab(g, tab) && g.total > 0),
    [rangeAnalysis, tab],
  );
  const matchedDraws = useMemo(
    () => matchedGroups.reduce((s, g) => s + g.total, 0),
    [matchedGroups],
  );

  // 配置或数据变化时自动生成预览图
  useEffect(() => {
    if (!rangeInfo.valid || loadingRange || matchedDraws === 0) {
      setRendered(null);
      return;
    }
    const seq = ++renderSeq.current;
    setRendering(true);
    setError(null);
    void renderShareImages({
      account,
      analysis: rangeAnalysis,
      tab,
      privacy,
      showFiveStar,
      mode,
      rangeLabel: rangeInfo.label,
      storedAvatar: readStoredAvatar(account.accountKey),
    })
      .then((res) => {
        if (renderSeq.current === seq) setRendered(res);
      })
      .catch((err) => {
        if (renderSeq.current === seq) {
          setRendered(null);
          setError(err instanceof Error ? err.message : String(err));
        }
      })
      .finally(() => {
        if (renderSeq.current === seq) setRendering(false);
      });
  }, [account, rangeAnalysis, tab, privacy, showFiveStar, mode, rangeInfo.label, rangeInfo.valid, loadingRange, matchedDraws]);

  async function handleSaveOrShare() {
    if (!rendered || rendered.parts.length === 0 || saving) return;
    setSaving(true);
    setError(null);
    try {
      const res = await api<ExportImageResponse>("/api/export/image", {
        method: "POST",
        body: { images: rendered.parts.map((p) => p.base64) },
      });
      setSavedResult(res);
      onToast(
        caps.isMobile
          ? `已准备 ${res.count} 张分享图片`
          : `已保存 ${res.count} 张图片到 exports 文件夹`,
      );
    } catch (err) {
      if (onAuthError(err)) return;
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  function handleBrowserDownload() {
    if (!rendered || rendered.parts.length === 0) return;
    rendered.parts.forEach((p, idx) => {
      const name =
        rendered.parts.length === 1
          ? `beg-share-${tab}.png`
          : `beg-share-${tab}-${String(idx + 1).padStart(2, "0")}.png`;
      const a = Object.assign(document.createElement("a"), { href: p.dataUrl, download: name });
      a.click();
    });
    onToast(`已开始下载 ${rendered.parts.length} 张 PNG 图片`);
  }

  async function handleOpenExports() {
    try {
      await api("/api/open-folder", { method: "POST", body: { target: "exports" } });
    } catch (err) {
      if (onAuthError(err)) return;
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <div class="modal-backdrop">
      <div
        class="modal export-image-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="export-image-title"
      >
        <div class="modal-head">
          <h2 id="export-image-title">导出长图 / 组图（{tabMeta.tabLabel}）</h2>
          <button type="button" class="btn" onClick={onClose} aria-label="关闭长图导出弹窗">
            关闭
          </button>
        </div>

        <section class="info-box">
          <div class="field">
            <label>导出排版模式</label>
            <div class="row-inline" role="radiogroup" aria-label="导出排版模式">
              <button
                type="button"
                class={`btn ${mode === "long" ? "primary" : ""}`}
                aria-pressed={mode === "long"}
                onClick={() => setMode("long")}
              >
                单张长图
              </button>
              <button
                type="button"
                class={`btn ${mode === "paged" ? "primary" : ""}`}
                aria-pressed={mode === "paged"}
                onClick={() => setMode("paged")}
              >
                分页组图
              </button>
            </div>
          </div>

          <div class="field">
            <label>时间范围（先全量定保底，再按窗口重算）</label>
            <div class="row-inline" role="group" aria-label="时间范围预设">
              {(
                [
                  ["all", "全部时间"],
                  ["30d", "近 30 天"],
                  ["90d", "近 90 天"],
                  ["custom", "自定义"],
                ] as const
              ).map(([id, text]) => (
                <button
                  key={id}
                  type="button"
                  class={`btn ${preset === id ? "primary" : ""}`}
                  aria-pressed={preset === id}
                  onClick={() => setPreset(id)}
                >
                  {text}
                </button>
              ))}
            </div>
            {preset === "custom" && (
              <div class="row-inline" style={{ marginTop: "6px" }}>
                <input
                  type="date"
                  class="input export-date-input"
                  aria-label="开始日期"
                  value={customFrom}
                  onChange={(e) => setCustomFrom((e.target as HTMLInputElement).value)}
                />
                <span>至</span>
                <input
                  type="date"
                  class="input export-date-input"
                  aria-label="结束日期"
                  value={customTo}
                  onChange={(e) => setCustomTo((e.target as HTMLInputElement).value)}
                />
              </div>
            )}
          </div>

          <div class="row-inline" style={{ justifyContent: "space-between", marginTop: "4px" }}>
            <label class="row-inline">
              <input
                type="checkbox"
                checked={privacy}
                onChange={(e) => setPrivacy((e.target as HTMLInputElement).checked)}
              />
              <span>隐私遮罩（管理员）</span>
            </label>
            <label class="row-inline">
              <input
                type="checkbox"
                checked={showFiveStar}
                onChange={(e) => setShowFiveStar((e.target as HTMLInputElement).checked)}
              />
              <span>展示五星明细</span>
            </label>
          </div>

          <div class="muted" style={{ marginTop: "8px" }}>
            {loadingRange
              ? "正在按时间范围重算统计…"
              : `当前分类下匹配 ${matchedGroups.length} 个卡池 · ${matchedDraws} 抽`}
          </div>
        </section>

        {error && (
          <div class="warn-text" role="alert">
            {error}
          </div>
        )}

        {rendered?.downgradedDpr && (
          <div class="info-box">
            长图高度较大，已自动降为 1× 分辨率以防渲染截断；建议改用「分页组图」获得 2× 高清图。
          </div>
        )}

        {rendered?.exceedsLimit && (
          <div class="warn-text">
            当前长图高度超过 12000px，部分设备可能显示异常，请切换「分页组图」。
          </div>
        )}

        <div class="export-preview-box" aria-label="图片预览区">
          {matchedDraws === 0 && !loadingRange ? (
            <div class="muted" style={{ padding: "24px 8px", textAlign: "center" }}>
              当前分类及时间范围内暂无抽卡记录，无法生成图片
            </div>
          ) : rendering ? (
            <div class="muted" style={{ padding: "24px 8px", textAlign: "center" }}>
              正在生成高清图片预览…
            </div>
          ) : rendered && rendered.parts.length > 0 ? (
            rendered.parts.map((part, idx) => (
              <div key={idx} class="export-preview-item">
                {rendered.parts.length > 1 && (
                  <div class="export-preview-badge">
                    第 {idx + 1} / {rendered.parts.length} 张（{part.width}×{part.height}）
                  </div>
                )}
                <img
                  class="export-preview-img"
                  src={part.dataUrl}
                  alt={`导出预览第 ${idx + 1} 张`}
                />
              </div>
            ))
          ) : null}
        </div>

        <div class="row-inline" style={{ justifyContent: "flex-end", marginTop: "10px" }}>
          {!caps.isMobile && (
            <button
              type="button"
              class="btn"
              disabled={!rendered || rendering || saving || matchedDraws === 0}
              onClick={handleBrowserDownload}
            >
              浏览器下载
            </button>
          )}
          <button
            type="button"
            class="btn primary"
            disabled={!rendered || rendering || saving || matchedDraws === 0}
            onClick={() => void handleSaveOrShare()}
          >
            {saving
              ? "处理中…"
              : caps.isMobile
                ? `分享 / 保存图片${rendered && rendered.parts.length > 1 ? `（${rendered.parts.length}张）` : ""}`
                : `保存到本地${rendered && rendered.parts.length > 1 ? `（${rendered.parts.length}张）` : ""}`}
          </button>
        </div>

        {savedResult && (
          <div class="info-box" style={{ marginTop: "10px", marginBottom: 0 }}>
            <div>
              已导出 {savedResult.count} 张：{savedResult.files.join("、")}
            </div>
            {!caps.isMobile && <div class="muted">位置：{savedResult.dir}</div>}
            {caps.hasOpenFolder && (
              <div class="row-inline" style={{ marginTop: "6px" }}>
                <button type="button" class="btn" onClick={() => void handleOpenExports()}>
                  打开导出文件夹
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
