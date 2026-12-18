import { ml_dsa44 as noble44, ml_dsa65 as noble65, ml_dsa87 as noble87 } from "@noble/post-quantum/ml-dsa.js";
import type { SignatureScheme } from "./types";

type NobleDsa = {
  readonly lengths: { readonly seed?: number };
  keygen(seed?: Uint8Array): { publicKey: Uint8Array; secretKey: Uint8Array };
  sign(msg: Uint8Array, secretKey: Uint8Array, opts?: { extraEntropy?: Uint8Array | false }): Uint8Array;
  verify(signature: Uint8Array, msg: Uint8Array, publicKey: Uint8Array): boolean;
};

function scheme(algId: number, dsa: NobleDsa): SignatureScheme {
  const seedSize = dsa.lengths.seed ?? 32;
  return {
    algId,
    seedSize,
    publicKey(seed) {
      if (seed.length !== seedSize) throw new Error(`ML-DSA seed must be ${seedSize} bytes`);
      return dsa.keygen(seed).publicKey;
    },
    sign(seed, msg) {
      if (seed.length !== seedSize) throw new Error(`ML-DSA seed must be ${seedSize} bytes`);
      return dsa.sign(msg, dsa.keygen(seed).secretKey, { extraEntropy: false });
    },
    verify(pk, msg, sig) {
      try {
        return dsa.verify(sig, msg, pk);
      } catch {
        return false;
      }
    },
  };
}

export const mlDsa44 = scheme(0x0001, noble44 as unknown as NobleDsa);
export const mlDsa65 = scheme(0x0002, noble65 as unknown as NobleDsa);
export const mlDsa87 = scheme(0x0003, noble87 as unknown as NobleDsa);
