import { describe, expect, test } from "bun:test";
import { resolveWsTopic, isWsTopic } from "./wsHub";

describe("blockfrost WS topic aliases", () => {
    test("native hub topics pass through", () => {
        for (const t of ["tip", "block", "mempool", "metrics", "peers", "governor"]) expect(resolveWsTopic(t)).toBe(t as any);
    });
    test("blockfrost-facing names map to the streams that make sense", () => {
        expect(resolveWsTopic("blocks")).toBe("block");
        expect(resolveWsTopic("confirmed_block")).toBe("block");
        expect(resolveWsTopic("mempool_txs")).toBe("mempool");
        expect(resolveWsTopic("tips")).toBe("tip");
        expect(resolveWsTopic("Blocks")).toBe("block");
    });
    test("unknown/no-json topics are refused", () => {
        for (const t of ["epochs", "", null, 42, {}]) expect(resolveWsTopic(t as any)).toBeNull();
        expect(isWsTopic("nope")).toBe(false);
    });
});
