import { Vault } from "../../core/auth/vault.js";
import {
  createQrSessionStore,
  handlePassportInspect,
  handleQrCreate,
  handleQrPoll,
  handleVaultClear,
  handleVaultList,
} from "../../core/routes/passport.js";
import type { VaultAdapter } from "../../core/routes/types.js";
import type { Router } from "../http.js";
import type { AppDeps } from "../index.js";

export function createServerVaultAdapter(deps: Pick<AppDeps, "dataDir" | "vaultCrypto">): VaultAdapter {
  const getVault = () => new Vault(deps.dataDir, deps.vaultCrypto);
  return {
    canSave: () => deps.dataDir !== ":memory:",
    save(id, provider, token, label) {
      getVault().save(id, provider, token, label);
    },
    list() {
      if (deps.dataDir === ":memory:") return [];
      return getVault()
        .list()
        .map(({ id, provider, label, createdAt }) => ({
          id,
          provider,
          label: label ?? "",
          createdAt,
        }));
    },
    load(id) {
      if (deps.dataDir === ":memory:") return null;
      return getVault().load(id);
    },
    clear() {
      if (deps.dataDir === ":memory:") return 0;
      return getVault().clear();
    },
  };
}

export function register(router: Router, deps: AppDeps): void {
  const qrStore = createQrSessionStore();
  const vault = createServerVaultAdapter(deps);

  router.post("/api/passport/inspect", async (c) => {
    const body = await c.json<{ input?: unknown; provider?: unknown; save?: unknown }>();
    return handlePassportInspect({ vault, fetch: deps.fetch }, body);
  });

  router.post("/api/passport/qr", async (c) => {
    const body = await c.json<{ provider?: unknown; save?: unknown }>();
    return handleQrCreate({ vault, qrStore, fetch: deps.fetch }, body);
  });

  router.get("/api/passport/qr/:scanId", (c) =>
    handleQrPoll({ vault, qrStore, fetch: deps.fetch }, c.params.scanId ?? ""),
  );

  router.get("/api/passport/vault", () => handleVaultList(vault));

  router.delete("/api/passport/vault", () => handleVaultClear(vault));
}
