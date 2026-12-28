/** Repair the torn chunk-store tail: truncate chunk 9483 to the last valid block (204,837,696). */
import { ChunkStore } from "../src/storage/chunkStore";

const store = await ChunkStore.open("/home/debian/gerolamo/db/immutable", {
    chunkSlots: 21600,
    hashIndexPath: "/home/debian/gerolamo/db/gerolamo/hash-index.bin",
} as any);
const before = await store.tip();
console.log("tip before:", before ? `${before.slot} ${Buffer.from(before.hash).toString("hex").slice(0, 16)}` : "none");
const removed = await store.truncateAfter(204_837_696);
const after = await store.tip();
console.log("removed:", removed, "tip after:", after ? `${after.slot} ${Buffer.from(after.hash).toString("hex").slice(0, 16)}` : "none");
console.log("chunks:", store.chunks().length);
process.exit(0);
