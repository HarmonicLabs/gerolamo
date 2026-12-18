import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { ed25519 } from "@noble/curves/ed25519";
import { makeSum6Kes, sum6KesFndsa512, hashedCompactSum6KesFndsa512 } from "./schemes/sum6kes";
import type { KESLeaf } from "./schemes/types";

const pqKats = JSON.parse(readFileSync(new URL("./__vectors__/pq-kats.json", import.meta.url), "utf8")) as {
  sum6Fndsa512: { seed: string; message: string; publicKey: string; signatures: Record<string, string> };
  hashedCompactSum6Fndsa512: { seed: string; message: string; publicKey: string; signatures: Record<string, string> };
};

const classical = JSON.parse(readFileSync(new URL("./__vectors__/kes_vectors.json", import.meta.url), "utf8")) as {
  parameters: { seed_hex: string; message_hex: string };
  vectors: Array<{ period: number; signature: string }>;
};

const hex = (s: string): Uint8Array => new Uint8Array(Buffer.from(s, "hex"));
const toHex = (b: Uint8Array): string => Buffer.from(b).toString("hex");

const ed25519Leaf: KESLeaf = {
  algId: 0,
  seedSize: 32,
  verificationKeySize: 32,
  signatureSize: 64,
  publicKey(seed) {
    return ed25519.getPublicKey(seed);
  },
  sign(seed, msg) {
    return ed25519.sign(msg, seed);
  },
  verify(pk, msg, sig) {
    try {
      return ed25519.verify(sig, msg, pk);
    } catch {
      return false;
    }
  },
};

describe("classical Sum6KES Ed25519 (gouroboros conformance vectors)", () => {
  test("matches Cardano's Sum6Kes at periods 0 and 5", () => {
    const scheme = makeSum6Kes(0, ed25519Leaf, false);
    const seed = hex(classical.parameters.seed_hex);
    const msg = hex(classical.parameters.message_hex);
    const root = scheme.publicKey(seed);
    expect(root.length).toBe(32);
    for (const vector of classical.vectors) {
      const sig = scheme.sign(seed, vector.period, msg);
      expect(toHex(sig)).toBe(vector.signature);
      expect(scheme.verify(root, vector.period, msg, sig)).toBe(true);
      expect(scheme.verify(root, (vector.period + 1) % 64, msg, sig)).toBe(false);
    }
  });
});

describe("Sum6KES over FN-DSA-512 (gouroboros pq-prototype KAT)", () => {
  for (const [name, scheme] of [
    ["sum6Fndsa512", sum6KesFndsa512],
    ["hashedCompactSum6Fndsa512", hashedCompactSum6KesFndsa512],
  ] as const) {
    test(name, () => {
      const kat = pqKats[name];
      const seed = hex(kat.seed);
      const msg = hex(kat.message);
      const root = scheme.publicKey(seed);
      expect(root.length).toBe(32);
      expect(toHex(root)).toBe(kat.publicKey);
      expect(scheme.signatureSize).toBe(name === "sum6Fndsa512" ? 2780 : 1755);
      for (const [period, sigHex] of Object.entries(kat.signatures)) {
        const sig = hex(sigHex);
        expect(sig.length).toBe(scheme.signatureSize);
        expect(scheme.verify(root, Number(period), msg, sig)).toBe(true);
        expect(scheme.verify(root, (Number(period) + 1) % 64, msg, sig)).toBe(false);
        const other = msg.slice();
        other[0] ^= 1;
        expect(scheme.verify(root, Number(period), other, sig)).toBe(false);
      }
      for (const period of [0, 7, 63]) {
        const sig = scheme.sign(seed, period, msg);
        expect(sig.length).toBe(scheme.signatureSize);
        expect(scheme.verify(root, period, msg, sig)).toBe(true);
        const golden = hex(kat.signatures[String(period)]);
        // FN-DSA signing is randomized; everything after the 666-byte leaf
        // signature (keys and sibling hashes) is a deterministic function of seed.
        expect(toHex(sig.subarray(666))).toBe(toHex(golden.subarray(666)));
      }
    });
  }
});
