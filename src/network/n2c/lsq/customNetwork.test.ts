import { afterAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { initSettings, settings } from "../../../config/settings";
import { loadConfig } from "../../index";
import { installHardForkHistory, setHardForkHistory } from "../../../consensus/hfc/hfcNode";
import { setExperimentalHardForks } from "../../../consensus/hfc/experimental";
import { setEpochNetwork } from "../../../utils/epochFromSlotCalculations";
import { interpreterFor, networkFromMagic } from "../eraHistory";
import { conwayStartEpoch, epochLength, epochOfSlot, epochStartSlot, genesis } from "./queries";

afterAll(() => {
    setHardForkHistory(null);
    setExperimentalHardForks(false);
    setEpochNetwork("preprod");
    initSettings({});
});

describe("custom/devnet LSQ genesis and geometry", () => {
    test("falls back to the devnet core config's genesis and hf eras, not preview", async () => {
        const config = await loadConfig({ network: "devnet", dbPath: ":memory:" });
        expect(networkFromMagic(config.networkMagic)).toBeNull(); // devnet magic 42 is not a public-network table entry
        const h = await installHardForkHistory({
            ...config,
            shelleyGenesisFile: "./src/config/devnet/shelley-genesis.json",
            byronGenesisFile: "./src/config/devnet/byron-genesis.json",
            cardanoNodeConfigFile: "./src/config/devnet/node-config.json",
        }, "devnet");
        expect(h).not.toBeNull();

        // devnet shelley-genesis: 20 000-slot epochs of 1 s, k = 100, f = 0.5; node-config forks all eras at epoch 0
        expect(epochOfSlot(null, 40_000)).toBe(2);
        expect(epochStartSlot(null, 2)).toBe(40_000);
        expect(epochLength(null)).toBe(20_000);
        expect(conwayStartEpoch(null)).toBe(0);

        const sh = genesis(null, "shelley");
        expect(sh.epochLength).toBe(20_000);
        expect(sh.securityParam).toBe(100);
        expect(sh.activeSlotsCoeff).toBe(0.5);
        expect(sh.systemStart).toBe("2026-11-16T16:02:02Z");
        expect(sh.networkMagic).toBe(42);
        expect(genesis(null, "conway")).toEqual(JSON.parse(readFileSync("./src/config/devnet/conway-genesis.json", "utf8")));

        // GetInterpreter gets the devnet history's eras (not null)
        expect(interpreterFor(null, 6, 40_000n)).not.toBeNull();
    });
});
