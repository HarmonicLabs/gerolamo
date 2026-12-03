import { describe, expect, test } from "bun:test";
import { chunkPruneCutoff } from "./nodeBlockStore";

const PREPROD = "preprod" as const;
// preprod: Shelley starts at slot 86_400 / epoch 4, epoch = 432_000 slots.
const firstSlot = (epoch: number) => 86_400 + (epoch - 4) * 432_000;

describe("chunkPruneCutoff", () => {
    test("medium with the full chain keeps everything", () => {
        expect(chunkPruneCutoff({ profile: "medium", keepFullChain: true, pruneEpochs: 2, tipSlot: firstSlot(327), network: PREPROD })).toBeNull();
        expect(chunkPruneCutoff({ profile: "archive", keepFullChain: true, pruneEpochs: 2, tipSlot: firstSlot(327), network: PREPROD })).toBeNull();
    });

    test("tiny/Kupo mode forces a two-epoch window even when keepFullChain says true", () => {
        expect(chunkPruneCutoff({ profile: "tiny", keepFullChain: true, pruneEpochs: 2, tipSlot: firstSlot(327), network: PREPROD })).toBe(firstSlot(325));
    });

    test("keepFullChain=false prunes non-tiny profiles with the same window", () => {
        expect(chunkPruneCutoff({ profile: "light", keepFullChain: false, pruneEpochs: 2, tipSlot: firstSlot(327), network: PREPROD })).toBe(firstSlot(325));
    });

    test("clamps a zero/negative window to one epoch and refuses early chains", () => {
        expect(chunkPruneCutoff({ profile: "tiny", keepFullChain: true, pruneEpochs: 0, tipSlot: firstSlot(10), network: PREPROD })).toBe(firstSlot(9));
        expect(chunkPruneCutoff({ profile: "tiny", keepFullChain: true, pruneEpochs: 2, tipSlot: firstSlot(2), network: PREPROD })).toBeNull();
    });
});
