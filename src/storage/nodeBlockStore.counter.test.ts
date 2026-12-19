import { expect, test } from "bun:test";
import { blockStoreBroken, blockStoreMirrorFailures, markBlockStoreBroken, noteBlockStoreMirrorFailure } from "./nodeBlockStore";

test("block-store mirror failures count up and are readable", () => {
    const before = blockStoreMirrorFailures();
    expect(noteBlockStoreMirrorFailure()).toBe(before + 1);
    expect(noteBlockStoreMirrorFailure()).toBe(before + 2);
    expect(blockStoreMirrorFailures()).toBe(before + 2);
});

test("block-store broken flag latches once marked", () => {
    expect(blockStoreBroken()).toBe(false);
    markBlockStoreBroken();
    expect(blockStoreBroken()).toBe(true);
});
