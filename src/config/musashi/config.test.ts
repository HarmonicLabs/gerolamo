import { afterAll, describe, expect, test } from "bun:test";
import { initSettings, settings } from "../settings";
import { loadConfig } from "../../network/index";
import { normalizeTopology } from "../../network/topology";
import { epochGeometryOf, getHardForkHistory, installHardForkHistory, setHardForkHistory } from "../../consensus/hfc/hfcNode";
import { HFC_ERAS } from "../../consensus/hfc/hfc";
import { setExperimentalHardForks } from "../../consensus/hfc/experimental";
import { getEpochNetwork, setEpochNetwork } from "../../utils/epochFromSlotCalculations";

afterAll(() => {
    setHardForkHistory(null);
    setExperimentalHardForks(false);
    setEpochNetwork("preprod");
    initSettings({});
});

describe("musashi (Dijkstra testnet) config", () => {
    test("loads: magic 164, genesis paths and era triggers from the Dingo musashi config", async () => {
        const config = await loadConfig({ network: "musashi", dbPath: ":memory:" });
        expect(settings().network).toBe("musashi");
        expect(config.networkMagic).toBe(164);
        expect(String(config.network)).toBe("musashi");
        expect(config.shelleyGenesisFile).toBe("./src/config/musashi/shelley-genesis.json");
        expect((config as unknown as { dijkstraGenesisFile?: string }).dijkstraGenesisFile).toBe("./src/config/musashi/dijkstra-genesis.json");
        expect(config.topologyFile).toBe("./src/config/musashi/topology.json");

        const topology = normalizeTopology(await Bun.file(config.topologyFile).json(), config.topologyFile);
        expect(topology.warnings).toEqual([]);
        expect(topology.topology.bootstrapPeers).toEqual([{ kind: "domain", host: "leios-node.play.dev.cardano.org", port: 3001 }]);
        expect(topology.topology.useLedgerAfterSlot).toBe(151200);
    });

    test("hard-fork history + epoch geometry from the musashi genesis files", async () => {
        const config = await loadConfig({ network: "musashi", dbPath: ":memory:" });
        const h = await installHardForkHistory(config as unknown as Parameters<typeof installHardForkHistory>[0], "musashi");
        expect(h).not.toBeNull();
        expect(getHardForkHistory()).toBe(h);
        expect(getEpochNetwork()).toBe("custom");

        // Dingo musashi config: TestShelley..TestConway at epoch 0; Dijkstra via protocol 12
        expect(h!.triggers.slice(1)).toEqual([
            { kind: "epoch", epoch: 0n }, { kind: "epoch", epoch: 0n }, { kind: "epoch", epoch: 0n },
            { kind: "epoch", epoch: 0n }, { kind: "epoch", epoch: 0n }, { kind: "epoch", epoch: 0n },
            { kind: "version", major: 12 },
        ]);
        expect(h!.startEpochs()).toEqual([0n, 0n, 0n, 0n, 0n, 0n, 0n]);
        expect(h!.currentEra()).toBe(HFC_ERAS.indexOf("Conway"));

        const g = epochGeometryOf(h!);
        expect(g).toEqual({
            systemStartUnix: 1788739200n, // 2026-09-07T00:00:00Z
            byronSlotsPerEpoch: 1080n, // 10 * k (k = 108), 20 s slots
            shelleyStartEpoch: 0n,
            shelleyStartSlot: 0n,
            shelleySlotsPerEpoch: 21600n,
            byronSlotMs: 20000n,
            shelleySlotMs: 1000n,
            stabilityWindow: 6480n, // ceil(3 * 108 / 0.05)
        });
        expect(h!.shape[0]).toEqual({ epochSize: 1080n, slotLengthMs: 20000n, safeZone: 216n, genesisWindow: 216n });
        expect(h!.shape[1]).toEqual({ epochSize: 21600n, slotLengthMs: 1000n, safeZone: 6480n, genesisWindow: 6480n });
    });
});
