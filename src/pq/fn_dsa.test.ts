import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { blake2b_256 } from "@harmoniclabs/crypto";
import { fnDsa512 } from "./schemes/fn_dsa";

const kats = JSON.parse(readFileSync(new URL("./__vectors__/pq-kats.json", import.meta.url), "utf8")) as {
  source: string;
  fnDsa512: { seed: string; message: string; publicKey: string; signature: string; pkBlake2b256: string };
};

const hex = (s: string): Uint8Array => new Uint8Array(Buffer.from(s, "hex"));
const toHex = (b: Uint8Array): string => Buffer.from(b).toString("hex");

describe("FN-DSA-512 (gouroboros pq-prototype KAT)", () => {
  test("known-answer vector", () => {
    const kat = kats.fnDsa512;
    const seed = hex(kat.seed);
    const msg = hex(kat.message);
    const pk = fnDsa512.publicKey(seed);
    expect(pk.length).toBe(897);
    expect(toHex(pk)).toBe(kat.publicKey);
    expect(toHex(blake2b_256(pk))).toBe(kat.pkBlake2b256);
    const sig = fnDsa512.sign(seed, msg);
    expect(sig.length).toBe(666);
    expect(toHex(sig)).not.toBe("");
    expect(fnDsa512.verify(pk, msg, sig)).toBe(true);
    expect(fnDsa512.verify(pk, msg, hex(kat.signature))).toBe(true);
  });

  test("rejects a changed message, signature, or key", () => {
    const kat = kats.fnDsa512;
    const pk = hex(kat.publicKey);
    const msg = hex(kat.message);
    const sig = hex(kat.signature);
    expect(fnDsa512.verify(pk, msg, sig)).toBe(true);
    const otherMsg = msg.slice();
    otherMsg[0] ^= 1;
    expect(fnDsa512.verify(pk, otherMsg, sig)).toBe(false);
    const otherSig = sig.slice();
    otherSig[0] ^= 1;
    expect(fnDsa512.verify(pk, msg, otherSig)).toBe(false);
    const otherPk = pk.slice();
    otherPk[0] ^= 1;
    expect(fnDsa512.verify(otherPk, msg, sig)).toBe(false);
  });
});
