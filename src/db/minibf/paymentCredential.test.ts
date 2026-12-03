import { describe, expect, test } from "bun:test";
import { parsePaymentCredential } from "./cardanoIds";
import { bech32Encode } from "../stakeCred";

const HASH = "a".repeat(56);

describe("parsePaymentCredential", () => {
    test("accepts a 56-hex hash as type-agnostic", () => {
        expect(parsePaymentCredential(HASH, "preprod")).toEqual({ hash: HASH, type: null });
    });
    test("accepts addr_vkh1 (key) and script1 (script) bech32 credentials", () => {
        const bytes = Uint8Array.from(Buffer.from(HASH, "hex"));
        const key = parsePaymentCredential(bech32Encode("addr_vkh", bytes), "preprod");
        expect(key).toEqual({ hash: HASH, type: 0 });
        const script = parsePaymentCredential(bech32Encode("script", bytes), "preprod");
        expect(script).toEqual({ hash: HASH, type: 1 });
    });
    test("rejects a full address, short hex and garbage", () => {
        expect(parsePaymentCredential("addr_test1vz58n6x7yr2nyvwz880pr236x7ge4h8z0zgqna46ljhyqqht5ct4", "preprod")).toBeNull();
        expect(parsePaymentCredential("abcd", "preprod")).toBeNull();
        expect(parsePaymentCredential("not-a-credential", "preprod")).toBeNull();
    });
});
