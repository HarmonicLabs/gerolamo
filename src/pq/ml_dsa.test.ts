import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { mlDsa44, mlDsa65, mlDsa87 } from "./schemes/ml_dsa";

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
const algOf = (objHex: string): number => parseInt(objHex.slice(2, 6), 16);

const schemes: Record<number, typeof mlDsa44> = { 1: mlDsa44, 2: mlDsa65, 3: mlDsa87 };
const vectors = cip.verification.filter(
  (v) => v.builtin === "verifyMlDsaSignature" && typeof v.expected === "boolean",
);

describe("CIP-0206 ML-DSA", () => {
  test("verification vectors", () => {
    expect(vectors.length).toBe(10);
    for (const v of vectors) {
      const pkObj = hex(v.publicKey);
      const sigObj = hex(v.signature);
      const scheme = schemes[algOf(v.publicKey)];
      expect(scheme).toBeDefined();
      expect(toHex(pkObj.subarray(3, 4))).toBe("01");
      expect(toHex(sigObj.subarray(3, 4))).toBe("02");
      expect(scheme.algId).toBe(algOf(v.publicKey));
      expect(algOf(v.signature)).toBe(scheme.algId);
      const msg = v.message === undefined ? hex(cip.message) : hex(v.message);
      expect(scheme.verify(pkObj.subarray(4), msg, sigObj.subarray(4))).toBe(v.expected as boolean);
    }
  });

  for (const [scheme, pkLen, sigLen] of [
    [mlDsa44, 1312, 2420],
    [mlDsa65, 1952, 3309],
    [mlDsa87, 2592, 4627],
  ] as const) {
    test(`sign and verify ML-DSA-${scheme === mlDsa44 ? 44 : scheme === mlDsa65 ? 65 : 87}`, () => {
      expect(scheme.seedSize).toBe(32);
      const seed = new Uint8Array(32).fill(7);
      const msg = new Uint8Array([1, 2, 3, 4]);
      const pk = scheme.publicKey(seed);
      expect(pk.length).toBe(pkLen);
      const sig = scheme.sign(seed, msg);
      expect(sig.length).toBe(sigLen);
      expect(toHex(scheme.sign(seed, msg))).toBe(toHex(sig));
      expect(scheme.verify(pk, msg, sig)).toBe(true);
      const tampered = msg.slice();
      tampered[0] ^= 1;
      expect(scheme.verify(pk, tampered, sig)).toBe(false);
    });
  }
});
