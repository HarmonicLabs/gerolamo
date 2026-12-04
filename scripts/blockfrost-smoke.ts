#!/usr/bin/env bun
/**
 * Smoke test for a public Blockfrost-compatible Gerolamo endpoint.
 *
 *   bun scripts/blockfrost-smoke.ts [baseUrl] [--ws-event]
 *
 * baseUrl defaults to $BLOCKFROST_URL or the preprod public endpoint. Exits 1 when a
 * required check fails; prints one line per check plus a JSON summary.
 */
const base = (process.argv[2] ?? process.env.BLOCKFROST_URL ?? "https://n2n.onchainapps.io/preprod/api/v0").replace(/\/+$/, "");
const wantWsEvent = process.argv.includes("--ws-event");
const HEADERS = { project_id: "smoke" };

type Result = { name: string; ok: boolean; detail?: string; error?: string };
const results: Result[] = [];

async function check(name: string, fn: () => Promise<string>): Promise<void> {
    try {
        results.push({ name, ok: true, detail: await fn() });
    } catch (e) {
        results.push({ name, ok: false, error: e instanceof Error ? e.message : String(e) });
    }
}

async function getJson(path: string): Promise<any> {
    const r = await fetch(base + path, { headers: HEADERS });
    if (!r.ok) throw new Error(`${r.status} ${(await r.text()).slice(0, 120)}`);
    return r.json();
}

await check("health", async () => {
    const d = await getJson("/health");
    if (d?.is_healthy !== true) throw new Error("not healthy");
    return "healthy";
});

await check("capability", async () => {
    const d = await getJson("/");
    if (!d?.profile || !d?.endpoints?.served) throw new Error("no profile/endpoints");
    return `${d.network}/${d.profile} · ${d.endpoints.served} served`;
});

await check("schema", async () => {
    const d = await getJson("/schema");
    const n = Object.keys(d?.schemas ?? {}).length;
    if (!n) throw new Error("no schemas");
    return `${n} endpoints`;
});

await check("blocks/latest", async () => {
    const d = await getJson("/blocks/latest");
    if (typeof d?.height !== "number" || typeof d?.slot !== "number") throw new Error("no height/slot");
    return `height ${d.height} · slot ${d.slot}`;
});

await check("credential utxos", async () => {
    const r = await fetch(`${base}/addresses/credential/${"0".repeat(56)}/utxos?count=1`, { headers: HEADERS });
    if (r.status === 404) return "404 (no matches)";
    if (!r.ok) throw new Error(`${r.status} ${(await r.text()).slice(0, 120)}`);
    const list = await r.json();
    if (!Array.isArray(list)) throw new Error("not an array");
    return `${list.length} utxo(s)`;
});

await check("submit rejects malformed", async () => {
    const r = await fetch(`${base}/tx/submit`, {
        method: "POST",
        headers: { ...HEADERS, "content-type": "application/cbor" },
        body: "00",
    });
    const d = await r.json().catch(() => null);
    if (r.status !== 400 || !d?.status_code) throw new Error(`expected 400 shape, got ${r.status}`);
    return "400 shape";
});

await check("cors preflight", async () => {
    const r = await fetch(`${base}/blocks/latest`, {
        method: "OPTIONS",
        headers: { Origin: "https://smoke.test", "Access-Control-Request-Method": "GET" },
    });
    const acao = r.headers.get("access-control-allow-origin");
    if (r.status !== 204 || !acao) throw new Error(`status ${r.status} acao ${acao}`);
    return "204 *";
});

if (wantWsEvent) {
    await check("ws block event", async () => {
        const url = base.replace(/^http/, "ws").replace(/\/api\/v0$/, "/ws");
        return await new Promise<string>((resolve, reject) => {
            const ws = new WebSocket(url);
            const timer = setTimeout(() => { try { ws.close(); } catch {} reject(new Error("no block event in 90 s")); }, 90_000);
            ws.onerror = () => { clearTimeout(timer); reject(new Error(`ws error ${url}`)); };
            ws.onmessage = (e) => {
                const m = JSON.parse(String(e.data));
                if (m.type === "hello") {
                    if (!Array.isArray(m.topics) || !m.topics.includes("block")) { clearTimeout(timer); reject(new Error("hello has no block topic")); return; }
                    ws.send(JSON.stringify({ op: "subscribe", topics: ["blocks"] }));
                } else if (m.type === "block") {
                    clearTimeout(timer);
                    try { ws.close(); } catch {}
                    resolve(`slot ${m.data?.slot} · height ${m.data?.height}`);
                }
            };
        });
    });
}

for (const r of results) {
    console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name}${r.ok ? ` — ${r.detail}` : ` — ${r.error}`}`);
}
const failed = results.filter((r) => !r.ok).length;
console.log(JSON.stringify({ base, checks: results.length, failed }));
process.exit(failed ? 1 : 0);
