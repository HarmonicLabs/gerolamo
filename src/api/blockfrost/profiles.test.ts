import { describe, expect, test } from "bun:test";
import {
    DEFAULT_INDEX_PROFILE,
    INDEX_PROFILES,
    capabilityDocument,
    featuresFor,
    isIndexProfile,
    maskedReason,
    capabilityHtml,
    compactSchema,
    schemaHtml,
    endpointHelp } from "./profiles";

describe("blockfrost index profiles", () => {
    test("four profiles, medium is the default", () => {
        expect(INDEX_PROFILES).toEqual(["tiny", "light", "medium", "archive"]);
        expect(DEFAULT_INDEX_PROFILE).toBe("medium");
        expect(isIndexProfile("tiny")).toBe(true);
        expect(isIndexProfile("nope")).toBe(false);
    });

    test("features follow the plan decisions", () => {
        expect(featuresFor("tiny")).toEqual({ fullChain: false, txByHash: false, indexedHistory: false, rewardHistory: false, governanceHistory: false });
        expect(featuresFor("light")).toEqual({ fullChain: true, txByHash: true, indexedHistory: false, rewardHistory: false, governanceHistory: true });
        expect(featuresFor("medium").rewardHistory).toBe(true);
        expect(featuresFor("archive")).toEqual(featuresFor("medium"));
    });

    test("tiny masks governance and tx history, keeps UTxO/address/submit", () => {
        expect(maskedReason("/governance/proposals", "tiny")).toContain("governanceHistory");
        expect(maskedReason("/txs/abc", "tiny")).toContain("txByHash");
        expect(maskedReason("/addresses/addr1/transactions", "tiny")).toContain("indexedHistory");
        expect(maskedReason("/addresses/addr1/utxos", "tiny")).toBeNull();
        expect(maskedReason("/tx/submit", "tiny")).toBeNull();
        expect(maskedReason("/blocks/latest", "tiny")).toBeNull();
    });

    test("light keeps tx-by-hash but masks indexed history and rewards", () => {
        expect(maskedReason("/txs/abc", "light")).toBeNull();
        expect(maskedReason("/governance/dreps", "light")).toBeNull();
        expect(maskedReason("/addresses/addr1/transactions", "light")).toContain("indexedHistory");
        expect(maskedReason("/assets/policy.asset/history", "light")).toContain("indexedHistory");
        expect(maskedReason("/accounts/stake1/rewards", "light")).toContain("rewardHistory");
        expect(maskedReason("/accounts/stake1/history", "light")).toContain("rewardHistory");
    });

    test("medium and archive mask nothing in the curated set", () => {
        for (const p of ["/txs/abc", "/governance/proposals", "/accounts/stake1/rewards", "/addresses/a/transactions"]) {
            expect(maskedReason(p, "medium")).toBeNull();
            expect(maskedReason(p, "archive")).toBeNull();
        }
    });

    test("capability document reports served vs masked", () => {
        const paths = ["/health", "/txs/{hash}", "/governance/proposals", "/addresses/{address}/utxos"];
        const tiny = capabilityDocument("tiny", paths, "http://127.0.0.1:3030/api/v0");
        expect(tiny.profile).toBe("tiny");
        expect((tiny.endpoints as any).served).toBe(2);
        expect((tiny.endpoints as any).masked).toBe(2);
        expect((tiny.endpoints as any).masked_paths).toContain("/txs/{hash}");
        const medium = capabilityDocument("medium", paths, "http://127.0.0.1:3030/api/v0");
        expect((medium.endpoints as any).masked).toBe(0);
        expect((medium.endpoints as any).served_paths).toEqual(paths);
    });

    test("compact endpoint help: top-level shapes and profile masking", () => {
        expect(compactSchema({ type: "object", properties: { a: { type: "integer" }, b: { type: "object" } } }))
            .toEqual({ type: "object", keys: { a: "integer", b: "object" } });
        expect(compactSchema({ type: "array", items: { type: "object", properties: { x: { type: "string" } } } }))
            .toEqual({ type: "array", items: { type: "object", keys: { x: "string" } } });
        const routes = [
            { method: "GET", path: "/health" },
            { method: "GET", path: "/txs/{hash}" },
            { method: "GET", path: "/governance/proposals" },
        ];
        const medium = endpointHelp("medium", routes);
        expect(Object.keys(medium)).toContain("/txs/{hash}");
        expect((medium["/txs/{hash}"] as any).params).toEqual(["hash"]);
        expect((medium["/txs/{hash}"] as any).response.type).not.toBe("unknown");
        const tiny = endpointHelp("tiny", routes);
        expect(Object.keys(tiny)).not.toContain("/txs/{hash}");
        expect(Object.keys(tiny)).toContain("/health");
    });
    test("schema HTML renders endpoints with methods, params and response shape", () => {
        const doc = capabilityDocument("medium", ["/txs/{hash}"], "https://x/preprod/api/v0", {
            network: "preprod",
            schemas: endpointHelp("medium", [{ method: "GET", path: "/txs/{hash}" }]),
        });
        const html = schemaHtml(doc);
        expect(html).toContain("Gerolamo API schema");
        expect(html).toContain("/txs/{hash}");
        expect(html).toContain("<b>GET</b>");
        expect(html).toContain("hash");
    });
    test("capability extras: network, tip and a browser page", () => {
        const doc = capabilityDocument("medium", ["/health", "/txs/{hash}"], "https://n2n.onchainapps.io/preprod/api/v0", {
            network: "preprod",
            tip: { slot: 140639685, height: 5486271 },
            epoch: 329,
        });
        expect(doc.network).toBe("preprod");
        expect(doc.epoch).toBe(329);
        const html = capabilityHtml(doc);
        expect(html).toContain("preprod");
        expect(html).toContain("medium");
        expect(html).toContain("140639685");
        expect(html).toContain("/txs/{hash}");
    });
});
