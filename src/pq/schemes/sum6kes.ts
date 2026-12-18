import { blake2b_256 } from "@harmoniclabs/crypto";
import { fnDsa512 } from "./fn_dsa";
import type { KESLeaf, KESPrimitive } from "./types";

const DEPTH = 6;
const MAX_PERIOD = 1 << DEPTH;
const SEED_SIZE = 32;
const HASH_SIZE = 32;

const cat = (...parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
};

const hashPair = (left: Uint8Array, right: Uint8Array): Uint8Array => blake2b_256(cat(left, right));
const hashLeaf = (vk: Uint8Array): Uint8Array => blake2b_256(cat(Uint8Array.of(0), vk));
const hashNode = (left: Uint8Array, right: Uint8Array): Uint8Array =>
  blake2b_256(cat(Uint8Array.of(1), left, right));
const expandSeed = (seed: Uint8Array, separator: number): Uint8Array =>
  blake2b_256(cat(Uint8Array.of(separator), seed));

const same = (a: Uint8Array, b: Uint8Array): boolean => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
};

type State = { leaf: KESLeaf; hashed: boolean };

const vkSize = (depth: number, s: State): number => (depth === 0 && !s.hashed ? s.leaf.verificationKeySize : HASH_SIZE);

const sigSize = (depth: number, s: State): number => {
  if (s.hashed) {
    return depth === 0
      ? s.leaf.signatureSize + s.leaf.verificationKeySize
      : s.leaf.signatureSize + s.leaf.verificationKeySize + depth * HASH_SIZE;
  }
  let size = s.leaf.signatureSize;
  for (let d = 1; d <= depth; d++) size += 2 * vkSize(d - 1, s);
  return size;
};

const subtreeVk = (depth: number, seed: Uint8Array, s: State): Uint8Array => {
  if (depth === 0) {
    const vk = s.leaf.publicKey(seed);
    return s.hashed ? hashLeaf(vk) : vk;
  }
  const left = subtreeVk(depth - 1, expandSeed(seed, 1), s);
  const right = subtreeVk(depth - 1, expandSeed(seed, 2), s);
  return s.hashed ? hashNode(left, right) : hashPair(left, right);
};

const signPlain = (depth: number, seed: Uint8Array, period: number, msg: Uint8Array, s: State): Uint8Array => {
  if (depth === 0) return s.leaf.sign(seed, msg);
  const half = 1 << (depth - 1);
  const bit = period >= half;
  const left = subtreeVk(depth - 1, expandSeed(seed, 1), s);
  const right = subtreeVk(depth - 1, expandSeed(seed, 2), s);
  const child = signPlain(depth - 1, expandSeed(seed, bit ? 2 : 1), bit ? period - half : period, msg, s);
  return cat(child, left, right);
};

const signHashed = (depth: number, seed: Uint8Array, period: number, msg: Uint8Array, s: State): Uint8Array => {
  if (depth === 0) return cat(s.leaf.sign(seed, msg), s.leaf.publicKey(seed));
  const half = 1 << (depth - 1);
  const bit = period >= half;
  const path = expandSeed(seed, bit ? 2 : 1);
  const sibling = subtreeVk(depth - 1, expandSeed(seed, bit ? 1 : 2), s);
  const child = signHashed(depth - 1, path, bit ? period - half : period, msg, s);
  return cat(child, sibling);
};

const verifyPlain = (
  depth: number,
  vk: Uint8Array,
  period: number,
  msg: Uint8Array,
  sig: Uint8Array,
  s: State,
): boolean => {
  if (depth === 0) return s.leaf.verify(vk, msg, sig);
  const childSigSize = sigSize(depth - 1, s);
  const keySize = vkSize(depth - 1, s);
  const left = sig.subarray(childSigSize, childSigSize + keySize);
  const right = sig.subarray(childSigSize + keySize, childSigSize + 2 * keySize);
  if (!same(hashPair(left, right), vk)) return false;
  const half = 1 << (depth - 1);
  const bit = period >= half;
  return verifyPlain(depth - 1, bit ? right : left, bit ? period - half : period, msg, sig.subarray(0, childSigSize), s);
};

const verifyHashed = (vk: Uint8Array, period: number, msg: Uint8Array, sig: Uint8Array, s: State): boolean => {
  const leafSigSize = s.leaf.signatureSize;
  const leafVk = sig.subarray(leafSigSize, leafSigSize + s.leaf.verificationKeySize);
  if (!s.leaf.verify(leafVk, msg, sig.subarray(0, leafSigSize))) return false;
  let node = hashLeaf(leafVk);
  for (let level = 0; level < DEPTH; level++) {
    const offset = leafSigSize + s.leaf.verificationKeySize + level * HASH_SIZE;
    const sibling = sig.subarray(offset, offset + HASH_SIZE);
    node = period >> level & 1 ? hashNode(sibling, node) : hashNode(node, sibling);
  }
  return same(node, vk);
};

export function makeSum6Kes(algId: number, leaf: KESLeaf, hashed: boolean): KESPrimitive {
  const state: State = { leaf, hashed };
  const signatureSize = sigSize(DEPTH, state);
  return {
    algId,
    seedSize: SEED_SIZE,
    signatureSize,
    publicKey(seed) {
      if (seed.length !== SEED_SIZE) throw new Error("KES seed must be 32 bytes");
      return subtreeVk(DEPTH, seed, state);
    },
    sign(seed, period, msg) {
      if (seed.length !== SEED_SIZE) throw new Error("KES seed must be 32 bytes");
      if (!Number.isInteger(period) || period < 0 || period >= MAX_PERIOD) throw new Error(`KES period ${period} out of range`);
      return hashed ? signHashed(DEPTH, seed, period, msg, state) : signPlain(DEPTH, seed, period, msg, state);
    },
    verify(root, period, msg, sig) {
      if (!Number.isInteger(period) || period < 0 || period >= MAX_PERIOD) return false;
      if (root.length !== HASH_SIZE || sig.length !== signatureSize) return false;
      return hashed ? verifyHashed(root, period, msg, sig, state) : verifyPlain(DEPTH, root, period, msg, sig, state);
    },
  };
}

export const sum6KesFndsa512 = makeSum6Kes(0xF101, fnDsa512, false);
export const hashedCompactSum6KesFndsa512 = makeSum6Kes(0xF102, fnDsa512, true);
