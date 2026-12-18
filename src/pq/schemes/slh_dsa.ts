import { slh_dsa_sha2_128s as noble128s } from "@noble/post-quantum/slh-dsa.js";
import type { SignatureScheme } from "./types";

type NobleSlh = {
  readonly lengths: { readonly seed?: number };
  keygen(seed?: Uint8Array): { publicKey: Uint8Array; secretKey: Uint8Array };
  sign(msg: Uint8Array, secretKey: Uint8Array, opts?: { extraEntropy?: Uint8Array | false }): Uint8Array;
  verify(signature: Uint8Array, msg: Uint8Array, publicKey: Uint8Array): boolean;
};

const noble = noble128s as unknown as NobleSlh;
const seedSize = noble.lengths.seed ?? 48;

export const slhDsaSha2128s: SignatureScheme = {
  algId: 0x0004,
  seedSize,
  publicKey(seed) {
    if (seed.length !== seedSize) throw new Error(`SLH-DSA seed must be ${seedSize} bytes`);
    return noble.keygen(seed).publicKey;
  },
  sign(seed, msg) {
    if (seed.length !== seedSize) throw new Error(`SLH-DSA seed must be ${seedSize} bytes`);
    return noble.sign(msg, noble.keygen(seed).secretKey, { extraEntropy: false });
  },
  verify(pk, msg, sig) {
    try {
      return noble.verify(sig, msg, pk);
    } catch {
      return false;
    }
  },
};
