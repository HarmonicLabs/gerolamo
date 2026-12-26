/**
 * Build the internal PQ devnet bundle (`src/config/devnet-pq/`) and its pool keys
 * (default `.live/devnet-pq/keys`): magic 42, Dijkstra from epoch 0, `pqCrypto`
 * gate with hashed-compact Sum6 KES + opcert reuse, one genesis pool = our PQ pool.
 * Deterministic test seeds so regenerating gives the same keys/genesis.
 */
import { mkdirSync, readFileSync, writeFileSync, copyFileSync } from "node:fs";
import { join } from "node:path";
import { blake2b_224, blake2b_256 } from "@harmoniclabs/crypto";
import { generatePqPoolKeys, writePqPoolKeys } from "../src/pool/keystorePq";
import { LOCAL_ALG_ID } from "../src/pq/alg";

const ROOT = join(import.meta.dir, "..");
const OUT = join(ROOT, "src/config/devnet-pq");
const KEYS = join(ROOT, ".live/devnet-pq/keys");
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const utf8 = (s: string) => new Uint8Array(Buffer.from(s, "utf8"));
const seedOf = (label: string) => new Uint8Array(blake2b_256(utf8(label)));

const vrfParamsSeed = seedOf("gerolamo-devnet-pq-vrf-params-2026");
const keys = generatePqPoolKeys(vrfParamsSeed, {
    coldSeed: seedOf("gerolamo-devnet-pq-cold"),
    vrfSeed: seedOf("gerolamo-devnet-pq-vrf-key"),
    kesSeed: seedOf("gerolamo-devnet-pq-kes"),
});
mkdirSync(OUT, { recursive: true });
mkdirSync(KEYS, { recursive: true });
writePqPoolKeys(KEYS, keys);

const poolHash = hex(new Uint8Array(blake2b_224(keys.cold.vkeyObj)));
const vrfHash = hex(new Uint8Array(blake2b_256(keys.vrfVkeyObj)));
const base = JSON.parse(readFileSync(join(ROOT, "src/config/devnet/shelley-genesis.json"), "utf8"));
const stakeKey = Object.keys(base.staking.stake)[0];
const pp = {
    ...base.protocolParams,
    maxBlockBodySize: 262144,
    maxBlockHeaderSize: 49152,
    maxTxSize: 65536,
    protocolVersion: { major: 12, minor: 0 },
};
const genesis = {
    ...base,
    activeSlotsCoeff: 0.1,
    epochLength: 20000,
    protocolParams: pp,
    systemStart: new Date(Math.floor((Date.now() - 120_000) / 1000) * 1000).toISOString().replace(/\.\d+Z$/, "Z"),
    pqCrypto: {
        enabled: true,
        kes: "hashed-compact-sum6-fn-dsa-512",
        opcertReuse: true,
        vrfParamsSeed: hex(vrfParamsSeed),
    },
    staking: {
        pools: {
            [poolHash]: {
                cost: 0,
                margin: 0,
                metadata: null,
                owners: [],
                pledge: 0,
                publicKey: poolHash,
                relays: [],
                rewardAccount: { credential: { "key hash": stakeKey }, network: "Testnet" },
                vrf: vrfHash,
            },
        },
        stake: { [stakeKey]: poolHash },
    },
};
const gBytes = Buffer.from(JSON.stringify(genesis, null, 2) + "\n");
const gHash = hex(blake2b_256(gBytes));
writeFileSync(join(OUT, "shelley-genesis.json"), gBytes);

for (const f of ["byron-genesis.json", "alonzo-genesis.json", "conway-genesis.json", "dijkstra-genesis.json", "topology.json"]) {
    copyFileSync(join(ROOT, "src/config/devnet", f), join(OUT, f));
}
const bob = readFileSync(join(OUT, "byron-genesis.json"));
const aob = readFileSync(join(OUT, "alonzo-genesis.json"));
const cob = readFileSync(join(OUT, "conway-genesis.json"));
const dob = readFileSync(join(OUT, "dijkstra-genesis.json"));
const byronHash = hex(blake2b_256(bob));
const alonzoHash = hex(blake2b_256(aob));
const conwayHash = hex(blake2b_256(cob));
const dijkstraHash = hex(blake2b_256(dob));

const nodeCfg = {
    Protocol: "Cardano",
    ByronGenesisFile: "byron-genesis.json",
    ByronGenesisHash: byronHash,
    ShelleyGenesisFile: "shelley-genesis.json",
    ShelleyGenesisHash: gHash,
    AlonzoGenesisFile: "alonzo-genesis.json",
    AlonzoGenesisHash: alonzoHash,
    ConwayGenesisFile: "conway-genesis.json",
    ConwayGenesisHash: conwayHash,
    DijkstraGenesisFile: "dijkstra-genesis.json",
    DijkstraGenesisHash: dijkstraHash,
    ApplicationName: "cardano-sl",
    ApplicationVersion: 1,
    MaxKnownMajorProtocolVersion: 12,
    "LastKnownBlockVersion-Alt": 0,
    "LastKnownBlockVersion-Major": 12,
    "LastKnownBlockVersion-Minor": 0,
    TestShelleyHardForkAtEpoch: 0,
    TestAllegraHardForkAtEpoch: 0,
    TestMaryHardForkAtEpoch: 0,
    TestAlonzoHardForkAtEpoch: 0,
    TestBabbageHardForkAtEpoch: 0,
    TestConwayHardForkAtEpoch: 0,
    TestDijkstraHardForkAtEpoch: 0,
    ExperimentalHardForksEnabled: true,
    ExperimentalProtocolsEnabled: true,
    RequiresNetworkMagic: "RequiresMagic",
    minSeverity: "Info",
    defaultBackends: ["KatipBK"],
    defaultScribes: [["StdoutSK", "stdout"]],
    setupBackends: ["KatipBK"],
    setupScribes: [{ scFormat: "ScJson", scKind: "StdoutSK", scName: "stdout", scRotation: null }],
    TurnOnLogMetrics: true,
    TurnOnLogging: true,
    TracingVerbosity: "NormalVerbosity",
};
writeFileSync(join(OUT, "node-config.json"), JSON.stringify(nodeCfg, null, 2) + "\n");

const topo = { localRoots: [], publicRoots: [], bootstrapPeers: [], useLedgerAfterSlot: -1 };
writeFileSync(join(OUT, "topology.json"), JSON.stringify(topo, null, 2) + "\n");

const config = {
    network: "testnet",
    networkMagic: 42,
    role: "relay",
    byronGenesisFile: "./src/config/devnet-pq/byron-genesis.json",
    shelleyGenesisFile: "./src/config/devnet-pq/shelley-genesis.json",
    alonzoGenesisFile: "./src/config/devnet-pq/alonzo-genesis.json",
    conwayGenesisFile: "./src/config/devnet-pq/conway-genesis.json",
    cardanoNodeConfigFile: "./src/config/devnet-pq/node-config.json",
    byronGenesisHash: byronHash,
    shelleyGenesisHash: gHash,
    alonzoGenesisHash: alonzoHash,
    conwayGenesisHash: conwayHash,
    topologyFile: "./src/config/devnet-pq/topology.json",
    syncFromTip: false,
    syncFromGenesis: true,
    ledgerStore: "lmdb",
    ledgerSqlWrites: false,
    logLevel: "info",
    dbPath: "./.live/devnet-pq/relay.db",
    port: 3030,
    unixSocket: false,
    n2c: { enabled: true, socketPath: "./.live/devnet-pq/node.socket" },
    n2n: { enabled: true, host: "0.0.0.0", port: 3001, maxConnections: 64, maxRangeBlocks: 256, handshakeTimeoutMs: 10000, idleTimeoutMs: 120000 },
    logs: { logToFile: false, logToConsole: true, logDirectory: "./.live/devnet-pq/logs" },
    tuiEnabled: false,
    snapshot: { enable: false, source: "blockfrost" },
    peerGovernor: { enabled: false },
    ExperimentalHardForksEnabled: true,
    experimentalHardForksEnabled: true,
    genesisBlockHash: byronHash,
    forgeTipLagSlots: 200000,
};
writeFileSync(join(OUT, "config.json"), JSON.stringify(config, null, 2) + "\n");

console.log(JSON.stringify({ poolHash, vrfHash, kesAlg: LOCAL_ALG_ID.HASHED_COMPACT_SUM6KES_FN_DSA_512, shelleyGenesisHash: gHash, keys: KEYS }, null, 2));
