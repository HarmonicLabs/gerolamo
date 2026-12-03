/**
 * Blockfrost index profiles. One API, four index depths:
 *   tiny    — Kupo mode: pruned chain window, UTxO/address only, no tx history
 *   light   — full chain, recent-window utilities, no reward history
 *   medium  — full chain + full tx/block history + reward history (default)
 *   archive — db-sync-class depth, no pruning
 *
 * Phase 1 gates a curated set of history-dependent paths and publishes the capability document.
 * Storage writers/retention are wired per profile in the following slices (docs/PLAN_BLOCKFROST_PROFILES.md).
 */
import vendored from "./blockfrost-openapi.responses.json";

export const INDEX_PROFILES = ["tiny", "light", "medium", "archive"] as const;
export type IndexProfile = (typeof INDEX_PROFILES)[number];
export const DEFAULT_INDEX_PROFILE: IndexProfile = "medium";

export interface ProfileFeatures {
    /** Full chain block store kept (false = tiny prunes to a window). */
    fullChain: boolean;
    /** tx-by-hash on demand from the block store (no extra index). */
    txByHash: boolean;
    /** indexed history: address transactions, asset history, metadata lookup. */
    indexedHistory: boolean;
    /** per-account reward history and reward-related aggregates. */
    rewardHistory: boolean;
    /** historical governance endpoints (current state is always served). */
    governanceHistory: boolean;
}

export function featuresFor(profile: IndexProfile): ProfileFeatures {
    switch (profile) {
        case "tiny":
            return { fullChain: false, txByHash: false, indexedHistory: false, rewardHistory: false, governanceHistory: false };
        case "light":
            return { fullChain: true, txByHash: true, indexedHistory: false, rewardHistory: false, governanceHistory: true };
        case "medium":
        case "archive":
            return { fullChain: true, txByHash: true, indexedHistory: true, rewardHistory: true, governanceHistory: true };
    }
}

const HISTORY_RULES: Array<{ re: RegExp; feature: Exclude<keyof ProfileFeatures, "fullChain"> }> = [
    { re: /^\/governance(\/|$)/, feature: "governanceHistory" },
    { re: /^\/txs(\/|$)/, feature: "txByHash" },
    { re: /^\/addresses\/[^/]+\/transactions(\/|$)/, feature: "indexedHistory" },
    { re: /^\/addresses\/credential\/[^/]+\/(utxos|transactions)(\/|$)/, feature: "indexedHistory" },
    { re: /^\/assets\/[^/]+\/(history|transactions)(\/|$)/, feature: "indexedHistory" },
    { re: /^\/accounts\/[^/]+\/(history|rewards)(\/|$)/, feature: "rewardHistory" },
    { re: /^\/metadata(\/|$)/, feature: "indexedHistory" },
];

/** Reason this path is not served by the profile, or null when it is served. */
export function maskedReason(path: string, profile: IndexProfile): string | null {
    const features = featuresFor(profile);
    for (const rule of HISTORY_RULES) {
        if (!rule.re.test(path)) continue;
        if (features[rule.feature]) continue;
        return `Endpoint requires ${rule.feature}, which indexProfile "${profile}" does not keep. ` +
            `Use indexProfile "medium" or "archive" for this endpoint.`;
    }
    return null;
}

export function isIndexProfile(value: unknown): value is IndexProfile {
    return typeof value === "string" && (INDEX_PROFILES as readonly string[]).includes(value);
}

export interface CompactSchema {
    type: string;
    keys?: Record<string, string>;
    items?: CompactSchema;
}

/** Top-level shape only (object keys → type, arrays → item shape): enough for an agent to call the endpoint. */
export function compactSchema(schema: unknown, depth = 0): CompactSchema {
    const s = (schema ?? {}) as { type?: string; properties?: Record<string, { type?: string }>; items?: unknown };
    if (depth > 3) return { type: "unknown" };
    if (s.type === "array") return { type: "array", items: compactSchema(s.items, depth + 1) };
    if (s.type === "object" && s.properties) {
        const keys: Record<string, string> = {};
        for (const [k, v] of Object.entries(s.properties)) keys[k] = String(v?.type ?? "unknown");
        return { type: "object", keys };
    }
    return { type: String(s.type ?? "unknown") };
}

/** Per-endpoint help for the endpoints this profile serves, from the vendored Blockfrost 200 schemas. */
export function endpointHelp(profile: IndexProfile, routes: ReadonlyArray<{ method: string; path: string }>): Record<string, unknown> {
    const schemas = (vendored as { paths: Record<string, unknown> }).paths;
    const out: Record<string, unknown> = {};
    for (const r of routes) {
        if (maskedReason(r.path, profile) !== null) continue;
        out[r.path] ??= {
            methods: [] as string[],
            params: [...r.path.matchAll(/\{([^}]+)\}/g)].map((m) => m[1]),
            response: compactSchema(schemas[r.path]),
        };
        ((out[r.path] as { methods: string[] }).methods).push(r.method);
    }
    return out;
}

export interface CapabilityExtra {
    network?: string;
    tip?: { slot: number; height: number | null };
    epoch?: number | null;
    /** Compact per-endpoint shapes, served at /schema. */
    schemas?: Record<string, unknown>;
    openapi?: string;
}

export function capabilityDocument(profile: IndexProfile, paths: string[], baseUrl: string, extra: CapabilityExtra = {}): Record<string, unknown> {
    const features = featuresFor(profile);
    const served = paths.filter((p) => maskedReason(p, profile) === null);
    const masked = paths.filter((p) => maskedReason(p, profile) !== null);
    return {
        url: baseUrl,
        version: "0.1.92",
        profile,
        profiles: INDEX_PROFILES,
        network: extra.network ?? null,
        tip: extra.tip ?? null,
        epoch: extra.epoch ?? null,
        features,
        docs: extra.openapi ? { openapi: extra.openapi, schema: `${baseUrl}/schema` } : undefined,
        schemas: extra.schemas,
        endpoints: { served: served.length, masked: masked.length, served_paths: served, masked_paths: masked },
    };
}

const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));

function responseSummary(node: unknown): string {
    const n = node as { type?: string; keys?: Record<string, string>; items?: unknown };
    if (!n) return "unknown";
    if (n.type === "array") return `array of ${responseSummary(n.items)}`;
    if (n.type === "object" && n.keys) {
        return Object.entries(n.keys).map(([k, t]) => `${esc(k)}: ${esc(String(t))}`).join(", ");
    }
    return esc(String(n.type ?? "unknown"));
}

/** Browser view of the compact schema: one collapsible block per endpoint, no JS required. */
export function schemaHtml(doc: Record<string, unknown>): string {
    const schemas = (doc.schemas ?? {}) as Record<string, { methods?: string[]; params?: string[]; response?: unknown }>;
    const paths = Object.keys(schemas).sort();
    const rows = paths.map((path) => {
        const e = schemas[path]!;
        const methods = (e.methods ?? ["GET"]).join(" / ");
        const params = e.params?.length ? ` · params: ${e.params.map((p) => `{${esc(p)}}`).join(", ")}` : "";
        return `<details><summary><b>${esc(methods)}</b> <code>${esc(path)}</code><span class="m">${params}</span></summary><div class="body"><div class="k">response</div><div>${responseSummary(e.response)}</div></div></details>`;
    }).join("");
    return `<!doctype html><html><head><meta charset="utf-8"><title>Gerolamo API schema — ${esc(String(doc.network))} / ${esc(String(doc.profile))}</title>
<style>body{margin:0;padding:32px;background:#0d1117;color:#e6edf3;font:14px/1.5 ui-sans-serif,system-ui,sans-serif;max-width:1000px}
h1{font-size:20px;margin:0 0 4px}.m{color:#8b949e;font-size:12px}.k{color:#8b949e;font-size:12px;text-transform:uppercase;letter-spacing:.06em}
details{background:#161b22;border:1px solid #30363d;border-radius:8px;padding:10px 14px;margin:8px 0}
summary{cursor:pointer}code{color:#79c0ff}.body{margin-top:8px;border-top:1px solid #30363d;padding-top:8px}
a{color:#58a6ff}p.note{color:#8b949e;font-size:12px}</style></head><body>
<h1>Gerolamo API schema</h1>
<p class="note">network <b>${esc(String(doc.network))}</b> · profile <b>${esc(String(doc.profile))}</b> · ${paths.length} endpoints · JSON: <a href="${esc(String(doc.url))}/schema">/schema</a> · full spec: <a href="${esc(String((doc.docs as any)?.openapi ?? ""))}">openapi.json</a></p>
${rows}
</body></html>`;
}

/** Human-readable capability page for a browser paste; the JSON document stays the machine contract. */
export function capabilityHtml(doc: Record<string, unknown>): string {
    const endpoints = doc.endpoints as { served: number; masked: number; served_paths: string[]; masked_paths: string[] };
    const profile = String(doc.profile);
    const network = doc.network == null ? "unknown" : String(doc.network);
    const tip = doc.tip as { slot: number; height: number | null } | null;
    const rows = (paths: string[], cls: string) =>
        paths.map((path) => `<li class="${cls}"><code>${esc(path)}</code></li>`).join("");
    return `<!doctype html><html><head><meta charset="utf-8"><title>Gerolamo Blockfrost — ${esc(network)} / ${esc(profile)}</title>
<style>body{margin:0;padding:32px;background:#0d1117;color:#e6edf3;font:14px/1.5 ui-sans-serif,system-ui,sans-serif}
h1{font-size:20px;margin:0 0 4px}h2{font-size:15px;margin:28px 0 8px;color:#8b949e;text-transform:uppercase;letter-spacing:.08em}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px;max-width:900px}
.card{background:#161b22;border:1px solid #30363d;border-radius:10px;padding:14px}
.k{color:#8b949e;font-size:12px}.v{font-size:18px;font-weight:600;margin-top:2px}
ul{columns:2;column-gap:32px;padding-left:18px;margin:0}li{break-inside:avoid;margin:2px 0}
code{color:#79c0ff;font-size:12px}.masked code{color:#8b949e}a{color:#58a6ff}
</style></head><body>
<h1>Gerolamo Blockfrost-compatible API</h1>
<div class="grid">
<div class="card"><div class="k">network</div><div class="v">${esc(network)}</div></div>
<div class="card"><div class="k">index profile (synced depth)</div><div class="v">${esc(profile)}</div></div>
<div class="card"><div class="k">chain tip</div><div class="v">${tip ? `slot ${tip.slot}${tip.height == null ? "" : ` · height ${tip.height}`}` : "no tip yet"}</div></div>
<div class="card"><div class="k">epoch</div><div class="v">${doc.epoch == null ? "—" : String(doc.epoch)}</div></div>
</div>
<h2>Served endpoints (${endpoints.served})</h2><ul>${rows(endpoints.served_paths, "served")}</ul>
${endpoints.masked ? `<h2>Masked by this profile (${endpoints.masked})</h2><ul>${rows(endpoints.masked_paths, "masked")}</ul>` : ""}
<p class="k">JSON contract: this page is served when <code>Accept: text/html</code>; API clients get the same document as JSON at <code>${esc(String(doc.url))}</code>.</p>
</body></html>`;
}
