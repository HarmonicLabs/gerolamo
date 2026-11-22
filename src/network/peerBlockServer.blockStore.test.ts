import { afterAll, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { toHex } from "@harmoniclabs/uint8array-utils";
import { BlockStore } from "../storage/blockStore";
import { setSelectedTipHash } from "../storage/blockReads";
import { blockRowForId } from "./peerBlockServer";

const dir = await mkdtemp(join(tmpdir(), "blkfallback-"));
afterAll(async () => { setSelectedTipHash(null); await rm(dir, { recursive: true, force: true }); });

test("blockRowForId falls back to the chunk store when the sqlite row is absent", async () => {
    const hex = readFileSync(new URL("../consensus/__fixtures__/preview-block-98785139.hex", import.meta.url), "utf8").trim();
    const bytes = Uint8Array.from(Buffer.from(hex, "hex"));
    const store = await BlockStore.open(dir, { k: 432 });
    const rec = await store.put(bytes);
    setSelectedTipHash(rec.hash);

    const bySlot = await blockRowForId("98785139", store);
    expect(bySlot).not.toBeNull();
    expect(bySlot![6]).toEqual(bytes);

    const byHash = await blockRowForId(toHex(rec.hash), store);
    expect(byHash![6]).toEqual(bytes);

    expect(await blockRowForId("00ff".repeat(16), store)).toBeNull();
});
