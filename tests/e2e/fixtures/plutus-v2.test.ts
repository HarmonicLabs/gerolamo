import { describe, expect, test } from "bun:test";
import { blake2b_224 } from "@harmoniclabs/crypto";
import { PLUTUS_V2_ALWAYS_FAILS, PLUTUS_V2_ALWAYS_SUCCEEDS } from "./plutus-v2";
const hashOf = (hex: string) => {
    const b = Uint8Array.from(Buffer.from(hex, "hex"));
    return Buffer.from(blake2b_224(Uint8Array.from([2, ...b]))).toString("hex");
};
describe("plutus v2 fixtures", () => {
    test("the stored hashes are blake2b_224(0x02 || flat bytes)", () => {
        expect(hashOf(PLUTUS_V2_ALWAYS_SUCCEEDS.scriptHex)).toBe(PLUTUS_V2_ALWAYS_SUCCEEDS.hash);
        expect(hashOf(PLUTUS_V2_ALWAYS_FAILS.scriptHex)).toBe(PLUTUS_V2_ALWAYS_FAILS.hash);
    });
    test("the two scripts differ", () => {
        expect(PLUTUS_V2_ALWAYS_SUCCEEDS.scriptHex).not.toBe(PLUTUS_V2_ALWAYS_FAILS.scriptHex);
        expect(PLUTUS_V2_ALWAYS_SUCCEEDS.hash).not.toBe(PLUTUS_V2_ALWAYS_FAILS.hash);
    });
});
