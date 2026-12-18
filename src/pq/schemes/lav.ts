import { randomBytes } from "node:crypto";
import { pqgo } from "../impl/pqwasm";

const SEED_SIZE = 32;
const OUTPUT_SIZE = 128;
const PUBLIC_KEY_SIZE = 6144;

const bytes = (x: Uint8Array): Uint8Array => new Uint8Array(x.buffer, x.byteOffset, x.byteLength);
const randomCoins = (): Uint8Array => new Uint8Array(randomBytes(32));

export type LaVProof = { output: Uint8Array; proof: Uint8Array };

export const lav128fs = {
  algId: 0xF202,
  seedSize: SEED_SIZE,
  outputSize: OUTPUT_SIZE,
  publicKeySize: PUBLIC_KEY_SIZE,
  publicKey(paramSeed: Uint8Array, keySeed: Uint8Array): Uint8Array {
    if (paramSeed.length !== SEED_SIZE || keySeed.length !== SEED_SIZE) {
      throw new Error("LaV-128-FS seeds must be 32 bytes");
    }
    const pk = pqgo.lavPublicKey(bytes(paramSeed), bytes(keySeed));
    if (!pk) throw new Error("LaV-128-FS key generation failed");
    return pk;
  },
  // Proving is randomized; pass the same 32-byte coins to replay a vector.
  prove(paramSeed: Uint8Array, keySeed: Uint8Array, msg: Uint8Array, coins: Uint8Array = randomCoins()): LaVProof {
    if (paramSeed.length !== SEED_SIZE || keySeed.length !== SEED_SIZE) {
      throw new Error("LaV-128-FS seeds must be 32 bytes");
    }
    if (coins.length !== SEED_SIZE) throw new Error("LaV-128-FS proof coins must be 32 bytes");
    const result = pqgo.lavProve(bytes(paramSeed), bytes(keySeed), bytes(msg), bytes(coins));
    if (!result) throw new Error("LaV-128-FS proving failed");
    return result;
  },
  verify(paramSeed: Uint8Array, pk: Uint8Array, msg: Uint8Array, output: Uint8Array, proof: Uint8Array): boolean {
    if (paramSeed.length !== SEED_SIZE || pk.length !== PUBLIC_KEY_SIZE || output.length !== OUTPUT_SIZE) return false;
    return pqgo.lavVerify(bytes(paramSeed), bytes(pk), bytes(msg), bytes(output), bytes(proof));
  },
};
