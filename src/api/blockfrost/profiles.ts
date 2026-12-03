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

const PAGE_CSS = `
:root{--bg:#0b0f16;--panel:#121823;--panel2:#0e141d;--border:#243040;--text:#e6edf3;--muted:#8b98a8;--accent:#58a6ff;--green:#3fb950;--amber:#d29922;--red:#f85149}
*{box-sizing:border-box}body{margin:0;padding:28px 32px 40px;background:
radial-gradient(1200px 500px at 15% -10%, #16233a 0%, transparent 60%),
radial-gradient(900px 420px at 95% -20%, #10301f 0%, transparent 55%),var(--bg);
color:var(--text);font:14px/1.55 ui-sans-serif,system-ui,-apple-system,Segoe UI,Roboto,sans-serif;max-width:1080px}
a{color:var(--accent);text-decoration:none}a:hover{text-decoration:underline}
.top{display:flex;align-items:center;gap:12px;margin-bottom:22px;flex-wrap:wrap}
.mark{width:34px;height:34px;border-radius:9px;background:linear-gradient(135deg,#1f6feb,#3fb950);display:grid;place-items:center;font-weight:800;color:#fff}
.brand{font-weight:700;letter-spacing:.02em}.brand small{display:block;color:var(--muted);font-weight:500;font-size:11px;letter-spacing:.08em;text-transform:uppercase}
.badges{margin-left:auto;display:flex;gap:8px;flex-wrap:wrap}
.badge{border:1px solid var(--border);background:var(--panel);border-radius:999px;padding:4px 11px;font-size:12px;color:var(--muted)}
.badge b{color:var(--text)}.badge.net b{color:var(--amber)}.badge.prof b{color:var(--green)}
h1{font-size:26px;margin:0 0 4px;letter-spacing:-.02em}.sub{color:var(--muted);margin:0 0 20px}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:12px;margin:18px 0}
.card{background:var(--panel);border:1px solid var(--border);border-radius:12px;padding:14px 16px}
.k{color:var(--muted);font-size:11px;text-transform:uppercase;letter-spacing:.09em}.v{font-size:19px;font-weight:650;margin-top:3px}
.v small{font-size:12px;color:var(--muted);font-weight:400}
.pills{display:flex;gap:8px;flex-wrap:wrap;margin:6px 0 22px}
.pill{border:1px solid var(--border);border-radius:999px;padding:4px 10px;font-size:12px;color:var(--muted);background:var(--panel2)}
.pill.ok{border-color:#1d472e;color:var(--green)}.pill.no{color:var(--muted);text-decoration:line-through}
.actions{display:flex;gap:10px;flex-wrap:wrap;margin:0 0 8px}
.btn{border:1px solid var(--border);background:var(--panel);color:var(--text);border-radius:9px;padding:8px 13px;font-size:13px}
.btn:hover{border-color:var(--accent);text-decoration:none}
h2{font-size:13px;letter-spacing:.1em;text-transform:uppercase;color:var(--muted);margin:26px 0 8px}
ul.endpoints{columns:2;column-gap:34px;padding-left:18px;margin:0}
ul.endpoints li{break-inside:avoid;margin:2px 0}code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12.5px;color:#9cc7ff}
.masked code{color:var(--muted)}
footer{margin-top:28px;color:var(--muted);font-size:12px;border-top:1px solid var(--border);padding-top:14px}
.controls{display:flex;gap:10px;align-items:center;margin:14px 0 18px;flex-wrap:wrap}
input[type=search]{flex:1;min-width:220px;background:var(--panel2);border:1px solid var(--border);border-radius:9px;color:var(--text);padding:9px 12px;font-size:13px}
input[type=search]:focus{outline:none;border-color:var(--accent)}
section.group{margin:18px 0 6px}
section.group>h2{margin:0 0 8px}
details{background:var(--panel);border:1px solid var(--border);border-radius:10px;margin:7px 0;padding:0}
details[open]{border-color:#2f4056}
summary{cursor:pointer;padding:10px 14px;display:flex;gap:10px;align-items:baseline;flex-wrap:wrap}
summary::-webkit-details-marker{display:none}
.m{font-size:10.5px;font-weight:700;letter-spacing:.06em;padding:2px 7px;border-radius:6px;border:1px solid var(--border)}
.m.get{color:var(--green);border-color:#1d472e}.m.post{color:var(--amber);border-color:#4a3a12}
.params{color:var(--muted);font-size:12px;margin-left:auto}
.body{border-top:1px solid var(--border);padding:10px 14px 12px}
.keys{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:4px 16px;margin-top:6px}
.keys span{font-size:12px;color:var(--muted)}.keys b{color:var(--text);font-weight:550}
.note{color:var(--muted);font-size:12px}
`;

function methodBadge(m: string): string {
    const cls = m.toUpperCase() === "POST" ? "post" : "get";
    return `<span class="m ${cls}">${esc(m.toUpperCase())}</span>`;
}

function responseSummary(node: unknown): string {
    const n = node as { type?: string; keys?: Record<string, string>; items?: unknown };
    if (!n) return `<span class="note">unknown</span>`;
    if (n.type === "array") return `<span class="note">array of</span> ${responseSummary(n.items)}`;
    if (n.type === "object" && n.keys) {
        return `<div class="keys">${Object.entries(n.keys).map(([k, t]) => `<span><b>${esc(k)}</b> ${esc(String(t))}</span>`).join("")}</div>`;
    }
    return `<span class="note">${esc(String(n.type ?? "unknown"))}</span>`;
}

function featurePills(features: Record<string, unknown> | undefined): string {
    if (!features) return "";
    return Object.entries(features).map(([k, v]) => `<span class="pill ${v ? "ok" : "no"}">${v ? "✓" : "✕"} ${esc(k)}</span>`).join("");
}

/** Browser view of the compact schema: grouped, searchable, no dependency. */
export function schemaHtml(doc: Record<string, unknown>): string {
    const schemas = (doc.schemas ?? {}) as Record<string, { methods?: string[]; params?: string[]; response?: unknown }>;
    const paths = Object.keys(schemas).sort();
    const groups = new Map<string, string[]>();
    for (const path of paths) {
        const group = path === "/" ? "root" : path.split("/")[1] ?? "root";
        (groups.get(group) ?? groups.set(group, []).get(group)!).push(path);
    }
    const section = (name: string, list: string[]) => `<section class="group"><h2>${esc(name)} <span class="note">(${list.length})</span></h2>${list.map((path) => {
        const e = schemas[path]!;
        const params = e.params?.length ? `<span class="params">${e.params.map((p) => `{${esc(p)}}`).join(" ")}</span>` : "";
        return `<details><summary>${(e.methods ?? ["GET"]).map(methodBadge).join("")}<code>${esc(path)}</code>${params}</summary><div class="body"><div class="k">response</div>${responseSummary(e.response)}</div></details>`;
    }).join("")}</section>`;
    const body = [...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([g, list]) => section(g, list)).join("");
    return `<!doctype html><html><head><meta charset="utf-8"><title>Gerolamo API schema — ${esc(String(doc.network))} / ${esc(String(doc.profile))}</title>
<style>${PAGE_CSS}</style></head><body>
<div class="top"><div class="mark">G</div><div class="brand">Gerolamo<small>Blockfrost-compatible API</small></div>
<div class="badges"><span class="badge net">network <b>${esc(String(doc.network))}</b></span><span class="badge prof">profile <b>${esc(String(doc.profile))}</b></span><span class="badge"><b id="count">${paths.length}</b> endpoints</span></div></div>
<h1>API schema</h1><p class="sub">Compact response shapes derived from the Blockfrost schemas. Open an endpoint to see its path parameters and top-level response.</p>
<div class="controls"><input id="q" type="search" placeholder="Filter endpoints…"><button class="btn" id="openall">Expand all</button><button class="btn" id="closeall">Collapse all</button><a class="btn" href="${esc(String((doc.docs as { openapi?: string } | undefined)?.openapi ?? "#"))}">OpenAPI JSON</a><a class="btn" href="${esc(String(doc.url))}/">Root</a></div>
${body}
<footer>JSON contract: this page with <code>Accept: text/html</code>; agents get the same data as JSON at <code>${esc(String(doc.url))}/schema</code>. Profiles with a narrower index mask endpoints they do not serve.</footer>
<script>
const q=document.getElementById('q'),all=[...document.querySelectorAll('details')],c=document.getElementById('count');
const apply=()=>{const v=q.value.trim().toLowerCase();let n=0;for(const d of all){const hit=!v||d.textContent.toLowerCase().includes(v);d.style.display=hit?'':'none';d.closest('section').style.display=[...d.closest('section').querySelectorAll('details')].some(x=>x.style.display!=='none')?'':'none';if(hit)n++}c.textContent=n};
q.addEventListener('input',apply);document.getElementById('openall').onclick=()=>all.forEach(d=>d.open=true);document.getElementById('closeall').onclick=()=>all.forEach(d=>d.open=false);
</script></body></html>`;
}

/** Browser view of the capability document. */
export function capabilityHtml(doc: Record<string, unknown>): string {
    const endpoints = doc.endpoints as { served: number; masked: number; served_paths: string[]; masked_paths: string[] };
    const tip = doc.tip as { slot: number; height: number | null } | null;
    const docs = doc.docs as { schema?: string; openapi?: string } | undefined;
    const rows = (paths: string[], cls: string) => paths.map((path) => `<li class="${cls}"><code>${esc(path)}</code></li>`).join("");
    return `<!doctype html><html><head><meta charset="utf-8"><title>Gerolamo Blockfrost — ${esc(String(doc.network))} / ${esc(String(doc.profile))}</title>
<style>${PAGE_CSS}</style></head><body>
<div class="top"><div class="mark">G</div><div class="brand">Gerolamo<small>Blockfrost-compatible API</small></div>
<div class="badges"><span class="badge net">network <b>${esc(String(doc.network))}</b></span><span class="badge prof">profile <b>${esc(String(doc.profile))}</b></span><span class="badge">${esc(String(doc.version))}</span></div></div>
<h1>Blockfrost-compatible API</h1><p class="sub">One API surface; the index profile decides how much history this node keeps and serves.</p>
<div class="grid">
<div class="card"><div class="k">network</div><div class="v">${esc(String(doc.network))}</div></div>
<div class="card"><div class="k">index profile (synced depth)</div><div class="v">${esc(String(doc.profile))}</div></div>
<div class="card"><div class="k">chain tip</div><div class="v">${tip ? `${tip.slot}<small> slot${tip.height == null ? "" : ` · height ${tip.height}`}</small>` : "no tip yet"}</div></div>
<div class="card"><div class="k">epoch</div><div class="v">${doc.epoch == null ? "—" : String(doc.epoch)}</div></div>
<div class="card"><div class="k">endpoints</div><div class="v">${endpoints.served}<small> served${endpoints.masked ? ` · ${endpoints.masked} masked` : ""}</small></div></div>
</div>
<div class="pills">${featurePills(doc.features as Record<string, unknown> | undefined)}</div>
<div class="actions">${docs?.schema ? `<a class="btn" href="${esc(docs.schema)}">Endpoint schema</a>` : ""}${docs?.openapi ? `<a class="btn" href="${esc(docs.openapi)}">OpenAPI JSON</a>` : ""}</div>
<h2>Served endpoints (${endpoints.served})</h2><ul class="endpoints">${rows(endpoints.served_paths, "served")}</ul>
${endpoints.masked ? `<h2>Masked by this profile (${endpoints.masked})</h2><ul class="endpoints">${rows(endpoints.masked_paths, "masked")}</ul>` : ""}
<footer>API clients get this document as JSON at <code>${esc(String(doc.url))}</code> · <code>project_id</code> may be any non-empty value · rate limits apply per IP at the edge.</footer>
</body></html>`;
}
