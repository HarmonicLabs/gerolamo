import { describe, expect, test } from "bun:test";
import {
    DEFAULT_INDEX_PROFILE,
    INDEX_PROFILES,
    capabilityDocument,
    featuresFor,
    isIndexProfile,
    maskedReason,
} from "./profiles";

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
    });
});
