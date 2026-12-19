import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initSql } from "../sql";
import { backfillBlockHeights, ensureInitialized, getMaxBlockNo, getMaxSlot, insertBlockVolatile } from "../db";
import { evaluateChains, findIntersection } from "./chainSelection";

const dir = mkdtempSync(join(tmpdir(), "gerolamo-chainsel-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const payload = new Uint8Array([0x82, 1, 0xaa]);
const h = (i: number) => i.toString(16).padStart(64, "0");

describe("legacy chainSelection on real block-store heights", () => {
    beforeAll(async () => {
        initSql(join(dir, "chainsel.db"));
        await ensureInitialized();
        for (let i = 1; i <= 3; i++) {
            await insertBlockVolatile({ slot: BigInt(10 * i), blockHash: h(i), prevHash: h(i - 1), blockNo: null, headerData: new Uint8Array([1]), blockData: payload });
        }
        await backfillBlockHeights();
    });

    test("the legacy helper reads the real height and tip slot and rolls back on real block distance", async () => {
        // real chain: height 3, tip slot 30
        expect(await getMaxBlockNo()).toBe(3);
        expect(await getMaxSlot()).toBe(30n);

        // a candidate past the tip intersects at the tip (rollback 0), one before it at the previous slot (rollback 1)
        expect(await findIntersection({ blockCount: 4, blockNumber: 4, slotNumber: 40n })).toEqual({ intersectionBlock: 2, rollbackDistance: 0 });
        expect(await findIntersection({ blockCount: 4, blockNumber: 4, slotNumber: 25n })).toEqual({ intersectionBlock: 1, rollbackDistance: 1 });

        // legacy handleRollBack path: a longer candidate extending the real tip wins; a same-height candidate finds no candidate
        const best = await evaluateChains([{ blockCount: 4, blockNumber: 4, slotNumber: 40n }]);
        expect(best.comparison).toEqual({ preferred: "candidate", intersectionBlock: 2, rollbackDistance: 0 });
        await expect(evaluateChains([{ blockCount: 3, blockNumber: 3, slotNumber: 40n }])).rejects.toThrow("No suitable chain candidate found");
    });
});
