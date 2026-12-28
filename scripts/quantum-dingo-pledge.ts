/**
 * quantum-dingo-pledge.ts — update the Gerolamo pool's declared pledge on Quantum Dingo.
 *
 *   bun run scripts/quantum-dingo-pledge.ts [--pledge <lovelace>] [--submit] [--api <url>]
 *
 * Re-registers the existing pool (pool registration cert only, no stake cert, no
 * deposits) with the same cost/margin/owner/reward account and a new pledge.
 * Input: largest wallet UTxO; output: change minus 1 tADA fee. The transaction is
 * Dijkstra mempool form `[body, wits, aux]`, witnesses payment(ML-DSA-44),
 * stake(ML-DSA-44), cold(FN-DSA-512).
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { blake2b_224, blake2b_256 } from "@harmoniclabs/crypto";
import { CborArray, CborBytes, CborSimple, CborUInt } from "@harmoniclabs/cbor";
import { toHex } from "@harmoniclabs/uint8array-utils";
import { bech32Encode } from "../src/db/stakeCred";
import { bech32Decode } from "../src/pool/operator";
import { pqConfigFromGenesis } from "../src/pq/config";
import { loadPqColdSigningKey, loadPqVrfSigningKey } from "../src/pool/keystorePq";
import { buildPqPoolRegistrationTx } from "../src/pool/pqOnboard";

const args = process.argv.slice(2);
const argVal = (flag: string): string | undefined => {
    const i = args.indexOf(flag);
    return i >= 0 ? args[i + 1] : undefined;
};
const API = argVal("--api") ?? "http://192.168.1.192:3040/api/v0";
const PLEDGE = BigInt(argVal("--pledge") ?? "1000000000"); // 1,000 tADA
const RELAY = argVal("--relay"); // IPv4 relay(s) to register, e.g. 63.45.33.80:3011 (comma separated)
if (PLEDGE <= 0n) throw new Error("pledge must be > 0");
function relayCbor(spec: string): CborArray {
    const i = spec.lastIndexOf(":");
    const host = i > 0 ? spec.slice(0, i) : "";
    const port = Number(i > 0 ? spec.slice(i + 1) : "");
    const parts = host.split(".").map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255) || !Number.isInteger(port) || port <= 0 || port > 65535) {
        throw new Error(`bad --relay ${spec} (want IPv4:port)`);
    }
    // Shelley StakePoolRelay: [0, port, ipv4, ipv6 / null] (single host address)
    return new CborArray([new CborUInt(0), new CborUInt(port), new CborBytes(Uint8Array.from(parts)), new CborSimple(null)]);
}
const relays = RELAY ? RELAY.split(",").map(relayCbor) : undefined;
const FEE = 1_000_000n;
const ROOT = join(import.meta.dir, "..");
const PROFILE = join(homedir(), ".hermes/profiles/don-harmonic-cardano-developer/quantum-dingo");
const POOL_DIR = join(PROFILE, "pool");
const wallet = JSON.parse(readFileSync(join(PROFILE, "wallet.json"), "utf8"));
const genesis = JSON.parse(readFileSync(join(ROOT, "src/config/quantum-dingo/shelley-genesis.json"), "utf8"));
const pq = pqConfigFromGenesis(genesis);
if (!pq.enabled || !pq.vrfSeed) throw new Error("quantum-dingo genesis has no pqCrypto gate");
const cold = loadPqColdSigningKey(join(POOL_DIR, "cold.skey"));
const { vkeyObj: vrfVkeyObj } = loadPqVrfSigningKey(join(POOL_DIR, "vrf.skey"), join(POOL_DIR, "vrf.vkey"), pq.vrfSeed);
const poolHash = new Uint8Array(blake2b_224(cold.vkeyObj));
const poolId = bech32Encode("pool", poolHash);
const vrfHash = toHex(new Uint8Array(blake2b_256(vrfVkeyObj)));
console.log("pool", poolId, "hash", toHex(poolHash), "vrf", vrfHash);

const utxosResp = await fetch(`${API}/addresses/${wallet.address}/utxos`);
if (!utxosResp.ok) throw new Error(`utxos ${utxosResp.status}: ${await utxosResp.text()}`);
const utxos = (await utxosResp.json()) as Array<{ tx_hash: string; output_index: number; amount: Array<{ unit: string; quantity: string }> }>;
if (!utxos.length) throw new Error("wallet has no UTxO");
const u = utxos
    .map((x) => ({ ...x, lovelace: BigInt(x.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0") }))
    .filter((x) => x.lovelace > FEE)
    .sort((a, b) => (b.lovelace > a.lovelace ? 1 : -1))[0];
if (!u) throw new Error("no UTxO large enough for fee");
const utxoRef = `${u.tx_hash}:${u.output_index}`;
console.log("input", utxoRef, "lovelace", u.lovelace.toString(), "pledge", PLEDGE.toString(), "change", (u.lovelace - FEE).toString());

const walletInputs = {
    payment: { seed: Uint8Array.from(Buffer.from(wallet.payment.seed, "hex")), vkeyObj: Uint8Array.from(Buffer.from(wallet.payment.vkeyObject, "hex")) },
    stake: { seed: Uint8Array.from(Buffer.from(wallet.stake.seed, "hex")), vkeyObj: Uint8Array.from(Buffer.from(wallet.stake.vkeyObject, "hex")) },
    addressBytes: bech32Decode(wallet.address).bytes,
};
const tx = buildPqPoolRegistrationTx({
    pool: { cold, vrfVkeyObj },
    wallet: walletInputs,
    input: { txHash: Uint8Array.from(Buffer.from(u.tx_hash, "hex")), index: u.output_index, lovelace: u.lovelace },
    fee: FEE,
    pledge: PLEDGE,
    poolUpdate: true,
    cost: 340_000_000n,
    margin: [1n, 100n],
    relays,
});
mkdirSync(join(ROOT, "logs"), { recursive: true });
const txHex = toHex(tx.txBytes);
const mempoolHex = toHex(tx.mempoolBytes);
writeFileSync(join(ROOT, "logs/qd-pool-pledge.hex"), txHex + "\n");
writeFileSync(join(ROOT, "logs/qd-pool-pledge.mempool.hex"), mempoolHex + "\n");
writeFileSync(join(ROOT, "logs/qd-pool-pledge.json"), JSON.stringify({ poolId, poolHash: toHex(poolHash), txId: toHex(tx.txId), input: utxoRef, pledge: PLEDGE.toString(), relays: RELAY ?? null, fee: FEE.toString(), changeLovelace: tx.changeLovelace.toString(), size: tx.txBytes.length }, null, 1));
console.log("tx id", toHex(tx.txId), "size", tx.txBytes.length, "change", tx.changeLovelace.toString());

if (args.includes("--submit")) {
    const r = await fetch(`${API}/tx/submit`, { method: "POST", headers: { "content-type": "text/plain" }, body: mempoolHex });
    console.log("submit", r.status, (await r.text()).slice(0, 200));
}
