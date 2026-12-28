import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { blake2b_256 } from "@harmoniclabs/crypto";
import { toHex } from "@harmoniclabs/uint8array-utils";
import { experimentalHardForksEnabled, lastReachableEra } from "./experimental";
import { triggersFrom } from "./HardForkHistory";

// issue 36: preview hard-forked to Dijkstra (protocol 12, epoch 1525, 2026-12-28 00:00 UTC) and
// every rollForward batch failed with "Header parse failed" because Dijkstra was gated behind
// ExperimentalHardForksEnabled, which the preview configuration never set.
describe("ExperimentalHardForksEnabled default (issue 36)", () => {
    test("cardano-node 12: unset means Dijkstra is reachable on every network", () => {
        expect(experimentalHardForksEnabled()).toBe(true);
        expect(lastReachableEra()).toBe(7);
        for (const net of [undefined, "preview", "preprod", "mainnet"]) {
            expect(triggersFrom({}, net)[7]).toEqual({ kind: "version", major: 12 });
        }
    });
    test("bundled preview config: official dijkstra genesis, node-12 default trigger", () => {
        const cfg = JSON.parse(readFileSync("src/config/preview/config.json", "utf8"));
        expect(cfg.dijkstraGenesisFile).toBe("./src/config/preview/dijkstra-genesis.json");
        const bytes = new Uint8Array(readFileSync("src/config/preview/dijkstra-genesis.json"));
        expect(toHex(blake2b_256(bytes))).toBe(cfg.dijkstraGenesisHash);
        expect(cfg.dijkstraGenesisHash).toBe("f1d98b8cc0e1f7bbd628c5cb5f7accf8f3c6496027d4d71e5d85374cbdd15ee3");
        // no ExperimentalHardForksEnabled key: the cardano-node 12 default keeps Dijkstra reachable
        expect(cfg.ExperimentalHardForksEnabled).toBeUndefined();
        expect(cfg.experimentalHardForksEnabled).toBeUndefined();
        expect(triggersFrom(cfg, "preview")[7]).toEqual({ kind: "version", major: 12 });
    });
});
