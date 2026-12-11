import { expect, test } from "bun:test";
import { blockStoreMirrorFailures, noteBlockStoreMirrorFailure } from "./nodeBlockStore";

test("block-store mirror failures count up and are readable", () => {
    const before = blockStoreMirrorFailures();
    expect(noteBlockStoreMirrorFailure()).toBe(before + 1);
    expect(noteBlockStoreMirrorFailure()).toBe(before + 2);
    expect(blockStoreMirrorFailures()).toBe(before + 2);
});
