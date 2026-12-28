import { Component, For, Show, createEffect, createResource, createSignal, onCleanup, onMount } from "solid-js";
import { manager } from "../lib/manager";
import { eraProgress } from "../../shared/eraSchedule";
import { gerolamoHttpBase, type BootstrapStatus, type HealthResult, type InstanceConfig, type StatusResult, instanceLabel } from "../../shared/types";
import { formatBytes, formatCores, formatPercent, nodeCoresBusy, nodeCpuShare, nodeMemShare, type ResourceSnapshot } from "../../shared/resources";
import { DEFAULT_WINDOW_MIN, HISTORY_WINDOWS_MIN, pushSample, series, spanLabel, windowSamples, type ResourceSample } from "../../shared/history";
import type { MempoolSnapshot } from "../../shared/types";
import { TimeSeries } from "./ui/TimeSeries";
import { DEFAULT_NODE_SETTINGS, type NodeSettings } from "../../shared/nodeSettings";
import { NodeConfigForm } from "./NodeConfigForm";
import { FirstRunWizard } from "./FirstRunWizard";
import type { FirstRunNetwork } from "../../shared/firstRun";
import { cn } from "../lib/cn";
import { Badge } from "./ui/Badge";
import { ProgressBar } from "./ui/ProgressBar";
import { ProgressRing } from "./ui/ProgressRing";
import { Stat } from "./ui/Stat";
import {
  btnPrimary,
  btnSecondary,
  btnDanger,
  LogFollowPre,
  ConfirmDialog,
} from "./nodeUI";

type PageId = "overview" | "pools" | "node" | "mithril" | "transactions" | "logs" | "docs";

const NAV: { id: PageId; label: string }[] = [
  { id: "overview", label: "Node" },
  { id: "pools", label: "Pools" },
  { id: "node", label: "Config" },
  { id: "mithril", label: "Mithril" },
  { id: "transactions", label: "Transactions" },
  { id: "logs", label: "Logs" },
  { id: "docs", label: "Docs" },
];

const ControlCenter: Component = () => {
  const [page, setPage] = createSignal<PageId>("overview");
  const [name, setName] = createSignal("");
  const [network, setNetwork] = createSignal<"preprod" | "mainnet" | "preview">("preprod");
  const [port, setPort] = createSignal(3030);
  const [dbPath, setDbPath] = createSignal("");
  const [snapshotDir, setSnapshotDir] = createSignal("");
  const [n2cSocket, setN2cSocket] = createSignal("");
  const [skipApply, setSkipApply] = createSignal(false);
  const [settings, setSettings] = createSignal<NodeSettings>({ ...DEFAULT_NODE_SETTINGS });
  const patchSettings = (p: Partial<NodeSettings>) => setSettings({ ...settings(), ...p });

  const [activeConfig, setActiveConfig] = createSignal<InstanceConfig | null>(null);
  const [configWritten, setConfigWritten] = createSignal(false);
  const [nodeRunning, setNodeRunning] = createSignal(false);
  const [bootstrapReady, setBootstrapReady] = createSignal(false);
  const [health, setHealth] = createSignal<HealthResult | null>(null);
  const [sync, setSync] = createSignal<StatusResult["sync"]>(null);
  const [resources, setResources] = createSignal<ResourceSnapshot | null>(null);
  const [boot, setBoot] = createSignal<BootstrapStatus | null>(null);
  const [logLines, setLogLines] = createSignal<string[]>([]);
  const [bootLogLines, setBootLogLines] = createSignal<string[]>([]);
  const [bootLogOpen, setBootLogOpen] = createSignal(false);
  const [busy, setBusy] = createSignal(false);
  const [statusMsg, setStatusMsg] = createSignal("");
  const [errorMsg, setErrorMsg] = createSignal("");
  const [docsHtml, setDocsHtml] = createSignal("");
  const [confirm, setConfirm] = createSignal<"db" | "snap" | null>(null);
  const [wizardDismissed, setWizardDismissed] = createSignal(false);
  const [nodesLoaded, setNodesLoaded] = createSignal(false);
  const [hasInstances, setHasInstances] = createSignal(false);
  const [attachPort, setAttachPort] = createSignal(3035);
  /** Mithril bootstrap process alive → it owns the DB (one writer). */
  const bootAlive = () => !!boot()?.processAlive;
  /** Why an action is blocked right now, or null when it is allowed. */
  const blockedBecause = (action: "bootstrap" | "skip" | "stopBootstrap" | "wipeSnap" | "startNode" | "wipeDb"): string | null => {
    switch (action) {
      case "bootstrap":
        if (nodeRunning()) return "Stop the node first: bootstrap and the node cannot both write the chain DB.";
        if (bootAlive()) return "Bootstrap is already running.";
        if (!hasRuntime()) return "Bun or the repo was not detected (Config page).";
        return null;
      case "skip":
        if (!activeConfig()?.id) return "Save the node config first.";
        if (bootAlive()) return "Bootstrap is running; stop it before skipping.";
        if (bootstrapReady()) return "Already marked ready/skipped.";
        return null;
      case "stopBootstrap":
        return bootAlive() ? null : "No bootstrap process is running.";
      case "wipeSnap":
        if (!activeConfig()?.id) return "Save the node config first.";
        if (bootAlive()) return "Bootstrap is running and using the snapshots.";
        return null;
      case "startNode":
        if (nodeRunning()) return "The node is already running.";
        if (bootAlive()) return "Mithril bootstrap holds the chain DB; stop it or wait for it to finish.";
        if (!hasRuntime()) return "Bun or the repo was not detected.";
        return null;
      case "wipeDb":
        if (!activeConfig()?.id) return "Save the node config first.";
        if (nodeRunning()) return "Stop the node first.";
        if (bootAlive()) return "Stop Mithril bootstrap first.";
        return null;
    }
  };

  let healthTimer: ReturnType<typeof setInterval> | null = null;
  let bootTimer: ReturnType<typeof setInterval> | null = null;
  /** The status refresh of the instance being followed; pushed node events call it early. */
  let statusTick: (() => Promise<void>) | null = null;
  let statusTickId: string | null = null;
  let eventTimer: ReturnType<typeof setTimeout> | null = null;
  /** One sample per status poll (2 s); the store holds the 10-minute maximum window. */
  const [history, setHistory] = createSignal<ResourceSample[]>([]);
  const [windowMin, setWindowMin] = createSignal<number>(DEFAULT_WINDOW_MIN);
  /** The samples shown in the graphs: the last `windowMin` minutes. */
  const shown = () => windowSamples(history(), windowMin());
  const [txHex, setTxHex] = createSignal("");
  const [txBusy, setTxBusy] = createSignal(false);
  const [txResult, setTxResult] = createSignal<{ ok: boolean; text: string } | null>(null);
  const [mempoolSnap, setMempoolSnap] = createSignal<MempoolSnapshot | null>(null);
  const refreshMempool = async () => {
    const id = activeConfig()?.id;
    if (!id || !nodeRunning()) return setMempoolSnap(null);
    try {
      setMempoolSnap(await manager.mempool(id));
    } catch (e: any) {
      setMempoolSnap({ ok: false, count: 0, txs: [], error: e?.message ?? String(e) });
    }
  };
  createEffect(() => {
    if (page() !== "transactions") return;
    void refreshMempool();
    const t = setInterval(() => void refreshMempool(), 3000);
    onCleanup(() => clearInterval(t));
  });
  const submitTx = async () => {
    const id = activeConfig()?.id;
    const hex = txHex().replace(/\s+/g, "");
    if (!id || !hex) return;
    setTxBusy(true);
    setTxResult(null);
    try {
      const r = await manager.submitTx(id, hex);
      if (r.ok) {
        // Blockfrost shape: the body is the tx id as a JSON string (older nodes sent { hash, mempool })
        const m = (typeof r.body === "string" ? { hash: r.body } : r.body) as { hash?: string; mempool?: { nTxs?: number; status?: string } };
        setTxResult({ ok: true, text: `accepted · tx ${m.hash ?? "?"}${m.mempool ? ` · mempool ${m.mempool.status ?? "?"} (${m.mempool.nTxs ?? "?"} tx)` : ""}` });
        setTxHex("");
        void refreshMempool();
      } else {
        setTxResult({ ok: false, text: r.error ?? `HTTP ${r.status}` });
      }
    } catch (e: any) {
      setTxResult({ ok: false, text: e?.message ?? String(e) });
    } finally {
      setTxBusy(false);
    }
  };

  const [detectInfo, { refetch: refetchDetect }] = createResource(async () => {
    try {
      return await manager.detect();
    } catch (e: any) {
      return {
        ok: false,
        bunPath: null,
        bunVersion: null,
        hostCores: 0,
        repoPath: null,
        repoVersion: null,
        hasStartEntry: false,
        error: e?.message || "detect failed",
      };
    }
  });

  const stopPolls = () => {
    if (healthTimer) {
      clearInterval(healthTimer);
      healthTimer = null;
    }
    if (bootTimer) {
      clearInterval(bootTimer);
      bootTimer = null;
    }
  };

  const startNodePolls = (id: string) => {
    if (healthTimer) clearInterval(healthTimer);
    statusTickId = id;
    const tick = async () => {
      try {
        const st = await manager.status(id);
        if (st?.running && !nodeRunning()) setStatusMsg(`Running · ${id}`);
        setNodeRunning(!!st?.running);
        // A single failed /metrics poll while the node runs must not blank the panels.
        if (st?.sync || !st?.running) setSync(st?.sync ?? null);
        setResources(st?.resources ?? null);
        if (st?.resources) {
          const r = st.resources;
          const sysMem = r.system.totalMemBytes > 0 ? (r.system.usedMemBytes / r.system.totalMemBytes) * 100 : null;
          setHistory((h) =>
            pushSample(h, {
              t: r.sampledAt,
              nodeCores: nodeCoresBusy(r.node),
              nodeRss: r.node?.rssBytes ?? null,
              nodeHeap: r.node?.heapUsedBytes ?? null,
              sysCpu: r.system.cpuPercent,
              sysMem,
              bps: st.sync?.multiPeer?.blocksPerSec ?? null,
            }),
          );
        }
        if (st?.health) setHealth(st.health);
        const logs = await manager.logs(id, 120);
        if (logs.ok) setLogLines(logs.lines);
      } catch {
        /* ignore */
      }
    };
    statusTick = tick;
    void tick();
    healthTimer = setInterval(tick, 2000);
  };

  // Pushed frames: refresh at once (debounced) instead of waiting for the next 2 s tick.
  onMount(() => {
    const off = manager.onNodeEvent((e) => {
      if (e.id !== statusTickId) return;
      if (e.type === "mempool") void refreshMempool();
      if (e.type !== "metrics" || eventTimer) return;
      eventTimer = setTimeout(() => {
        eventTimer = null;
        void statusTick?.();
      }, 250);
    });
    onCleanup(off);
  });

  const startBootPolls = (id: string) => {
    if (bootTimer) clearInterval(bootTimer);
    const tick = async () => {
      try {
        const st = await manager.bootstrapStatus(id);
        setBoot(st);
        if (st.stage === "ready") setBootstrapReady(true);
        const logs = await manager.bootstrapLogs(id, 80);
        if (logs.ok) setBootLogLines(logs.lines);
      } catch {
        /* ignore */
      }
    };
    void tick();
    bootTimer = setInterval(tick, 2000);
  };

  onCleanup(() => stopPolls());

  /** Load a saved instance into the form and start following it. */
  const loadInstance = async (target: InstanceConfig) => {
    setActiveConfig(target);
    setNetwork(target.network);
    if (target.name) setName(target.name);
    if (target.port) setPort(target.port);
    setDbPath(target.dbPath ?? "");
    setSnapshotDir(target.snapshotDir ?? "");
    setN2cSocket(target.n2cSocket ?? "");
    setSkipApply(!!target.skipApply);
    setSettings({ ...DEFAULT_NODE_SETTINGS, ...(target.nodeSettings ?? {}) });
    setConfigWritten(!!target.instanceDir);
    setBootstrapReady(target.bootstrapState === "ready");
    setSync(null);
    setResources(null);
    setHealth(null);
    const st = await manager.status(target.id);
    if (st?.running) {
      setNodeRunning(true);
      setStatusMsg(`Resumed running · ${instanceLabel(target)}`);
    } else {
      setNodeRunning(false);
      if (target.instanceDir) setStatusMsg(`Resumed instance · ${instanceLabel(target)}`);
    }
    // Poll whether or not it is up: the app autostarts a node that was running
    // when it last exited, and that spawn can land after this page has loaded.
    if (target.instanceDir) startNodePolls(target.id);
  };

  /**
   * The network dropdown selects an instance, it never retargets one: each
   * network has its own id, folder and chain DB under ~/.local/share/gerolamo.
   * Existing instance for that network → load it; none → a fresh, unsaved form
   * whose paths are computed on save.
   */
  const switchNetwork = async (net: "preprod" | "mainnet" | "preview") => {
    if (net === network() && activeConfig()?.network === net) return;
    stopPolls();
    setErrorMsg("");
    try {
      const nodes = await manager.list();
      const same = nodes.filter((n) => n.network === net);
      const target = same.find((n) => n.runState === "running") ?? same[0];
      if (target) {
        await loadInstance(target);
        return;
      }
    } catch (e) {
      console.error("[ControlCenter] switchNetwork list failed", e);
    }
    // No instance yet for this network: start from a clean form.
    setActiveConfig(null);
    setNetwork(net);
    setDbPath("");
    setSnapshotDir("");
    setN2cSocket("");
    setSkipApply(false);
    setSettings({ ...DEFAULT_NODE_SETTINGS });
    setConfigWritten(false);
    setBootstrapReady(false);
    setNodeRunning(false);
    setSync(null);
    setResources(null);
    setHealth(null);
    setStatusMsg(`New ${net} instance — save config.json to create it (DB and snapshot paths default under ~/.local/share/gerolamo/gerolamo-${net}-<id>/)`);
  };

  // Remember the selected instance across app restarts (stored in the app DB, not the browser).
  const LAST_INSTANCE_PREF = "lastInstanceId";
  createEffect(() => {
    const id = activeConfig()?.id;
    if (id) void manager.setPref(LAST_INSTANCE_PREF, id).catch(() => undefined);
  });

  onMount(() => {
    void (async () => {
      try {
        const nodes = await manager.list();
        const last = (await manager.getPref(LAST_INSTANCE_PREF).catch(() => ({ value: null }))).value;
        const remembered = last ? nodes.find((n) => n.id === last) : undefined;
        // Prefer: the instance the user last selected → a running one → any for the default network.
        const target =
          remembered ??
          nodes.find((n) => n.runState === "running") ??
          nodes.filter((n) => n.network === network())[0] ??
          nodes[0];
        setHasInstances(nodes.length > 0);
        setNodesLoaded(true);
        if (!target) return;
        await loadInstance(target);
      } catch (e) {
        console.error("[ControlCenter] hydrate failed", e);
      }
    })();
  });

  const hasRuntime = () => {
    const d = detectInfo();
    return !!(d?.ok && d.bunPath && d.repoPath && d.hasStartEntry);
  };

  const buildConfig = (): Partial<InstanceConfig> => {
    const prev = activeConfig();
    const d = detectInfo();
    return {
      id: prev?.id,
      name: name().trim() || undefined,
      network: network(),
      port: Number(port()) || 3030,
      repoPath: d?.repoPath || prev?.repoPath,
      bunPath: d?.bunPath || prev?.bunPath,
      instanceDir: prev?.instanceDir,
      dbPath: dbPath().trim() || undefined,
      snapshotDir: snapshotDir().trim() || undefined,
      n2cSocket: n2cSocket().trim() || null,
      skipApply: skipApply(),
      nodeSettings: settings(),
      pid: prev?.pid,
      runState: prev?.runState,
    };
  };

  const pick = async (kind: "db" | "snap") => {
    const res = await manager.pickPath();
    if ("cancelled" in res) return;
    if (kind === "db") {
      const p = res.path;
      setDbPath(/\.(db|sqlite|sqlite3)$/i.test(p) ? p : `${p.replace(/\/$/, "")}/gerolamo.db`);
    } else setSnapshotDir(res.path);
  };

  const handleWriteConfig = async () => {
    setErrorMsg("");
    setBusy(true);
    setStatusMsg("Writing instance config…");
    try {
      const result = await manager.writeConfig(buildConfig());
      if (!result.ok || !result.config) {
        setErrorMsg(result.error || "Failed to write config");
        return;
      }
      setActiveConfig(result.config);
      setConfigWritten(true);
      if (result.config.dbPath) setDbPath(result.config.dbPath);
      if (result.config.snapshotDir) setSnapshotDir(result.config.snapshotDir);
      setStatusMsg(`Config saved · ${instanceLabel(result.config)}`);
    } catch (e: any) {
      setErrorMsg(e?.message || "writeConfig failed");
    } finally {
      setBusy(false);
    }
  };

  const handleBootstrap = async () => {
    setErrorMsg("");
    setBusy(true);
    setBootLogOpen(true);
    setStatusMsg("Starting Mithril bootstrap…");
    try {
      const written = await manager.writeConfig(buildConfig());
      if (!written.ok || !written.config) {
        setErrorMsg(written.error || "Write config first");
        return;
      }
      setActiveConfig(written.config);
      setConfigWritten(true);
      if (written.config.dbPath) setDbPath(written.config.dbPath);
      if (written.config.snapshotDir) setSnapshotDir(written.config.snapshotDir);
      const id = written.config.id;
      const result = await manager.bootstrapStart(id);
      if (!result.ok) {
        setErrorMsg(result.error || "bootstrap failed");
        return;
      }
      setStatusMsg(`Bootstrap pid ${result.pid ?? "?"}`);
      startBootPolls(id);
    } catch (e: any) {
      setErrorMsg(e?.message || "bootstrap failed");
    } finally {
      setBusy(false);
    }
  };

  const handleSkipBootstrap = async () => {
    const id = activeConfig()?.id;
    if (!id) {
      setErrorMsg("Write config first");
      return;
    }
    const result = await manager.bootstrapSkip(id);
    if (!result.ok) {
      setErrorMsg(result.error || "skip failed");
      return;
    }
    setBootstrapReady(true);
    setStatusMsg("Skipped Mithril · using existing DB");
  };

  const handleStart = async () => {
    setErrorMsg("");
    setBusy(true);
    setStatusMsg("Starting Gerolamo…");
    try {
      const result = await manager.start(buildConfig());
      if (!result.success) {
        setErrorMsg(result.error || "Start failed");
        return;
      }
      if (result.config) {
        setActiveConfig(result.config);
        setConfigWritten(true);
      }
      setNodeRunning(true);
      setStatusMsg(`Started · pid ${result.pid ?? "?"}`);
      const id = result.config?.id || activeConfig()?.id;
      if (id) startNodePolls(id);
    } catch (e: any) {
      setErrorMsg(e?.message || "start failed");
    } finally {
      setBusy(false);
    }
  };

  /** First launch: network card → same Start path, then the wizard yields to the app. */
  const handleFirstRun = async (net: FirstRunNetwork) => {
    setErrorMsg("");
    setWizardDismissed(false);
    setNetwork(net);
    await handleStart();
    if (activeConfig()) setHasInstances(true);
  };

  /** Follow a supervisor-run node over its HTTP port (never spawned or stopped by the app). */
  const handleAttach = async () => {
    setErrorMsg("");
    setBusy(true);
    try {
      const result = await manager.attach({ port: attachPort() });
      if (!result.ok || !result.config) {
        setErrorMsg(result.error || "Attach failed");
        return;
      }
      stopPolls();
      await loadInstance(result.config);
      setStatusMsg(`Attached · ${instanceLabel(result.config)}`);
    } catch (e: any) {
      setErrorMsg(e?.message || "attach failed");
    } finally {
      setBusy(false);
    }
  };

  const handleStop = async () => {
    const id = activeConfig()?.id;
    if (!id) return;
    setBusy(true);
    try {
      const result = await manager.stop(id);
      if (!result.success) {
        setErrorMsg(result.error || "Stop failed");
        return;
      }
      setNodeRunning(false);
      setSync(null);
      setStatusMsg("Stopped");
    } catch (e: any) {
      setErrorMsg(e?.message || "stop failed");
    } finally {
      setBusy(false);
    }
  };

  const handleWipe = async (kind: "db" | "snap") => {
    const id = activeConfig()?.id;
    if (!id) return;
    setConfirm(null);
    setBusy(true);
    setErrorMsg("");
    try {
      const result = kind === "db" ? await manager.wipeDb(id) : await manager.wipeSnapshots(id);
      if (!result.ok) {
        setErrorMsg(result.error || "Wipe failed");
        return;
      }
      setStatusMsg(
        kind === "db"
          ? `Deleted chain DB · ${result.path || ""}`
          : `Deleted Mithril snapshots · ${result.removed ?? 0} entries in ${result.path || ""}`,
      );
    } catch (e: any) {
      setErrorMsg(e?.message || "wipe failed");
    } finally {
      setBusy(false);
    }
  };

  const formatMetric = (value: string | number | null | undefined) => {
    if (value == null) return "—";
    const numeric = Number(value);
    return Number.isFinite(numeric) ? numeric.toLocaleString("en-US") : String(value);
  };

  const go = (id: PageId) => {
    setPage(id);
    if (id === "docs") void loadDocs();
  };

  const loadDocs = async () => {
    try {
      const res = await fetch("./docs/guide.md");
      const text = await res.text();
      const { marked } = await import("marked");
      setDocsHtml(marked.parse(text, { async: false }) as string);
    } catch {
      setDocsHtml("<p>Could not load docs. See repo agent.md.</p>");
    }
  };

  const EMPTY_PEERS = { hot: 0, warm: 0, cold: 0, total: 0, hotKeys: [] as string[], warmKeys: [] as string[], coldSample: [] as string[], failedPeers: 0, recentErrors: [] as { key: string; error: string; failCount: number }[], maliciousPeers: [] as { key: string; reason: string; until: number }[] };
  /** Peer tiers, always defined so the panels never unmount. */
  const peers = () => sync()?.peers ?? EMPTY_PEERS;
  const mp = () => sync()?.multiPeer ?? null;
  const pct = () => {
    const s = sync();
    return s ? Math.max(0, Math.min(100, s.syncPercent)) : 0;
  };

  const pageTitle = () => NAV.find((n) => n.id === page())?.label ?? "Overview";
  const base = () => gerolamoHttpBase(port());

  return (
    <div class="app-shell flex h-screen bg-mesh bg-grid-subtle text-text">
      <aside class="app-sidebar flex flex-col h-screen border-r border-border bg-bg-raised/95 shrink-0 w-56 overflow-hidden">
        <div class="flex items-center h-14 px-4 border-b border-border gap-2">
          <img src="./gerolamo-logo.svg" alt="" class="h-8 w-8 rounded-md bg-white object-contain p-0.5" />
          <span class="font-mono text-[16px] font-bold tracking-wider text-accent text-glow-strong select-none">
            GEROLAMO
          </span>
        </div>
        <nav class="flex-1 flex flex-col gap-0.5 py-2 px-2 overflow-y-auto">
          <For each={NAV}>
            {(item) => (
              <button
                type="button"
                onClick={() => go(item.id)}
                class={cn(
                  "relative flex items-center h-10 px-3 rounded-[8px] text-[13px] font-medium transition-colors",
                  page() === item.id
                    ? "bg-accent-dim text-accent"
                    : "text-text-secondary hover:text-text hover:bg-bg-overlay",
                )}
                aria-current={page() === item.id ? "page" : undefined}
              >
                <Show when={page() === item.id}>
                  <div class="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r-full bg-accent" />
                </Show>
                {item.label}
              </button>
            )}
          </For>
        </nav>
        <div class="shrink-0 border-t border-border px-4 py-3">
          <p class="text-[10px] text-text-muted leading-tight">
            Harmonic Labs
            <br />
            <span class="text-text-dim">Gerolamo Node</span>
            <br />
            <span
              class="font-mono text-[10px] text-text-muted"
              title={`UI built ${new Date(__GEROLAMO_UI_BUILT_AT__).toLocaleString()}${sync()?.nodeVersion ? `\nnode ${sync()!.nodeVersion}` : ""}`}
            >
              ui {__GEROLAMO_UI_VERSION__}
              <Show when={sync()?.nodeVersion}> · node {sync()!.nodeVersion}</Show>
            </span>
          </p>
        </div>
      </aside>

      <div class="flex flex-1 flex-col min-w-0">
        <header class="app-header relative z-40 flex items-center h-12 shrink-0 border-b border-border bg-bg-card/90 px-5">
          <div class="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-accent/20 to-transparent" />
          <h1 class="text-[15px] font-semibold text-text tracking-tight">{pageTitle()}</h1>
          <Show when={page() === "overview"}>
            <div class="app-header-actions ml-4 flex items-center gap-2">
              <span data-tooltip={blockedBecause("startNode") ?? "Spawn the node for this instance."}>
                <button onClick={() => void handleStart()} disabled={busy() || nodeRunning() || !!blockedBecause("startNode")} class={btnPrimary}>
                  {busy() && !nodeRunning() ? "Starting…" : "Start"}
                </button>
              </span>
              <span data-tooltip={nodeRunning() ? "Stop the node cleanly (SIGTERM; SIGKILL only after 30 s)." : "The node is not running."}>
                <button onClick={() => void handleStop()} disabled={busy() || !activeConfig()?.id || !nodeRunning()} class={btnDanger}>
                  {busy() && nodeRunning() ? "Stopping…" : "Stop"}
                </button>
              </span>
            </div>
          </Show>
          <div class="app-header-status ml-auto flex items-center gap-4">
            <div class="flex items-center gap-2">
              <div
                class={cn(
                  "h-[7px] w-[7px] rounded-full",
                  nodeRunning() ? "bg-green pulse-live-green" : "bg-red pulse-live",
                )}
              />
              <span class="text-[11px] font-medium text-text-secondary">
                {nodeRunning() ? "Online" : "Offline"}
              </span>
            </div>
            <Show when={sync()}>
              <span class={cn("text-[11px] font-mono font-semibold tabular-nums", pct() >= 99.9 ? "text-green" : "text-amber")}>
                {pct().toFixed(2)}%
              </span>
            </Show>
            <Show when={sync()?.tipSlot && sync()!.tipSlot !== "0"}>
              <span class="text-[11px] font-mono text-text-dim tabular-nums">
                Slot {Number(sync()!.tipSlot).toLocaleString("en-US")}
              </span>
            </Show>
            <Badge variant="neon">{network().toUpperCase()}</Badge>
          </div>
        </header>

        <main class="flex-1 min-h-0 overflow-y-auto">
          <div class="app-main-inner mx-auto max-w-[1400px] px-6 py-6 space-y-6">
            <Show when={errorMsg()}>
              <div class="glass-card-accent p-3 text-sm text-accent">{errorMsg()}</div>
            </Show>
            <Show when={statusMsg()}>
              <div class="text-sm text-green">{statusMsg()}</div>
            </Show>

            <Show when={page() === "overview"}>
              <div class="flex flex-col gap-6">
                <Show when={sync()?.multiPeer?.halted}>
                  {(h) => (
                    <div class="rounded-[10px] border border-red/30 bg-red-dim p-4 text-[12px]" title={h().reason}>
                      <div class="font-semibold text-red">Sync halted at slot {Number(h().slot).toLocaleString("en-US")}</div>
                      <div class="mt-1 text-text-secondary">
                        A block every peer agrees on failed our ledger rules. That means the local ledger is inconsistent
                        (missing or extra UTxOs), not that a peer lied. Nothing more is applied until the database is
                        repaired: stop the node, use <span class="font-mono">Wipe DB</span> on the Config page, and start again.
                      </div>
                      <div class="mt-1 truncate font-mono text-[11px] text-text-dim">{h().reason}</div>
                    </div>
                  )}
                </Show>
                <div class="glass-card-accent p-6">
                  <div class="ov-head flex items-center justify-between mb-6">
                    <div class="ov-pills flex items-center gap-3">
                      <div class="flex items-center gap-2">
                        <div class={cn("h-[8px] w-[8px] rounded-full", nodeRunning() ? "bg-green pulse-live-green" : "bg-text-muted")} />
                        <span class="text-[13px] font-medium text-text">{nodeRunning() ? "Online" : "Offline"}</span>
                      </div>
                      <Badge variant="neon">{network().toUpperCase()}</Badge>
                      <Show when={sync()?.eraName}>
                        <Badge variant="muted">{sync()!.eraName}</Badge>
                      </Show>
                      <Show when={sync()?.epoch != null}>
                        <Badge
                          variant="muted"
                          title={sync()?.epochProgress && !sync()!.epochProgress!.live ? `Applying epoch ${sync()!.epoch}; the network clock is in epoch ${sync()!.epochProgress!.clockEpoch} (${sync()!.epochProgress!.epochsBehind} behind)` : undefined}
                        >
                          Epoch {sync()!.epoch}
                          <Show when={sync()?.epochProgress && !sync()!.epochProgress!.live}>
                            <span class="text-text-muted"> / {sync()!.epochProgress!.clockEpoch}</span>
                          </Show>
                        </Badge>
                      </Show>
                      <Show when={sync()?.multiPeer?.mode}>
                        <Badge variant="muted">{sync()!.multiPeer!.mode} sync</Badge>
                      </Show>
                      <Show when={sync()?.inbound?.listening}>
                        <Badge
                          variant="cyan"
                          title={`Accepting inbound node-to-node connections on ${sync()!.inbound?.host ?? "?"}:${sync()!.inbound?.port ?? "?"} · ${sync()!.inbound?.clients ?? 0} connected`}
                        >
                          {sync()!.inbound?.clients ?? 0} inbound
                        </Badge>
                      </Show>
                      <Show when={sync()?.multiPeer?.bodyValidation}>
                        <Badge
                          variant={sync()!.multiPeer!.bodyValidation === "strict" ? "success" : "warning"}
                          title={
                            sync()!.multiPeer!.bodyValidation === "strict"
                              ? "Full validation: headers, body hashes, peer agreement and transaction rules are enforced. A failing block halts sync."
                              : "Tip sync: no ledger state behind the tip, so transaction rules and scripts are report-only. Headers, body hashes and peer agreement are still enforced."
                          }
                        >
                          {sync()!.multiPeer!.bodyValidation === "strict" ? "validation full" : "validation partial · tip"}
                        </Badge>
                      </Show>
                    </div>
                    <span class="text-[12px] font-mono text-text-dim">
                      {sync()?.uptimeSec != null ? `Uptime ${sync()!.uptimeSec}s` : "Start the node to live-tail tip"}
                    </span>
                  </div>
                  <div class="ov-progress flex items-center gap-6 mb-5">
                    <ProgressRing
                      value={pct()}
                      size={100}
                      strokeWidth={7}
                      variant={pct() >= 99.9 ? "green" : "accent"}
                      decimals={2}
                    />
                    <div class="flex flex-col flex-1 gap-3">
                      <div class="relative">
                        <ProgressBar value={pct()} variant={pct() >= 99.9 ? "green" : "accent"} />
                        <div class="shimmer-bar absolute inset-0 rounded-full pointer-events-none" />
                      </div>
                      <Show when={sync()?.epochProgress}>
                        {(ep) => (
                          <div
                            class="flex flex-col gap-1"
                            title={
                              ep().live
                                ? `Epoch ${ep().epoch} is the live epoch. ${ep().slotsLeft.toLocaleString("en-US")} slots between the node's tip and the network clock.`
                                : `The node is applying epoch ${ep().epoch}. ${ep().slotsLeft.toLocaleString("en-US")} of ${ep().lengthSlots.toLocaleString("en-US")} slots remain in it, then ${ep().epochsBehind - 1} more epoch${ep().epochsBehind - 1 === 1 ? "" : "s"} before the live epoch ${ep().clockEpoch}.`
                            }
                          >
                            <div class="flex items-center justify-between text-[11px]">
                              <span class="text-text-dim">
                                Epoch <span class="font-mono text-text">{ep().epoch}</span>
                                <Show when={!ep().live}>
                                  <span class="text-text-muted"> of {ep().clockEpoch} · {ep().epochsBehind} behind</span>
                                </Show>
                                <Show when={ep().live}>
                                  <span class="text-green"> · live</span>
                                </Show>
                              </span>
                              <span class="font-mono tabular-nums text-text">
                                {ep().percent.toFixed(1)}% · {ep().slotsLeft.toLocaleString("en-US")} slots left
                              </span>
                            </div>
                            <ProgressBar value={ep().percent} variant={ep().live ? "green" : "cyan"} />
                            {(() => {
                              const era = eraProgress(ep().epoch, network());
                              return (
                                <div
                                  class="flex items-center justify-between text-[11px]"
                                  title={
                                    era.nextEra
                                      ? `${era.era} runs from epoch ${era.startEpoch} to ${era.nextEpoch! - 1}; ${era.nextEra} begins at epoch ${era.nextEpoch}.`
                                      : `${era.era} began at epoch ${era.startEpoch}; no later hard fork is scheduled.`
                                  }
                                >
                                  <span class="text-text-dim">
                                    Era <span class="font-mono text-text">{era.era}</span>
                                    <span class="text-text-muted"> since epoch {era.startEpoch}</span>
                                  </span>
                                  <span class="font-mono tabular-nums text-text">
                                    <Show when={era.nextEra} fallback={<span class="text-text-muted">current era</span>}>
                                      {era.epochsLeft!.toLocaleString("en-US")} epoch{era.epochsLeft === 1 ? "" : "s"} left · {era.nextEra} at {era.nextEpoch}
                                    </Show>
                                  </span>
                                </div>
                              );
                            })()}
                          </div>
                        )}
                      </Show>
                    </div>
                  </div>
                  <div class="grid grid-cols-2 md:grid-cols-4 gap-4">
                    <div
                      class="flex flex-col items-center text-center rounded-[8px] bg-bg-sunken/50 py-3 px-2 min-h-[72px]"
                      title="Slot of the last block this node has applied to its local chain."
                    >
                      <span class="text-[10px] uppercase tracking-wider text-text-dim font-medium mb-1">Chain tip</span>
                      <span class="font-mono text-[18px] font-bold tabular-nums text-accent text-glow">
                        {formatMetric(sync()?.tipSlot)}
                      </span>
                    </div>
                    <div
                      class="flex flex-col items-center text-center rounded-[8px] bg-bg-sunken/50 py-3 px-2 min-h-[72px]"
                      title="Slot the network clock says it is right now. The gap to Chain tip is how far behind the node is."
                    >
                      <span class="text-[10px] uppercase tracking-wider text-text-dim font-medium mb-1">Network tip</span>
                      <span class="font-mono text-[18px] font-bold tabular-nums text-text">
                        {formatMetric(sync()?.networkTipSlot)}
                      </span>
                    </div>
                    <div
                      class="flex flex-col items-center text-center rounded-[8px] bg-bg-sunken/50 py-3 px-2 min-h-[72px]"
                      title={
                        "Unspent transaction outputs in this node's local ledger, genesis outputs included. " +
                        (sync()?.genesisUtxos && sync()!.genesisUtxos!.total > 0
                          ? `Genesis: ${sync()!.genesisUtxos!.total} output${sync()!.genesisUtxos!.total === 1 ? "" : "s"} seeded from the Byron genesis file` +
                            (sync()!.genesisUtxos!.avvm > 0 ? ` (${sync()!.genesisUtxos!.avvm} AVVM redeem)` : "") +
                            `, ${sync()!.genesisUtxos!.unspent} still unspent.`
                          : "No genesis outputs recorded in this database (it was created before genesis seeding existed, or is not a from-genesis sync).")
                      }
                    >
                      <span class="text-[10px] uppercase tracking-wider text-text-dim font-medium mb-1">UTxOs</span>
                      <span class="font-mono text-[18px] font-bold tabular-nums text-text">{formatMetric(sync()?.utxoCount)}</span>
                      <Show when={sync()?.genesisUtxos && sync()!.genesisUtxos!.total > 0}>
                        <span class="font-mono text-[10px] text-text-muted">
                          genesis {sync()!.genesisUtxos!.unspent}/{sync()!.genesisUtxos!.total} unspent
                        </span>
                      </Show>
                    </div>
                    <div
                      class="flex flex-col items-center text-center rounded-[8px] bg-bg-sunken/50 py-3 px-2 min-h-[72px]"
                      title="Peers with an active ChainSync connection. One is primary, the others cross-check its headers."
                    >
                      <span class="text-[10px] uppercase tracking-wider text-text-dim font-medium mb-1">Hot peers</span>
                      <span class="font-mono text-[18px] font-bold tabular-nums text-text">{formatMetric(sync()?.peers.hot ?? sync()?.hotPeers)}</span>
                    </div>
                  </div>
                </div>

                <div class="stagger grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-4">
                  <div class="glass-card-accent p-5">
                    <Stat label="Process" title={activeConfig()?.attached ? "This node runs under its own supervisor; the app follows it over its HTTP port." : "Whether the gerolamo bun process spawned by this app is alive."} value={nodeRunning() ? (activeConfig()?.attached ? "attached" : "alive") : "stopped"} accent glow size="md" />
                  </div>
                  <div class="glass-card-accent p-5">
                    <Stat label="HTTP" title="Health of the node's local HTTP API (MiniBF, /metrics) and its response time." value={health()?.healthy ? `ok · ${health()!.latencyMs ?? "?"}ms` : "down"} size="md" />
                  </div>
                  <div class="glass-card-accent p-5">
                    <Stat label="Port" title="Local port the node's HTTP API listens on." value={port()} size="md" />
                  </div>
                  <div class="glass-card-accent p-5">
                    <Stat label="Warm" title="Connected standby peers. Promoted to hot when a hot peer drops or misbehaves." value={sync()?.peers.warm ?? 0} accent glow glowColor="orange" size="md" />
                  </div>
                  <div class="glass-card-accent p-5">
                    <Stat label="Cold" title="Known peer addresses not currently connected, from topology and peer sharing." value={sync()?.peers.cold ?? 0} accent glow glowColor="cyan" size="md" />
                  </div>
                </div>

                <Show when={sync()?.producer}>
                  {(prod) => {
                    const p = () => prod();
                    const es = () => p().epochStats;
                    const nextIn = () => {
                      const next = p().nextLeaderSlot;
                      const tip = sync()?.networkTipSlot;
                      if (!next || !tip) return null;
                      const d = Number(next) - Number(tip);
                      if (d <= 0) return "now";
                      return d < 5400 ? `in ${Math.round(d / 60)} min` : `in ${(d / 3600).toFixed(1)} h`;
                    };
                    const when = (iso: string | null) => {
                      if (!iso) return "—";
                      const t = new Date(iso);
                      return Number.isNaN(t.getTime()) ? iso : t.toLocaleString(undefined, { hour12: false });
                    };
                    return (
                      <div class="glass-card-accent p-5 space-y-3" title="Block production, in gLiveView's terms: KES life, op-cert counters, missed slot leader checks, and this epoch's leader / ideal / luck, adopted, confirmed (10 blocks deep), invalid, missed, ghosted (rolled away), stolen (slot battle lost).">
                        <div class="flex items-center justify-between gap-3">
                          <h2 class="text-h2">Block production</h2>
                          <Badge variant={p().dryRun ? "muted" : "success"}>{p().dryRun ? "dry run" : "forging"}</Badge>
                        </div>
                        <div class="grid grid-cols-2 md:grid-cols-4 gap-4">
                          <Stat label="Pool" title="Pool id (cold key hash) this node forges for." value={p().poolId.slice(0, 12) + "…"} size="sm" />
                          <Stat label="KES current | remaining" title={`Current KES period, evolutions left of ${p().kes?.maxEvolutions ?? "?"}; the certificate expires ${when(p().kes?.expiresAt ?? null)}.`} value={p().kes ? `${p().kes!.period} | ${p().kes!.remaining}` : "—"} sub={p().kes ? `exp ${when(p().kes!.expiresAt)}` : undefined} size="sm" />
                          <Stat label="OP cert disk | chain" title="Operational certificate counter on disk and the last one the chain has seen for this pool." value={`${p().opcert.counter} | ${p().opcert.chainCounter ?? "none"}`} size="sm" />
                          <Stat label="Missed slot checks" title="Slots the wall-clock ticker never evaluated because the process stalled for more than a slot." value={p().missedLeaderChecks} accent glow glowColor={p().missedLeaderChecks > 0 ? "orange" : "green"} size="sm" />
                        </div>
                        <Show when={es()}>
                          {(e) => (
                            <div class="grid grid-cols-3 md:grid-cols-6 gap-4">
                              <Stat label={`Epoch ${e().epoch} leader`} title="Leader slots scheduled for this pool in the epoch." value={e().leader} accent glow size="sm" />
                              <Stat label="Ideal | luck" title="Expected slots for our stake (σ · f · epoch length) and leader / ideal." value={`${e().ideal == null ? "—" : e().ideal!.toFixed(2)} | ${e().luck == null ? "—" : e().luck!.toFixed(0) + "%"}`} size="sm" />
                              <Stat label="Adopted | confirmed" title="Blocks forged and applied to our chain; confirmed once 10 blocks deep." value={`${e().adopted} | ${e().confirmed}`} glow glowColor="green" size="sm" />
                              <Stat label="Invalid | missed" title="Forged blocks our own rules rejected; leader slots that passed without a forge." value={`${e().invalid} | ${e().missed}`} glow glowColor="orange" size="sm" />
                              <Stat label="Ghosted | stolen" title="Adopted blocks that rolled away with nothing at the slot; slot battles lost to another pool." value={`${e().ghosted} | ${e().stolen}`} glow glowColor="red" size="sm" />
                              <Stat label="Next leader slot" title="Next slot this pool leads, with the countdown from the network clock." value={p().nextLeaderSlot ? Number(p().nextLeaderSlot).toLocaleString("en-US") : "none"} sub={nextIn() ?? undefined} accent size="sm" />
                            </div>
                          )}
                        </Show>
                      </div>
                    );
                  }}
                </Show>

                <Show when={resources()}>
                  {(res) => {
                    const sys = () => res().system;
                    const node = () => res().node;
                    const sysMemPct = () => (sys().totalMemBytes > 0 ? (sys().usedMemBytes / sys().totalMemBytes) * 100 : 0);
                    const times = () => shown().map((h) => h.t);
                    const ago = () => `${spanLabel(shown())} ago`;
                    return (
                      <div class="glass-card p-4">
                        <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
                          <div class="text-[11px] font-semibold text-text-secondary">Resources</div>
                          <span class="w-full break-all font-mono text-[11px] text-text-dim" title={sys().cpuModel ?? ""}>
                            {node()?.pid ? `pid ${node()!.pid}` : "not running"}
                            {node()?.threads != null ? ` · ${node()!.threads} threads` : ""}
                            {sync()?.multiPeer ? ` · ${sync()!.multiPeer!.validationWorkers} workers` : ""}
                            {` · ${sys().cpus} cores · ${sys().platform}/${sys().arch}`}
                          </span>
                        </div>
                        <div class="mb-3 flex flex-wrap items-center gap-2 text-[10px]">
                          <span class="text-text-dim">window</span>
                          <For each={[...HISTORY_WINDOWS_MIN]}>
                            {(m) => (
                              <button
                                class={cn("whitespace-nowrap rounded-[4px] border px-2 py-0.5 font-mono", windowMin() === m ? "border-accent/30 bg-accent-dim text-accent" : "border-border text-text-secondary hover:text-text")}
                                onClick={() => setWindowMin(m)}
                              >
                                {m} min
                              </button>
                            )}
                          </For>
                          <span class="text-text-dim">· showing {spanLabel(shown())} · one sample per 2 s</span>
                        </div>
                        <Show when={node() && node()!.source === "none" && nodeRunning()}>
                          <div class="mb-3 text-[11px] text-text-muted">Waiting for the node's /metrics…</div>
                        </Show>
                        <div class="grid grid-cols-1 gap-5 lg:grid-cols-3">
                          <div class="flex flex-col gap-2">
                            <TimeSeries
                              title="CPU"
                              headline={`node ${formatCores(nodeCoresBusy(node()))} of ${sys().cpus} cores · host ${formatPercent(sys().cpuPercent)}`}
                              leftLabel={ago()}
                              times={times()}
                              minMax={2}
                              lines={[
                                { name: "node cores", color: "#00b3ff", values: series(shown(), "nodeCores"), format: (v) => `${Math.round(v)} cores` },
                                { name: "host", color: "#ff8a00", values: series(shown(), "sysCpu").map((v) => (Number.isFinite(v) ? (v / 100) * sys().cpus : v)), format: (v) => `${((v / Math.max(1, sys().cpus)) * 100).toFixed(0)}% (${Math.round(v)} cores)` },
                              ]}
                            />
                            <div class="flex items-center justify-between text-[10px] text-text-dim">
                              <span>node share of machine</span>
                              <span class="font-mono">{formatPercent(nodeCpuShare(node(), sys()), 1)} · load {sys().loadAvg[0]} / {sys().loadAvg[1]} / {sys().loadAvg[2]}</span>
                            </div>
                            <ProgressBar value={nodeCpuShare(node(), sys())} variant="cyan" />
                          </div>
                          <div class="flex flex-col gap-2">
                            <TimeSeries
                              title="Memory"
                              headline={`node ${formatBytes(node()?.rssBytes)} · host ${formatBytes(sys().usedMemBytes)} / ${formatBytes(sys().totalMemBytes)}`}
                              leftLabel={ago()}
                              times={times()}
                              minMax={512 * 1048576}
                              lines={[
                                { name: "node RSS", color: "#00e676", values: series(shown(), "nodeRss"), format: (v) => formatBytes(v) },
                                { name: "JS heap", color: "#9b59b6", values: series(shown(), "nodeHeap"), format: (v) => formatBytes(v) },
                              ]}
                            />
                            <div class="flex items-center justify-between text-[10px] text-text-dim">
                              <span>node share of machine · host {formatPercent(sysMemPct())} used</span>
                              <span class="font-mono">{formatPercent(nodeMemShare(node(), sys()), 1)}</span>
                            </div>
                            <ProgressBar value={nodeMemShare(node(), sys())} variant="cyan" />
                            <div class="flex items-center justify-between gap-3 text-[10px] text-text-dim">
                              <span title="Memory used by JavaScript objects in the node process, out of what the engine has reserved.">
                                JS heap <span class="font-mono text-text">{node()?.heapUsedBytes != null ? `${formatBytes(node()!.heapUsedBytes)} / ${formatBytes(node()!.heapTotalBytes)}` : "—"}</span>
                              </span>
                              <span title="Memory held outside the JS heap: CBOR buffers, SQLite, crypto.">
                                native / buffers <span class="font-mono text-text">{formatBytes(node()?.externalBytes)}</span>
                              </span>
                              <span title="Size of the SQLite chain database plus its WAL and SHM sidecar files.">
                                chain DB on disk <span class="font-mono text-text">{formatBytes(node()?.dbBytes)}</span>
                              </span>
                            </div>
                          </div>
                          <div class="flex flex-col gap-2">
                            <TimeSeries
                              title="Blocks / s"
                              headline={sync()?.multiPeer ? `${sync()!.multiPeer!.blocksPerSec.toFixed(0)} blocks/s · ${sync()!.multiPeer!.pendingHeaders} headers waiting` : "—"}
                              leftLabel={ago()}
                              times={times()}
                              minMax={10}
                              lines={[{ name: "applied", color: "#ff2d55", values: series(shown(), "bps"), format: (v) => `${v.toFixed(0)} blocks/s` }]}
                            />
                          </div>
                        </div>
                      </div>
                    );
                  }}
                </Show>

                <div class="grid grid-cols-1 lg:grid-cols-3 gap-3">
                  <div class="glass-card p-3">
                    <div class="mb-2 text-[11px] font-semibold text-green">Hot · ChainSync ({peers().hot})</div>
                    <Show when={(mp()?.peers.length ?? 0) > 0}>
                      <div class="mb-2 flex flex-col gap-1 font-mono text-[11px]">
                        <For each={mp()!.peers}>
                          {(p) => (
                            <div class="flex items-center gap-2 truncate">
                              <span
                                class={cn(
                                  "inline-block h-[6px] w-[6px] rounded-full",
                                  p.role === "primary"
                                    ? "bg-blue"
                                    : p.status === "agrees"
                                    ? "bg-green"
                                    : p.status === "divergent"
                                    ? "bg-red"
                                    : "bg-text-muted",
                                )}
                              />
                              <span class="truncate">{p.key}</span>
                              <span class="text-text-dim">
                                {p.role === "primary"
                                  ? "primary · drives the chain"
                                  : p.status === "agrees"
                                  ? `✓ agrees @${p.agreedAtSlot ?? "?"}${(p.lagSlots ?? 0) > 0 ? ` · ${p.lagSlots!.toLocaleString("en-US")} slots behind` : ""}`
                                  : p.status === "divergent"
                                  ? `✗ divergent @${p.divergenceSlot ?? "?"}`
                                  : p.status === "behind" && p.lagSlots != null
                                  ? `behind · ${p.lagSlots.toLocaleString("en-US")} slots · checking against our chain`
                                  : p.status}
                              </span>
                            </div>
                          )}
                        </For>
                      </div>
                    </Show>
                    <Show when={(mp()?.peers.length ?? 0) === 0}>
                      <div class="max-h-36 min-h-[40px] space-y-1 overflow-y-auto font-mono text-[11px] text-text-secondary">
                        <For each={peers().hotKeys}>{(peer) => <div class="truncate">{peer}</div>}</For>
                        <Show when={peers().hotKeys.length === 0}>
                          <div class="text-text-muted">{nodeRunning() ? "Connecting to peers…" : "Node stopped"}</div>
                        </Show>
                      </div>
                    </Show>
                  </div>
                  <div class="glass-card p-3">
                    <div class="mb-2 text-[11px] font-semibold text-amber">Warm · standby ({peers().warm})</div>
                    <div class="max-h-36 min-h-[40px] space-y-1 overflow-y-auto font-mono text-[11px] text-text-secondary">
                      <For each={peers().warmKeys}>{(peer) => <div class="truncate">{peer}</div>}</For>
                      <Show when={peers().warmKeys.length === 0}><div class="text-text-muted">No warm peers</div></Show>
                    </div>
                  </div>
                  <div class="glass-card p-3">
                    <div class="mb-2 text-[11px] font-semibold text-blue">Cold · known ({peers().cold})</div>
                    <div class="max-h-36 min-h-[40px] space-y-1 overflow-y-auto font-mono text-[11px] text-text-muted">
                      <For each={peers().coldSample}>{(peer) => <div class="truncate">{peer}</div>}</For>
                      <Show when={peers().coldSample.length === 0}><div class="text-text-muted">No cold peers</div></Show>
                    </div>
                  </div>
                </div>

                <div class="glass-card p-4">
                  <div class="mb-3 flex flex-wrap items-center justify-between gap-1">
                    <div class="text-[11px] font-semibold text-text-secondary">Multi-peer sync · honesty & pipeline</div>
                    <span class="font-mono text-[11px] text-text-dim">
                      quorum {mp()?.quorum ?? "—"} · {mp()?.validationWorkers ?? "—"} validation worker{(mp()?.validationWorkers ?? 0) === 1 ? "" : "s"}
                    </span>
                  </div>
                  <div class="grid grid-cols-2 gap-3 md:grid-cols-5">
                    <Stat label="Primary" title="Hot peer whose headers drive block download and apply. Others only verify." value={mp()?.primary ?? "—"} size="sm" />
                    <Stat
                      label="Verifiers agreeing" title="Verifier peers whose header hashes match the primary at the same slots."
                      value={mp() ? `${mp()!.agreeing} / ${Math.max(0, mp()!.peers.length - 1)}` : "—"}
                      accent
                      glow
                      glowColor={(mp()?.divergent ?? 0) > 0 ? "orange" : "green"}
                      size="sm"
                    />
                    <Stat label="Divergent" title="Peers that served a different header for a slot the primary already delivered. Held cold for an hour." value={mp()?.divergent ?? "—"} size="sm" />
                    <Stat
                      label="Ranges" title="BlockFetch ranges: downloading now, downloaded but waiting to apply in order, and re-issued after a failed or lying peer."
                      value={mp() ? `${mp()!.rangesInFlight} ↓ · ${mp()!.rangesAwaitingApply} wait · ${mp()!.rangeRetries} retry` : "—"}
                      size="sm"
                    />
                    <Stat label="Blocks / s" title="Blocks applied to the local ledger per second, recent average." value={mp() ? mp()!.blocksPerSec.toFixed(1) : "—"} accent glow size="sm" />
                  </div>
                  <Show when={peers().maliciousPeers.length > 0}>
                    <div class="mt-3 text-[11px] font-semibold text-red">Held cold for bad data</div>
                    <div class="mt-1 flex flex-col gap-1 font-mono text-[11px] text-text-dim">
                      <For each={peers().maliciousPeers}>
                        {(m) => <div class="truncate">{m.key} — {m.reason.replace(/^malicious:\s*/, "")}</div>}
                      </For>
                    </div>
                  </Show>
                  <Show when={peers().recentErrors.length > 0}>
                    <div class="mt-3 text-[11px] font-semibold text-text-secondary">Recent peer errors</div>
                    <div class="mt-1 flex flex-col gap-1 font-mono text-[11px] text-text-dim">
                      <For each={peers().recentErrors.slice(0, 4)}>
                        {(e) => <div class="truncate">{e.key} ×{e.failCount} — {e.error}</div>}
                      </For>
                    </div>
                  </Show>
                </div>
                <div class="flex flex-wrap gap-2">
                  <button onClick={() => void manager.openExternal(`${base()}/docs`)} disabled={!health()?.healthy} class={btnPrimary}>
                    Open MiniBF /docs
                  </button>
                  <button onClick={() => void manager.openExternal(`${base()}/stats`)} disabled={!health()?.healthy} class={btnSecondary}>
                    Open /stats
                  </button>
                  <button onClick={() => go("node")} class={btnSecondary}>Node controls</button>
                  <button onClick={() => go("mithril")} class={btnSecondary}>Mithril</button>
                </div>
              </div>
            </Show>

            <Show when={page() === "pools"}>
              <div class="space-y-4">
                <Show when={!sync()?.producer}>
                  <div class="glass-card p-5 space-y-2">
                    <h2 class="text-h2">Pools</h2>
                    <p class="text-[13px] text-text-secondary">This node is not running as a block producer. Pool operations — registering a pool, updating its parameters, KES rotation and retiring it — will live here.</p>
                  </div>
                </Show>
                <Show when={sync()?.producer}>
                  {(prod) => {
                    const p = () => prod();
                    const es = () => p().epochStats;
                    const nextIn = () => {
                      const next = p().nextLeaderSlot;
                      const tip = sync()?.networkTipSlot;
                      if (!next || !tip) return null;
                      const d = Number(next) - Number(tip);
                      if (d <= 0) return "now";
                      return d < 5400 ? `in ${Math.round(d / 60)} min` : `in ${(d / 3600).toFixed(1)} h`;
                    };
                    const when = (iso: string | null) => {
                      if (!iso) return "—";
                      const t = new Date(iso);
                      return Number.isNaN(t.getTime()) ? iso : t.toLocaleString(undefined, { hour12: false });
                    };
                    const outcomeColor = (o: string) =>
                      o === "adopted" || o === "confirmed" ? "text-green" : o === "upcoming" ? "text-accent" : o === "missed" || o === "invalid" ? "text-amber" : "text-red";
                    return (
                      <div class="glass-card-accent p-5 space-y-3" title="Block production, in gLiveView's terms: KES life, op-cert counters, missed slot leader checks, and this epoch's leader / ideal / luck, adopted, confirmed (10 blocks deep), invalid, missed, ghosted (rolled away), stolen (slot battle lost).">
                        <div class="flex items-center justify-between gap-3">
                          <h2 class="text-h2">Block production</h2>
                          <Badge variant={p().dryRun ? "muted" : "success"}>{p().dryRun ? "dry run" : "forging"}</Badge>
                        </div>
                        <div class="grid grid-cols-2 md:grid-cols-4 gap-4">
                          <Stat label="Pool" title="Pool id (cold key hash) this node forges for." value={p().poolId.slice(0, 12) + "…"} size="sm" />
                          <Stat label="KES current | remaining" title={`Current KES period, evolutions left of ${p().kes?.maxEvolutions ?? "?"}; the certificate expires ${when(p().kes?.expiresAt ?? null)}.`} value={p().kes ? `${p().kes!.period} | ${p().kes!.remaining}` : "—"} sub={p().kes ? `exp ${when(p().kes!.expiresAt)}` : undefined} size="sm" />
                          <Stat label="OP cert disk | chain" title="Operational certificate counter on disk and the last one the chain has seen for this pool." value={`${p().opcert.counter} | ${p().opcert.chainCounter ?? "none"}`} size="sm" />
                          <Stat label="Missed slot checks" title="Slots the wall-clock ticker never evaluated because the process stalled for more than a slot." value={p().missedLeaderChecks} accent glow glowColor={p().missedLeaderChecks > 0 ? "orange" : "green"} size="sm" />
                        </div>
                        <Show when={p().kes && p().kes!.health && p().kes!.health !== "ok"}>
                          <div class={`rounded-lg border px-4 py-3 text-sm ${p().kes!.health === "rotate-soon" ? "border-amber/40 text-amber" : "border-red/40 text-red"}`} title="KES certificate life: rotate before it expires or the pool stops producing blocks.">
                            {p().kes!.health === "rotate-soon" ? "KES: rotate soon" : p().kes!.health === "rotate-now" ? "KES: ROTATE NOW" : p().kes!.health === "expired" ? "KES certificate EXPIRED: no blocks can be forged" : "KES certificate not valid yet"}
                            {` — ${p().kes!.remaining} of ${p().kes!.maxEvolutions} periods left, expires ${when(p().kes!.expiresAt)}. Rotate where the cold key lives: bun scripts/pool-register.ts rotate-kes --dir <pool keys>, copy kes.skey, kes.vkey and node.cert to the producer, restart it.`}
                          </div>
                        </Show>
                        <Show when={p().kes?.counter === "ahead-of-chain" || p().kes?.counter === "behind-chain"}>
                          <div class="rounded-lg border border-red/40 px-4 py-3 text-sm text-red">
                            {`Operational certificate counter ${p().opcert.counter} does not follow the chain's ${p().opcert.chainCounter}: headers need the chain's counter or one above it. Blocks will be rejected.`}
                          </div>
                        </Show>
                        <Show when={es()}>
                          {(e) => (
                            <div class="grid grid-cols-3 md:grid-cols-6 gap-4">
                              <Stat label={`Epoch ${e().epoch} leader`} title="Leader slots scheduled for this pool in the epoch." value={e().leader} accent glow size="sm" />
                              <Stat label="Ideal | luck" title="Expected slots for our stake (σ · f · epoch length) and leader / ideal." value={`${e().ideal == null ? "—" : e().ideal!.toFixed(2)} | ${e().luck == null ? "—" : e().luck!.toFixed(0) + "%"}`} size="sm" />
                              <Stat label="Adopted | confirmed" title="Blocks forged and applied to our chain; confirmed once 10 blocks deep." value={`${e().adopted} | ${e().confirmed}`} glow glowColor="green" size="sm" />
                              <Stat label="Invalid | missed" title="Forged blocks our own rules rejected; leader slots that passed without a forge." value={`${e().invalid} | ${e().missed}`} glow glowColor="orange" size="sm" />
                              <Stat label="Ghosted | stolen" title="Adopted blocks that rolled away with nothing at the slot; slot battles lost to another pool." value={`${e().ghosted} | ${e().stolen}`} glow glowColor="red" size="sm" />
                              <Stat label="Next leader slot" title="Next slot this pool leads, with the countdown from the network clock." value={p().nextLeaderSlot ? Number(p().nextLeaderSlot).toLocaleString("en-US") : "none"} sub={nextIn() ?? undefined} accent size="sm" />
                            </div>
                          )}
                        </Show>
                        <Show when={p().leaderSlots.length > 0}>
                          <div class="space-y-1">
                            <For each={p().leaderSlots.slice(0, 12)}>
                              {(ls) => (
                                <div class="flex flex-wrap items-center gap-x-3 text-[12px] font-mono tabular-nums">
                                  <span class="text-text">{Number(ls.slot).toLocaleString("en-US")}</span>
                                  <span class="text-text-muted">{when(ls.time)}</span>
                                  <span class={outcomeColor(ls.outcome)}>{ls.outcome}</span>
                                  <Show when={ls.hash}><span class="text-text-dim">{ls.hash!.slice(0, 12)}…</span></Show>
                                  <Show when={ls.note && ls.outcome !== "upcoming"}><span class="text-text-dim">{ls.note}</span></Show>
                                </div>
                              )}
                            </For>
                          </div>
                        </Show>
                        <Show when={p().lastError}>
                          <p class="text-[12px] text-red">{p().lastError}</p>
                        </Show>
                      </div>
                    );
                  }}
                </Show>
              </div>
            </Show>

            <Show when={page() === "node"}>
              <div class="space-y-4">
                <div class="glass-card-accent p-5 space-y-3">
                  <div class="flex items-center justify-between gap-3">
                    <h2 class="text-h2">Config</h2>
                    <Badge variant={nodeRunning() ? "success" : "muted"}>{nodeRunning() ? `pid ${activeConfig()?.pid ?? "live"}` : "stopped"}</Badge>
                  </div>
                  <p class="text-[12px] text-text-dim">
                    <Show when={activeConfig()?.attached} fallback={<>Spawns <code class="text-text">bun src/index.ts start-gerolamo</code> with NETWORK / GEROLAMO_DB_PATH. Overlay at ~/.local/share/gerolamo.</>}>
                      Attached: this node runs under its own supervisor on port {activeConfig()?.port}; the app follows it and never starts, stops or wipes it.
                    </Show>
                  </p>
                  <div class="cfg-attach flex flex-wrap items-center gap-2" title="Follow a node this app did not start (a supervisor-run relay or block producer) by its HTTP port.">
                    <label class="text-[12px] text-text-dim" for="attachPort">Attach a running node · port</label>
                    <input
                      id="attachPort"
                      type="number"
                      class="w-24 rounded-[6px] border border-border bg-bg-sunken px-2 py-1 text-[12px] font-mono text-text"
                      value={attachPort()}
                      onInput={(e) => setAttachPort(Number(e.currentTarget.value) || 0)}
                    />
                    <button onClick={() => void handleAttach()} disabled={busy() || !attachPort()} class={btnSecondary}>
                      Attach
                    </button>
                  </div>
                  <div class="cfg-actions flex flex-wrap gap-2">
                    <span data-tooltip={blockedBecause("startNode") ?? "Spawn the node for this instance."}>
                      <button onClick={() => void handleStart()} disabled={busy() || !!blockedBecause("startNode")} class={btnPrimary}>
                        Start
                      </button>
                    </span>
                    <span data-tooltip={nodeRunning() ? "Stop the node cleanly (SIGTERM; SIGKILL only after 30 s)." : "The node is not running."}>
                      <button onClick={() => void handleStop()} disabled={busy() || !activeConfig()?.id || !nodeRunning()} class={btnDanger}>
                        Stop
                      </button>
                    </span>
                    <button
                      class={btnDanger}
                      disabled={busy() || !!blockedBecause("wipeDb")}
                      data-tooltip={blockedBecause("wipeDb") ?? "Delete the SQLite chain DB (+ WAL). Start fresh from genesis, tip or Mithril."}
                      onClick={() => setConfirm("db")}
                    >
                      Delete chain DB
                    </button>
                  </div>
                </div>
                <div class="glass-card p-5 space-y-3">
                  <div class="flex items-center justify-between">
                    <h3 class="text-[14px] font-semibold">config.json</h3>
                    <Badge variant={configWritten() ? "success" : "warning"}>{configWritten() ? "saved" : "not saved"}</Badge>
                  </div>
                  <NodeConfigForm
                    name={name()}
                    setName={setName}
                    network={network()}
                    setNetwork={(v) => void switchNetwork(v)}
                    port={port()}
                    setPort={setPort}
                    dbPath={dbPath()}
                    setDbPath={setDbPath}
                    snapshotDir={snapshotDir()}
                    setSnapshotDir={setSnapshotDir}
                    n2cSocket={n2cSocket()}
                    setN2cSocket={setN2cSocket}
                    skipApply={skipApply()}
                    setSkipApply={setSkipApply}
                    hostCores={detectInfo()?.hostCores ?? 0}
                    settings={settings()}
                    patchSettings={patchSettings}
                    onPickDb={() => void pick("db")}
                    onPickSnap={() => void pick("snap")}
                  />
                  <button
                    onClick={() => void handleWriteConfig()}
                    disabled={busy() || !hasRuntime()}
                    class={btnPrimary}
                    data-tooltip={"Writes ~/.local/share/gerolamo/<id>/config.json\nOverlay on src/config/{network}/config.json\nDoes not edit the repo file."}
                  >
                    Save config.json
                  </button>
                  <Show when={detectInfo()}>
                    <div class="text-[11px] font-mono text-text-dim space-y-1">
                      <div>bun: {detectInfo()!.bunPath || "missing"} · {detectInfo()!.bunVersion || "?"}</div>
                      <div>repo: {detectInfo()!.repoPath || "missing"}</div>
                      <Show when={detectInfo()!.error}>
                        <div class="text-accent">{detectInfo()!.error}</div>
                      </Show>
                      <button onClick={() => void refetchDetect()} disabled={busy()} class={btnSecondary}>
                        Re-detect runtime
                      </button>
                    </div>
                  </Show>
                </div>
              </div>
            </Show>

            <Show when={page() === "mithril"}>
              <div class="space-y-4">
                <div class="glass-card-accent p-5 space-y-3">
                  <div class="flex items-center justify-between gap-3">
                    <h2 class="text-h2">Mithril bootstrap</h2>
                    <Badge variant={bootstrapReady() ? "success" : boot()?.stage === "failed" ? "danger" : "warning"}>
                      {boot()?.stage === "ready" ? "ready" : bootstrapReady() ? "skipped" : boot()?.stage || "idle"}
                    </Badge>
                  </div>
                  <p class="text-[12px] text-text-dim">
                    <code class="text-text">mithril-bootstrap --engine ts</code> · no fake percent · one writer on the DB. Preprod first. Skip if you already have a dense SQLite file.
                  </p>
                  <Show when={boot()}>
                    <div class="grid grid-cols-2 md:grid-cols-4 gap-2 text-[11px]">
                      <div class="rounded-md border border-border px-2 py-1 bg-bg-sunken/50">
                        Snapshot
                        <div class="font-mono text-text">{boot()!.snapshotHuman ?? "—"}</div>
                      </div>
                      <div class="rounded-md border border-border px-2 py-1 bg-bg-sunken/50">
                        Data
                        <div class="font-mono text-text">{boot()!.dataHuman ?? "—"}</div>
                      </div>
                      <div class="rounded-md border border-border px-2 py-1 bg-bg-sunken/50">
                        Immutable
                        <div class="font-mono text-text">{boot()!.immutableCount ?? "—"}</div>
                      </div>
                      <div class="rounded-md border border-border px-2 py-1 bg-bg-sunken/50">
                        Process
                        <div class="font-mono text-text">{boot()!.processAlive ? "alive" : "stopped"}</div>
                      </div>
                    </div>
                  </Show>
                  <div class="action-grid flex flex-wrap gap-2">
                    <span data-tooltip={blockedBecause("bootstrap") ?? "Download the latest Mithril snapshot, verify its certificate chain (pure TS) and import it into the chain DB."}>
                      <button onClick={() => void handleBootstrap()} disabled={busy() || !!blockedBecause("bootstrap")} class={btnPrimary}>
                        Start bootstrap
                      </button>
                    </span>
                    <span data-tooltip={blockedBecause("skip") ?? "Mark bootstrap as done and keep whatever the chain DB already holds."}>
                      <button onClick={() => void handleSkipBootstrap()} disabled={busy() || !!blockedBecause("skip")} class={btnSecondary}>
                        Skip (use existing DB)
                      </button>
                    </span>
                    <span data-tooltip={blockedBecause("stopBootstrap") ?? "Stop the running bootstrap process."}>
                      <button onClick={() => void manager.bootstrapStop()} disabled={busy() || !!blockedBecause("stopBootstrap")} class={btnDanger}>
                        Stop bootstrap
                      </button>
                    </span>
                    <span data-tooltip={blockedBecause("wipeSnap") ?? "Delete files in the Mithril snapshot dir. Keeps the empty folder."}>
                      <button
                        class={btnDanger}
                        disabled={busy() || !!blockedBecause("wipeSnap")}
                        onClick={() => setConfirm("snap")}
                      >
                        Delete Mithril snapshots
                      </button>
                    </span>
                    <button onClick={() => setBootLogOpen(!bootLogOpen())} class={btnSecondary}>
                      {bootLogOpen() ? "Hide log" : "Show log"}
                    </button>
                  </div>
                  <Show when={nodeRunning()}>
                    <p class="text-[11px] text-amber">
                      Node is running and owns the chain DB, so bootstrap is unavailable. Stop the node (Node page) to bootstrap from Mithril.
                    </p>
                  </Show>
                  <Show when={bootLogOpen()}>
                    <LogFollowPre lines={bootLogLines()} empty="No bootstrap.log yet." />
                  </Show>
                </div>
              </div>
            </Show>

            <Show when={page() === "logs"}>
              <div class="glass-card-accent p-5 space-y-3">
                <div class="flex items-center justify-between">
                  <h2 class="text-h2">daemon.log</h2>
                  <span class="text-[11px] text-text-dim">Follows newest line</span>
                </div>
                <LogFollowPre lines={logLines()} empty="No daemon.log yet. Start the node from Node." />
              </div>
            </Show>

            <Show when={page() === "transactions"}>
              <div class="flex flex-col gap-4">
                <div class="glass-card p-5">
                  <div class="tx-head mb-2 flex items-center justify-between">
                    <div class="text-[13px] font-semibold text-text">Submit a transaction</div>
                    <span class="text-[11px] text-text-dim">signed tx CBOR (hex) → POST /api/v0/tx/submit → local mempool → hot peers pull it</span>
                  </div>
                  <textarea
                    class="w-full h-[140px] rounded-[6px] border border-border bg-bg-input px-3 py-2 font-mono text-[11px] text-text outline-none focus:border-accent/30"
                    placeholder="Paste the hex-encoded signed transaction (starts with 84…)"
                    value={txHex()}
                    onInput={(e) => setTxHex(e.currentTarget.value)}
                    disabled={!nodeRunning()}
                  />
                  <div class="mt-3 flex flex-wrap items-center gap-3">
                    <button class={btnPrimary} disabled={!nodeRunning() || txBusy() || !txHex().trim()} onClick={() => void submitTx()}>
                      {txBusy() ? "Submitting…" : "Submit"}
                    </button>
                    <button class={btnSecondary} disabled={!txHex()} onClick={() => { setTxHex(""); setTxResult(null); }}>Clear</button>
                    <Show when={txResult()}>
                      <span class={cn("font-mono text-[11px] break-all", txResult()!.ok ? "text-green" : "text-red")}>{txResult()!.text}</span>
                    </Show>
                    <Show when={!nodeRunning()}>
                      <span class="text-[11px] text-text-muted">Start the node to submit.</span>
                    </Show>
                  </div>
                </div>
                <div class="glass-card p-5">
                  <div class="tx-head mb-2 flex items-center justify-between">
                    <div class="text-[13px] font-semibold text-text">Local mempool</div>
                    <span class="font-mono text-[11px] text-text-dim">{mempoolSnap()?.ok ? `${mempoolSnap()!.count} tx` : mempoolSnap()?.error ?? (nodeRunning() ? "…" : "node stopped")}</span>
                  </div>
                  <Show when={mempoolSnap()?.ok && mempoolSnap()!.txs.length > 0} fallback={<div class="text-[11px] text-text-muted">Nothing queued. Submitted transactions appear here until a hot peer pulls them.</div>}>
                    <div class="flex flex-col gap-1 font-mono text-[11px]">
                      <For each={mempoolSnap()!.txs}>
                        {(t) => (
                          <div class="flex items-center justify-between gap-3">
                            <span class="truncate text-text">{t.tx_hash}</span>
                            <span class="text-text-dim">{t.size} B</span>
                          </div>
                        )}
                      </For>
                    </div>
                  </Show>
                </div>
              </div>
            </Show>
            <Show when={page() === "docs"}>
              <div class="kb-prose glass-card p-5" innerHTML={docsHtml() || "<p>Loading…</p>"} />
            </Show>
          </div>
        </main>
      </div>

      <Show when={nodesLoaded() && !hasInstances() && !wizardDismissed()}>
        <FirstRunWizard
          busy={busy()}
          error={errorMsg()}
          onStart={(net) => void handleFirstRun(net)}
          onAdvanced={() => {
            setWizardDismissed(true);
            go("node");
          }}
        />
      </Show>

      <Show when={confirm() === "db"}>
        <ConfirmDialog
          title="Delete chain DB?"
          body={`This removes the SQLite file (and WAL/SHM):\n${activeConfig()?.dbPath || ""}\n\nStop the node first. You can then sync from tip or re-run Mithril.`}
          confirmLabel="Delete DB"
          onCancel={() => setConfirm(null)}
          onConfirm={() => void handleWipe("db")}
        />
      </Show>
      <Show when={confirm() === "snap"}>
        <ConfirmDialog
          title="Delete Mithril snapshots?"
          body={`This deletes files inside:\n${activeConfig()?.snapshotDir || ""}\n\nThe folder stays. Stop bootstrap first. Re-download if you need density again.`}
          confirmLabel="Delete snapshots"
          onCancel={() => setConfirm(null)}
          onConfirm={() => void handleWipe("snap")}
        />
      </Show>
    </div>
  );
};

export default ControlCenter;
