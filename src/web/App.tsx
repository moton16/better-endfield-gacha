import { useCallback, useEffect, useMemo, useState } from "preact/hooks";
import { DEFAULT_USER_PREFS, normalizePrefs, type UserPrefs } from "../core/prefs.js";
import { ApiError, api, bootstrapKey, clearKey, hasApiTransport } from "./api/client.js";
import { isMock } from "./api/mock.js";
import type { AccountAnalysis, AccountAvatarResponse, AccountSummary, DeleteAccountResponse } from "./api/types.js";
import { AvatarPickerDialog } from "./components/AvatarPickerDialog.js";
import { DataDialog } from "./components/DataDialog.js";
import { DeleteAccountDialog } from "./components/DeleteAccountDialog.js";
import { ExportImageDialog } from "./components/ExportImageDialog.js";
import { Header, readStoredAvatar, writeStoredAvatar } from "./components/Header.js";
import { KeyPrompt } from "./components/KeyPrompt.js";
import { PoolSection } from "./components/PoolSection.js";
import { PoolTabs } from "./components/PoolTabs.js";
import { SummaryCards } from "./components/SummaryCards.js";
import { SyncDialog } from "./components/SyncDialog.js";
import { Toast } from "./components/Toast.js";
import { UpdateDialog } from "./components/UpdateDialog.js";
import { refreshMediaManifest } from "./lib/media.js";
import { getPlatformCapabilities } from "./lib/platform.js";
import {
  deriveCostSummary,
  deriveGlobalSummary,
  deriveUiCards,
  groupMatchesUiTab,
  type UiTab,
} from "./lib/bar.js";

const SHOW_FIVE_KEY = "beg.show5";
const PRIVACY_KEY = "beg.privacy";
const LAST_ACC_KEY = "beg.lastAccount";

function readLocalPrefs(): UserPrefs {
  try {
    const rawPriv = localStorage.getItem(PRIVACY_KEY);
    return normalizePrefs({
      privacy: rawPriv === null ? DEFAULT_USER_PREFS.privacy : rawPriv !== "0",
      showFiveStar: localStorage.getItem(SHOW_FIVE_KEY) === "1",
      lastAccountKey: localStorage.getItem(LAST_ACC_KEY) ?? "",
    });
  } catch {
    return { ...DEFAULT_USER_PREFS };
  }
}

function writeLocalPrefs(patch: Partial<UserPrefs>): void {
  try {
    if (patch.showFiveStar !== undefined) {
      localStorage.setItem(SHOW_FIVE_KEY, patch.showFiveStar ? "1" : "0");
    }
    if (patch.privacy !== undefined) {
      localStorage.setItem(PRIVACY_KEY, patch.privacy ? "1" : "0");
    }
    if (patch.lastAccountKey !== undefined) {
      if (patch.lastAccountKey) localStorage.setItem(LAST_ACC_KEY, patch.lastAccountKey);
      else localStorage.removeItem(LAST_ACC_KEY);
    }
  } catch {
    // 忽略受限环境
  }
}

export function App() {
  const mock = isMock();
  const caps = getPlatformCapabilities();
  const [accounts, setAccounts] = useState<AccountSummary[]>([]);
  const [accountKey, setAccountKey] = useState("");
  const [analysis, setAnalysis] = useState<AccountAnalysis | null>(null);
  const [tab, setTab] = useState<UiTab>("special");
  const [showFiveStar, setShowFiveStar] = useState<boolean>(() => readLocalPrefs().showFiveStar);
  const [prefsReady, setPrefsReady] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [keyReason, setKeyReason] = useState<string | null>(null);
  const [dialog, setDialog] = useState<
    "sync" | "data" | "avatar" | "update" | "delete" | "exportImage" | null
  >(null);
  const [privacy, setPrivacy] = useState(true);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  const handleAuthError = useCallback((err: unknown): boolean => {
    if (err instanceof ApiError && err.status === 401) {
      clearKey();
      setDialog(null);
      setKeyReason("密钥失效或未提供。请重新运行 `beg serve`，或粘贴启动时打印的密钥。");
      return true;
    }
    return false;
  }, []);

  const persistPrefs = useCallback(
    (patch: Partial<UserPrefs>) => {
      writeLocalPrefs(patch);
      void api<UserPrefs>("/api/prefs", { method: "PUT", body: patch }).catch((err) => {
        handleAuthError(err);
      });
    },
    [handleAuthError],
  );

  const handleToggleFiveStar = useCallback(() => {
    setShowFiveStar((prev) => {
      const next = !prev;
      persistPrefs({ showFiveStar: next });
      return next;
    });
  }, [persistPrefs]);

  const handleTogglePrivacy = useCallback(() => {
    setPrivacy((prev) => {
      const next = !prev;
      persistPrefs({ privacy: next });
      return next;
    });
  }, [persistPrefs]);

  const handleAccountChange = useCallback(
    (nextKey: string) => {
      setAccountKey(nextKey);
      persistPrefs({ lastAccountKey: nextKey });
    },
    [persistPrefs],
  );

  const loadAnalysis = useCallback(
    async (key: string) => {
      if (!key) {
        setAnalysis(null);
        return;
      }
      setLoading(true);
      setError(null);
      try {
        const res = await api<AccountAnalysis>(
          `/api/accounts/${encodeURIComponent(key)}/analysis`,
        );
        setAnalysis(res);
      } catch (err) {
        if (handleAuthError(err)) return;
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(false);
      }
    },
    [handleAuthError],
  );

  const loadPrefsSafe = useCallback(async (): Promise<{ prefs: UserPrefs; aborted: boolean }> => {
    try {
      const res = await api<UserPrefs>("/api/prefs");
      const norm = normalizePrefs(res);
      writeLocalPrefs(norm);
      return { prefs: norm, aborted: false };
    } catch (err) {
      if (handleAuthError(err)) return { prefs: readLocalPrefs(), aborted: true };
      return { prefs: readLocalPrefs(), aborted: false };
    }
  }, [handleAuthError]);

  const bootstrapData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [{ prefs, aborted }, list] = await Promise.all([
        loadPrefsSafe(),
        api<AccountSummary[]>("/api/accounts"),
      ]);
      if (aborted) return;
      const sorted = [...list].sort((a, b) => b.updatedAt - a.updatedAt);
      setPrivacy(prefs.privacy);
      setShowFiveStar(prefs.showFiveStar);
      setAccounts(sorted);
      const preferred =
        prefs.lastAccountKey && sorted.some((a) => a.accountKey === prefs.lastAccountKey)
          ? prefs.lastAccountKey
          : (sorted[0]?.accountKey ?? "");
      setAccountKey(preferred);
      setPrefsReady(true);
      if (sorted.length === 0) {
        setAnalysis(null);
      }
    } catch (err) {
      if (handleAuthError(err)) return;
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [handleAuthError, loadPrefsSafe]);

  const loadAccounts = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await api<AccountSummary[]>("/api/accounts");
      const sorted = [...list].sort((a, b) => b.updatedAt - a.updatedAt);
      setAccounts(sorted);
      setAccountKey((prev) => {
        if (prev && sorted.some((a) => a.accountKey === prev)) return prev;
        const next = sorted[0]?.accountKey ?? "";
        persistPrefs({ lastAccountKey: next });
        return next;
      });
      if (sorted.length === 0) {
        setAnalysis(null);
      }
    } catch (err) {
      if (handleAuthError(err)) return;
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [handleAuthError, persistPrefs]);

  useEffect(() => {
    const key = bootstrapKey();
    if (!key && !mock && !caps.isMobile && !hasApiTransport()) {
      setKeyReason("请输入启动 `beg serve` 时打印的访问密钥（或通过带 #k= 的链接打开）。");
      return;
    }
    void bootstrapData();
  }, [mock, caps.isMobile, bootstrapData]);

  useEffect(() => {
    if (prefsReady && accountKey) {
      void loadAnalysis(accountKey);
    }
  }, [prefsReady, accountKey, loadAnalysis]);

  async function refreshAll() {
    await loadAccounts();
    if (accountKey) {
      await loadAnalysis(accountKey);
    }
  }

  const handleSelectAvatar = useCallback(
    async (nextAvatar: string) => {
      if (!accountKey) return;
      try {
        const res = await api<AccountAvatarResponse>(
          `/api/accounts/${encodeURIComponent(accountKey)}/avatar`,
          { method: "PUT", body: { avatar: nextAvatar } },
        );
        const savedAvatar = res.avatar ?? nextAvatar;
        writeStoredAvatar(accountKey, savedAvatar);
        setAccounts((prev) =>
          prev.map((a) => (a.accountKey === accountKey ? { ...a, avatar: savedAvatar } : a)),
        );
        showToast(savedAvatar ? "已更新头像" : "已恢复默认头像");
      } catch (err) {
        if (handleAuthError(err)) return;
        throw err;
      }
    },
    [accountKey, handleAuthError, showToast],
  );

  const handleDeletedAccount = useCallback(
    async (res: DeleteAccountResponse) => {
      writeStoredAvatar(res.accountKey, "");
      await loadAccounts();
    },
    [loadAccounts],
  );

  const currentAccount = useMemo(
    () => accounts.find((a) => a.accountKey === accountKey) ?? null,
    [accounts, accountKey],
  );
  const globalSummary = useMemo(
    () => (analysis ? deriveGlobalSummary(analysis) : null),
    [analysis],
  );
  const costSummary = useMemo(
    () => (analysis ? deriveCostSummary(analysis) : null),
    [analysis],
  );
  const uiCards = useMemo(
    () => (analysis ? deriveUiCards(analysis) : []),
    [analysis],
  );
  const tabGroups = analysis
    ? analysis.groups.filter((g) => groupMatchesUiTab(g, tab) && g.total > 0)
    : [];

  return (
    <div class="app-shell">
      <Header
        accounts={accounts}
        accountKey={accountKey}
        onAccountChange={handleAccountChange}
        privacy={privacy}
        onTogglePrivacy={handleTogglePrivacy}
        onOpenSync={() => setDialog("sync")}
        onOpenData={() => setDialog("data")}
        onOpenUpdate={caps.hasSelfUpdate ? () => setDialog("update") : undefined}
        onOpenShareImage={analysis && currentAccount ? () => setDialog("exportImage") : undefined}
        onOpenAvatarPicker={() => setDialog("avatar")}
        onRequestDeleteAccount={() => setDialog("delete")}
        mock={mock}
        globalSummary={globalSummary}
        costSummary={costSummary}
        onToast={showToast}
      />

      {error && (
        <div class="card empty-card">
          <div class="warn-text">{error}</div>
          <button type="button" class="btn primary" onClick={() => void refreshAll()}>
            重试
          </button>
        </div>
      )}

      {!error && loading && !analysis && (
        <div class="skeleton-list" aria-label="加载中">
          <div class="skeleton" />
          <div class="skeleton" />
          <div class="skeleton" />
        </div>
      )}

      {!error && !loading && accounts.length === 0 && !keyReason && (
        <div class="card empty-card">
          <div>还没有抽卡数据，点击同步获取记录或导入备份。</div>
          <div class="row-inline">
            <button type="button" class="btn primary" onClick={() => setDialog("sync")}>
              同步数据
            </button>
            <button type="button" class="btn" onClick={() => setDialog("data")}>
              导入备份
            </button>
          </div>
        </div>
      )}

      {analysis && globalSummary && (
        <main>
          <SummaryCards
            cards={uiCards}
            globalSummary={globalSummary}
            activeTab={tab}
            onSelectTab={setTab}
          />

          <section class="view-record-area" aria-label="抽卡记录明细">
            <PoolTabs
              active={tab}
              onChange={setTab}
              showFiveStar={showFiveStar}
              onToggleFiveStar={handleToggleFiveStar}
            />

            {tabGroups.length === 0 ? (
              <div class="record-area-empty">当前分类下暂无抽卡记录</div>
            ) : (
              <div class="pool-list">
                {tabGroups.map((group) => (
                  <PoolSection key={group.key} group={group} showFiveStar={showFiveStar} />
                ))}
              </div>
            )}
          </section>

          <div class="footer-actions">
            {currentAccount && (
              <button
                type="button"
                class="footer-data-btn"
                onClick={() => setDialog("exportImage")}
              >
                <span>生成长图/组图</span>
              </button>
            )}
            <button
              type="button"
              class="footer-data-btn"
              onClick={() => setDialog("data")}
            >
              <svg viewBox="0 0 16 16" width="12" height="12" fill="none" aria-hidden="true">
                <path
                  d="M8 2.5v7.5M5 5.5L8 2.5l3 3M3 10.5v2a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1v-2"
                  stroke="currentColor"
                  stroke-width="1.3"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
              </svg>
              <span>数据导入导出</span>
            </button>
          </div>

          {analysis.notes.length > 0 && (
            <div class="notes">
              {analysis.notes.map((n, i) => (
                <p key={i}>※ {n}</p>
              ))}
            </div>
          )}
        </main>
      )}

      {keyReason && (
        <KeyPrompt
          reason={keyReason}
          onSubmit={() => {
            setKeyReason(null);
            void bootstrapData();
          }}
        />
      )}

      {dialog === "sync" && (
        <SyncDialog
          onClose={() => setDialog(null)}
          onSynced={refreshAll}
          onToast={showToast}
          onAuthError={handleAuthError}
        />
      )}

      {dialog === "data" && (
        <DataDialog
          accounts={accounts}
          currentAccountKey={accountKey}
          privacy={privacy}
          onClose={() => setDialog(null)}
          onDataChanged={refreshAll}
          onToast={showToast}
          onAuthError={handleAuthError}
        />
      )}

      {dialog === "avatar" && currentAccount && (
        <AvatarPickerDialog
          accountKey={currentAccount.accountKey}
          currentAvatar={currentAccount.avatar || readStoredAvatar(currentAccount.accountKey)}
          nickname={currentAccount.nickname}
          privacy={privacy}
          onSelectAvatar={handleSelectAvatar}
          onClose={() => setDialog(null)}
        />
      )}

      {dialog === "update" && (
        <UpdateDialog
          onClose={() => setDialog(null)}
          onMediaUpdated={async () => {
            await refreshMediaManifest();
            await refreshAll();
          }}
          onToast={showToast}
          onAuthError={handleAuthError}
        />
      )}

      {dialog === "delete" && currentAccount && (
        <DeleteAccountDialog
          account={currentAccount}
          accounts={accounts}
          privacy={privacy}
          onClose={() => setDialog(null)}
          onDeleted={handleDeletedAccount}
          onToast={showToast}
          onAuthError={handleAuthError}
        />
      )}

      {dialog === "exportImage" && currentAccount && analysis && (
        <ExportImageDialog
          account={currentAccount}
          analysis={analysis}
          tab={tab}
          privacy={privacy}
          showFiveStar={showFiveStar}
          onClose={() => setDialog(null)}
          onToast={showToast}
          onAuthError={handleAuthError}
        />
      )}

      <Toast message={toast} onClose={() => setToast(null)} />
    </div>
  );
}
