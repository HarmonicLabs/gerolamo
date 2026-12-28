import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BlockProducer } from "./BlockProducer";
import { EPOCH, FIRST, fakeNode, keyFiles } from "./producerTestKit";
import { slotStartMs } from "./slotClock";

const KES = 129600n; // preview slotsPerKESPeriod

async function started(dir: string, clock: { now: number }, adopted: Uint8Array[], files = keyFiles(dir), node = fakeNode(clock, 300n, adopted)) {
    const producer = new BlockProducer(files, node);
    await producer.start(); await producer.ready; producer.stop();
    return { producer, node };
}

describe("C5 producer guards", () => {
    test("KES expired at a leader slot: the slot is skipped, nothing signed, no throw", async () => {
        const dir = mkdtempSync(join(tmpdir(), "gerolamo-kes-"));
        const clock = { now: slotStartMs(FIRST, "preview") + 100 };
        const adopted: Uint8Array[] = [];
        const { producer, node } = await started(dir, clock, adopted);
        // fixture opcert covers KES period 222; maxKESEvolutions is 62
        const expired = FIRST + KES * 62n + 5n;
        const notYet = FIRST - 5n; // still in KES period 221, before the certificate's 222
        const lead = (s: bigint) => (producer as any).leaderSlots.set(s.toString(), { slot: s, slotInEpoch: 0n, time: new Date(slotStartMs(s, "preview")).toISOString(), vrfOutputHex: "" });
        const tick = async (s: bigint) => {
            node.tipRef.slot = s - 1n;
            node.tipRef.blockNumber = 1_000_000n;
            await (producer as any).onSlot(s, slotStartMs(s, "preview") + 200);
        };
        const report = (s: bigint) => producer.stats().leaderSlots.find((r) => r.slot === s.toString());

        lead(expired);
        await tick(expired);
        expect(adopted).toHaveLength(0);
        expect(producer.stats().forged).toBe(0);
        expect((producer as any).signedSlot).toBeNull();
        expect(report(expired)?.outcome).toBe("missed");
        expect(report(expired)?.note).toContain("KES expired");

        lead(notYet);
        await tick(notYet);
        expect(adopted).toHaveLength(0);
        expect(report(notYet)?.outcome).toBe("missed");
        expect(report(notYet)?.note).toContain("not yet valid");
    }, 60_000);

    test("last KES evolution is forged, the next one is refused", async () => {
        const dir = mkdtempSync(join(tmpdir(), "gerolamo-kes-"));
        const clock = { now: slotStartMs(FIRST, "preview") + 100 };
        const adopted: Uint8Array[] = [];
        const { producer, node } = await started(dir, clock, adopted);
        const lastValid = FIRST + KES * 61n + 5n;
        const expired = lastValid + KES;
        const prevHash = Uint8Array.from(Buffer.from(node.tipRef.hashHex, "hex"));
        const report = (s: bigint) => producer.stats().leaderSlots.find((r) => r.slot === s.toString());

        await (producer as any).forgeAndAdopt(lastValid, node.tipRef.blockNumber + 1n, prevHash, EPOCH);
        expect(adopted).toHaveLength(1);
        expect(producer.stats().forged).toBe(1);
        expect(report(lastValid)?.outcome).toBe("adopted");

        await (producer as any).forgeAndAdopt(expired, node.tipRef.blockNumber + 1n, prevHash, EPOCH);
        expect(adopted).toHaveLength(1);
        expect(report(expired)?.outcome).toBe("missed");
        expect(report(expired)?.note).toContain("KES expired");
    }, 60_000);

    test("forging (dryRun false) without a stateFile is rejected at start; dryRun may omit it", async () => {
        const dir = mkdtempSync(join(tmpdir(), "gerolamo-state-"));
        const files = keyFiles(dir);
        const { stateFile: _state, ...noState } = files;
        const clock = { now: slotStartMs(FIRST, "preview") + 100 };

        const producer = new BlockProducer(noState, fakeNode(clock, 300n, []));
        await expect(producer.start()).rejects.toThrow(/stateFile/);
        expect(producer.stats().signedSlot).toBeNull();

        const dry = new BlockProducer({ ...noState, dryRun: true }, fakeNode(clock, 300n, []));
        await dry.start(); await dry.ready; dry.stop();
        expect(dry.stats().credentials.installed).toBe(true);
    }, 60_000);
});
