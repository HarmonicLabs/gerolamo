/**
 * quantum-dingo-onboard.ts — D4 pool onboarding on the Quantum Dingo devnet.
 *
 *   bun run scripts/quantum-dingo-onboard.ts [--force] [--submit]
 *
 * Generates the pool keys (cold FN-DSA-512, LaV-128-FS VRF, hashed-compact Sum6 KES
 * + opcert) under ~/.hermes/profiles/don-harmonic-cardano-developer/quantum-dingo/pool/
 * when missing, then builds + signs the stake-registration + pool-registration tx from
 * the wallet's UTxO in the node's LMDB ledger (`.live/qd-relay/ledger`, read-only) and
 * writes logs/qd-pool-reg.{hex,json}. `--submit` posts the CBOR to MiniBF /tx/submit.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { blake2b_224, blake2b_256 } from "@harmoniclabs/crypto";
import { toHex } from "@harmoniclabs/uint8array-utils";
import { bech32Encode } from "../src/db/stakeCred";
import { bech32Decode } from "../src/pool/operator";
import { pqConfigFromGenesis } from "../src/pq/config";
import { generatePqPoolKeys, loadPqColdSigningKey, loadPqVrfSigningKey, readPqOperationalCert, writePqPoolKeys } from "../src/pool/keystorePq";
import { buildPqPoolRegistrationTx } from "../src/pool/pqOnboard";

const args = process.argv.slice(2);
const ROOT = join(import.meta.dir, "..");
const PROFILE = join(homedir(), ".hermes/profiles/don-harmonic-cardano-developer/quantum-dingo");
const POOL_DIR = join(PROFILE, "pool");
const API = "http://127.0.0.1:3040/api/v0";

const wallet = JSON.parse(readFileSync(join(PROFILE, "wallet.json"), "utf8"));
const genesis = JSON.parse(readFileSync(join(ROOT, "src/config/quantum-dingo/shelley-genesis.json"), "utf8"));
const pq = pqConfigFromGenesis(genesis);
if (!pq.enabled || !pq.vrfSeed) throw new Error("quantum-dingo genesis has no pqCrypto gate");

if (!existsSync(join(POOL_DIR, "cold.skey")) || args.includes("--force")) {
    const keys = generatePqPoolKeys(pq.vrfSeed);
    writePqPoolKeys(POOL_DIR, keys);
    console.log("generated pool keys in", POOL_DIR);
}

const cold = loadPqColdSigningKey(join(POOL_DIR, "cold.skey"));
const { vkeyObj: vrfVkeyObj } = loadPqVrfSigningKey(join(POOL_DIR, "vrf.skey"), join(POOL_DIR, "vrf.vkey"), pq.vrfSeed);
const opcert = readPqOperationalCert(join(POOL_DIR, "node.cert"));
const poolHash = new Uint8Array(blake2b_224(cold.vkeyObj));
const poolId = bech32Encode("pool", poolHash);
console.log("pool id:", poolId);
console.log("pool hash:", toHex(poolHash));
console.log("vrf key hash:", toHex(new Uint8Array(blake2b_256(vrfVkeyObj))));
console.log("opcert: kes period", opcert.cert.kesPeriod.toString(), "counter", opcert.cert.counter.toString(), "kes vkey", toHex(opcert.cert.kesVkey));

// Read through MiniBF (the node's ledger view includes the volatile diff overlay; the LMDB base lags k blocks).
const utxosResp = await fetch(`${API}/addresses/${wallet.address}/utxos`);
if (!utxosResp.ok) throw new Error(`MiniBF /addresses/.../utxos returned ${utxosResp.status}: ${await utxosResp.text()}`);
const utxos = (await utxosResp.json()) as Array<{ tx_hash: string; output_index: number; amount: Array<{ unit: string; quantity: string }> }>;
if (!Array.isArray(utxos) || utxos.length === 0) {
    console.log(`no UTxO at ${wallet.address} — drip not mined yet; keys ready, rerun after the drip lands`);
    process.exit(0);
}
const u = utxos
    .map((x) => ({ ...x, lovelace: BigInt(x.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0") }))
    .sort((a, b) => Number(b.lovelace - a.lovelace))[0]!;
const txHash = Uint8Array.from(Buffer.from(u.tx_hash, "hex"));
const index = u.output_index;
const utxoRef = `${u.tx_hash}:${u.output_index}`;
console.log("input:", utxoRef, "lovelace", u.lovelace.toString());

const walletInputs = {
    payment: { seed: Uint8Array.from(Buffer.from(wallet.payment.seed, "hex")), vkeyObj: Uint8Array.from(Buffer.from(wallet.payment.vkeyObject, "hex")) },
    stake: { seed: Uint8Array.from(Buffer.from(wallet.stake.seed, "hex")), vkeyObj: Uint8Array.from(Buffer.from(wallet.stake.vkeyObject, "hex")) },
    addressBytes: bech32Decode(wallet.address).bytes,
};
if (bech32Decode(wallet.address).hrp !== "addr_test") throw new Error("wallet address is not addr_test");

const tx = buildPqPoolRegistrationTx({
    pool: { cold, vrfVkeyObj },
    wallet: walletInputs,
    input: { txHash, index, lovelace: u.lovelace },
});
mkdirSync(join(ROOT, "logs"), { recursive: true });
const txHex = toHex(tx.txBytes);
const mempoolHex = toHex(tx.mempoolBytes);
writeFileSync(join(ROOT, "logs/qd-pool-reg.hex"), txHex + "\n");
writeFileSync(join(ROOT, "logs/qd-pool-reg.mempool.hex"), mempoolHex + "\n");
writeFileSync(join(ROOT, "logs/qd-pool-reg.json"), JSON.stringify({ poolId, poolHash: toHex(poolHash), txId: toHex(tx.txId), input: utxoRef, fee: "1000000", changeLovelace: tx.changeLovelace.toString(), size: tx.txBytes.length }, null, 1));
console.log("tx id:", toHex(tx.txId), "size", tx.txBytes.length, "change", tx.changeLovelace.toString(), "-> logs/qd-pool-reg.hex");

if (args.includes("--submit")) {
    const r = await fetch(`${API}/tx/submit`, { method: "POST", headers: { "content-type": "text/plain" }, body: mempoolHex });
    console.log("submit:", r.status, await r.text());
}
