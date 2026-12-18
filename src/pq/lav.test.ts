import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { lav128fs } from "./schemes/lav";

const kats = JSON.parse(readFileSync(new URL("./__vectors__/pq-kats.json", import.meta.url), "utf8")) as {
  lav: Array<{ count: string; proof?: string }>;
};

const rsp = readFileSync(new URL("./__vectors__/lav-kats.rsp", import.meta.url), "utf8");
const records = rsp
  .trim()
  .split(/\n\s*\n/)
  .map((record) => {
    const fields: Record<string, string> = {};
    for (const line of record.split("\n")) {
      const i = line.indexOf("=");
      fields[line.slice(0, i).trim()] = line.slice(i + 1).trim();
    }
    return fields;
  });

const hex = (s: string): Uint8Array => new Uint8Array(Buffer.from(s, "hex"));
const toHex = (b: Uint8Array): string => Buffer.from(b).toString("hex");

function residues(value: string): Uint8Array {
  const words = value.split(/\s+/).map(Number);
  const out = new Uint8Array(words.length * 4);
  const view = new DataView(out.buffer);
  words.forEach((word, i) => view.setUint32(i * 4, word, true));
  return out;
}

describe("LaV-128-FS (C reference KATs)", () => {
  test("three C KAT records", () => {
    expect(records.length).toBe(3);
    for (const record of records) {
      const paramSeed = hex(record.param_seed);
      const keySeed = hex(record.key_seed);
      const msg = hex(record.msg);
      const coins = hex(record.eval_seed);
      const pk = lav128fs.publicKey(paramSeed, keySeed);
      expect(pk.length).toBe(6144);
      expect(toHex(pk)).toBe(toHex(residues(record["pk.t"])));
      const { output, proof } = lav128fs.prove(paramSeed, keySeed, msg, coins);
      expect(output.length).toBe(128);
      expect(toHex(output)).toBe(toHex(residues(record.v)));
      expect(lav128fs.verify(paramSeed, pk, msg, output, proof)).toBe(record.verify === "1");
      expect(
        lav128fs.verify(paramSeed, pk, new Uint8Array([...msg, 0]), output, proof),
      ).toBe(record.verify_msg_plus_00 === "1");
      const changed = output.slice();
      changed[0] ^= 1;
      expect(lav128fs.verify(paramSeed, pk, msg, changed, proof)).toBe(record.verify_v0_xor_1 === "1");
    }
  });

  test("golden proof encoding (gouroboros Lav128FS)", () => {
    const first = records[0];
    expect(kats.lav[0].count).toBe(first.count);
    const { proof } = lav128fs.prove(hex(first.param_seed), hex(first.key_seed), hex(first.msg), hex(first.eval_seed));
    expect(toHex(proof)).toBe(kats.lav[0].proof!);
  });
});
