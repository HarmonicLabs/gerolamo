/**
 * Request handlers shared by the Electrobun side (index.ts) and the Android
 * shell (mobile.ts): every UI call is a method name plus plain JSON params.
 */
import { detectInstallation } from "./detect";
import {
  getNodeStatus,
  healthCheck,
  submitTx,
  mempool,
  listNodes,
  logs,
  openExternal,
  pickDirectory,
  startNode,
  attachNode,
  stopNode,
  wipeChainDb,
  wipeSnapshots,
  writeConfig,
} from "./nodeService";
import { getAppDb, getPref, setPref } from "./database";
import {
  bootstrapLogs,
  bootstrapStatus,
  markBootstrapSkipped,
  startBootstrap,
  stopBootstrap,
} from "./mithrilService";

type IdParams = { id?: string; maxLines?: number; config?: any; url?: string; key?: string; value?: string | null };

function asParams(params?: unknown): IdParams {
  return params && typeof params === "object" ? (params as IdParams) : {};
}

export function createHandlers() {
  return {
    async detect(_params?: unknown) {
      return detectInstallation();
    },
    async writeConfig(params?: unknown) {
      return writeConfig(asParams(params).config ?? {});
    },
    async list(_params?: unknown) {
      return listNodes();
    },
    async pickPath(_params?: unknown) {
      return pickDirectory();
    },
    async "node.start"(params?: unknown) {
      return startNode(asParams(params).config ?? {});
    },
    async "node.attach"(params?: unknown) {
      const p = asParams(params) as { port?: number; name?: string; network?: any; dbPath?: string; logPath?: string };
      if (!p.port) return { ok: false, error: "port required" };
      return attachNode({ port: Number(p.port), name: p.name, network: p.network, dbPath: p.dbPath, logPath: p.logPath });
    },
    async "node.stop"(params?: unknown) {
      const id = asParams(params).id;
      if (!id) return { success: false, error: "id required" };
      return stopNode(id);
    },
    async "node.status"(params?: unknown) {
      const id = asParams(params).id;
      if (!id) return null;
      return getNodeStatus(id);
    },
    async "node.health"(params?: unknown) {
      const id = asParams(params).id;
      if (!id) return { healthy: false, message: "id required" };
      return healthCheck(id);
    },
    async "node.logs"(params?: unknown) {
      const p = asParams(params);
      if (!p.id) return { ok: false, lines: [], error: "id required" };
      return logs(p.id, p.maxLines ?? 120);
    },
    async "node.mempool"(params?: unknown) {
      const id = asParams(params).id;
      if (!id) return { ok: false, count: 0, txs: [], error: "id required" };
      return mempool(id);
    },
    async "node.submitTx"(params?: unknown) {
      const p = asParams(params) as { id?: string; txHex?: string };
      if (!p.id || !p.txHex) return { ok: false, status: 0, body: null, error: "id and txHex required" };
      return submitTx(p.id, p.txHex);
    },
    async "bootstrap.start"(params?: unknown) {
      const id = asParams(params).id;
      if (!id) return { ok: false, error: "id required" };
      return startBootstrap(id);
    },
    async "bootstrap.stop"(_params?: unknown) {
      return stopBootstrap();
    },
    async "bootstrap.status"(params?: unknown) {
      const id = asParams(params).id;
      if (!id) {
        return {
          stage: "idle",
          stageLabel: "",
          processAlive: false,
          snapshotHuman: null,
          dataHuman: null,
          immutableCount: null,
          logPath: null,
          pid: null,
          exitCode: null,
        };
      }
      return bootstrapStatus(id);
    },
    async "bootstrap.logs"(params?: unknown) {
      const p = asParams(params);
      if (!p.id) return { ok: false, lines: [] };
      return bootstrapLogs(p.id, p.maxLines ?? 120);
    },
    async "bootstrap.skip"(params?: unknown) {
      const id = asParams(params).id;
      if (!id) return { ok: false, error: "id required" };
      return markBootstrapSkipped(id);
    },
    async openExternal(params?: unknown) {
      const url = asParams(params).url;
      if (!url) return { ok: false, error: "url required" };
      return openExternal(url);
    },
    async "wipe.db"(params?: unknown) {
      const id = asParams(params).id;
      if (!id) return { ok: false, error: "id required" };
      return wipeChainDb(id);
    },
    async "pref.get"(params?: unknown) {
      const key = asParams(params).key;
      if (!key) return { value: null };
      return { value: getPref(getAppDb(), key) };
    },
    async "pref.set"(params?: unknown) {
      const p = asParams(params);
      if (!p.key) return { ok: false, error: "key required" };
      setPref(getAppDb(), p.key, p.value ?? null);
      return { ok: true };
    },
    async "wipe.snapshots"(params?: unknown) {
      const id = asParams(params).id;
      if (!id) return { ok: false, error: "id required" };
      return wipeSnapshots(id);
    },
  };
}
