import { pqgo } from "../impl/pqwasm";
import type { KESLeaf } from "./types";

const SEED_SIZE = 32;
const PUBLIC_KEY_SIZE = 897;
const SIGNATURE_SIZE = 666;

// Go wasm only accepts plain Uint8Array; Buffer subclasses are not accepted by
// js.CopyBytesToGo in some runtimes, so normalise to a plain view.
const bytes = (x: Uint8Array): Uint8Array => new Uint8Array(x.buffer, x.byteOffset, x.byteLength);

export const fnDsa512: KESLeaf = {
  algId: 0xF001,
  seedSize: SEED_SIZE,
  verificationKeySize: PUBLIC_KEY_SIZE,
  signatureSize: SIGNATURE_SIZE,
  publicKey(seed) {
    if (seed.length !== SEED_SIZE) throw new Error("FN-DSA-512 seed must be 32 bytes");
    const pk = pqgo.fndsaPublicKey(bytes(seed));
    if (!pk) throw new Error("FN-DSA-512 key generation failed");
    return pk;
  },
  sign(seed, msg) {
    if (seed.length !== SEED_SIZE) throw new Error("FN-DSA-512 seed must be 32 bytes");
    const sig = pqgo.fndsaSign(bytes(seed), bytes(msg));
    if (!sig) throw new Error("FN-DSA-512 signing failed");
    return sig;
  },
  verify(pk, msg, sig) {
    if (pk.length !== PUBLIC_KEY_SIZE || sig.length !== SIGNATURE_SIZE) return false;
    return pqgo.fndsaVerify(bytes(pk), bytes(msg), bytes(sig));
  },
};
