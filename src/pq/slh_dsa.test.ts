import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { slhDsaSha2128s } from "./schemes/slh_dsa";

const cip = JSON.parse(readFileSync(new URL("./__vectors__/cip0206-test-vectors.json", import.meta.url), "utf8")) as {
  message: string;
  verification: Array<{
    description: string;
    builtin: string;
    publicKey: string;
    message?: string;
    signature: string;
    expected: boolean | string;
  }>;
};

const hex = (s: string): Uint8Array => new Uint8Array(Buffer.from(s, "hex"));
const toHex = (b: Uint8Array): string => Buffer.from(b).toString("hex");

const vectors = cip.verification.filter(
  (v) => v.builtin === "verifySlhDsaSignature" && typeof v.expected === "boolean",
);

describe("CIP-0206 SLH-DSA", () => {
  test("verification vectors", () => {
    expect(vectors.length).toBe(3);
    for (const v of vectors) {
      const pkObj = hex(v.publicKey);
      const sigObj = hex(v.signature);
      expect(toHex(pkObj.subarray(0, 4))).toBe("01000401");
      expect(toHex(sigObj.subarray(0, 4))).toBe("01000402");
      const msg = v.message === undefined ? hex(cip.message) : hex(v.message);
      expect(slhDsaSha2128s.verify(pkObj.subarray(4), msg, sigObj.subarray(4))).toBe(v.expected as boolean);
    }
  });

  test("sign and verify SLH-DSA-SHA2-128s", () => {
    expect(slhDsaSha2128s.seedSize).toBe(48);
    const seed = new Uint8Array(48).fill(7);
    const msg = new Uint8Array([1, 2, 3, 4]);
    const pk = slhDsaSha2128s.publicKey(seed);
    expect(pk.length).toBe(32);
    const sig = slhDsaSha2128s.sign(seed, msg);
    expect(sig.length).toBe(7856);
    expect(toHex(slhDsaSha2128s.sign(seed, msg))).toBe(toHex(sig));
    expect(slhDsaSha2128s.verify(pk, msg, sig)).toBe(true);
    const tampered = msg.slice();
    tampered[0] ^= 1;
    expect(slhDsaSha2128s.verify(pk, tampered, sig)).toBe(false);
  });
});
