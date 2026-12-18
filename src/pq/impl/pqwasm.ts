import { readFileSync } from "node:fs";

export type GoWasmApi = {
  fndsaPublicKey(seed: Uint8Array): Uint8Array | null;
  fndsaSign(seed: Uint8Array, msg: Uint8Array): Uint8Array | null;
  fndsaVerify(pk: Uint8Array, msg: Uint8Array, sig: Uint8Array): boolean;
  lavPublicKey(paramSeed: Uint8Array, keySeed: Uint8Array): Uint8Array | null;
  lavProve(
    paramSeed: Uint8Array,
    keySeed: Uint8Array,
    msg: Uint8Array,
    coins: Uint8Array,
  ): { output: Uint8Array; proof: Uint8Array } | null;
  lavVerify(
    paramSeed: Uint8Array,
    pk: Uint8Array,
    msg: Uint8Array,
    output: Uint8Array,
    proof: Uint8Array,
  ): boolean;
};

// The Go program blocks forever after registering its callbacks, so go.run is
// not awaited.
const exec = readFileSync(new URL("./wasm_exec.js", import.meta.url), "utf8");
new Function(exec)();
const go = new (globalThis as any).Go();
const { instance } = await WebAssembly.instantiate(
  readFileSync(new URL("./pqgo.wasm", import.meta.url)),
  go.importObject,
);
void go.run(instance);
const api = (globalThis as any).pqgo as GoWasmApi | undefined;
if (!api) throw new Error("pqgo wasm did not initialise");

export const pqgo: GoWasmApi = api;
