/**
 * PQ block producer (D5): the post-quantum counterpart of `BlockProducer`.
 * Keys are Bursa PQ envelopes; leadership is decided lazily per slot with the
 * LaV-128-FS VRF (one proof per slot, no epoch precompute), and forged headers
 * use the compact opcert-reuse form when the genesis gate says so.
 */
import { readFileSync, writeFileSync, existsSync, renameSync } from "node:fs";
import { blake2b_224, blake2b_256 } from "@harmoniclabs/crypto";
import { settings } from "../config/settings";
import { logger } from "../utils/logger";
import { epochForSlot, epochLengthSlots, type EpochNetwork } from "../utils/epochFromSlotCalculations";
import { praosVrfInput } from "../consensus/vrfInputs";
import { isSlotLeader } from "../consensus/rules/leaderMath";
import { pqLeaderValue } from "../pq/headerVerify";
import { pqCheckOpcert, pqKesScheme, type PqOpcertFields } from "../pq/opcert";
import { lav128fs } from "../pq/schemes/lav";
import type { PQConfig } from "../pq/config";
import {
    loadPqColdVerificationKey, loadPqVrfSigningKey, loadPqKesSeed, readPqOperationalCert,
} from "./keystorePq";
import { forgePqBlock } from "./forgePq";
import { kesPeriodOfSlot } from "./keystore";
import { assembleBody, splitTx, type TxParts } from "./bodyAssembly";
import { parseDijkstraMempoolTx } from "../mempool/mempoolTx";
import { EMPTY_BODY, type BodySegments } from "./forge";
import { decideForge, SlotTicker, slotAt, slotStartMs } from "./slotClock";
import type {
    ProducerKeysConfig, ProducerNode, ProducerStats, LeaderSlotReport, LeaderSlotOutcome, CredentialReload, KesHealth,
} from "./BlockProducer";
import { kesHealthOf } from "./BlockProducer";

const hex = (b: Uint8Array): string => Buffer.from(b).toString("hex");

export class PqBlockProducer {
    readonly poolId: string;
    readonly vrfKeyHash: string;
    readonly kesSource = "file" as const;
    private readonly vrfSeed: Uint8Array;
    private readonly kesSeed: Uint8Array;
    private readonly vrfVkeyObj: Uint8Array;
    private opcert: { cert: PqOpcertFields; coldVkey: Uint8Array };
    private readonly gate: PQConfig;
    private introduced = false;
    private ticker: SlotTicker | null = null;
    private lastForgedSlot: bigint | null = null;
    private signedSlot: bigint | null = null;
    private forged = 0;
    private lastError: string | null = null;
    private forging = false;
    private lastOutcome: { slot: string; outcome: LeaderSlotOutcome; hash: string | null; note: string | null } | null = null;
    private credentialsAt = new Date().toISOString();

    constructor(private readonly cfg: ProducerKeysConfig, private readonly node: ProducerNode, gate: PQConfig) {
        if (!gate.enabled || !gate.vrfSeed || gate.kesAlgId == null) throw new Error("PqBlockProducer: PQ gate not enabled");
        this.gate = gate;
        const cold = loadPqColdVerificationKey(cfg.coldVkeyFile);
        this.poolId = hex(blake2b_224(cold));
        const vrf = loadPqVrfSigningKey(cfg.vrfSkeyFile, undefined, gate.vrfSeed);
        this.vrfSeed = vrf.seed;
        this.vrfVkeyObj = vrf.vkeyObj;
        this.vrfKeyHash = hex(blake2b_256(vrf.vkeyObj));
        this.kesSeed = loadPqKesSeed(cfg.kesSkeyFile!);
        this.opcert = readPqOperationalCert(cfg.opcertFile!);
        this.credentialsAt = new Date((node.now ?? Date.now)()).toISOString();
        this.lastForgedSlot = this.readState();
    }

    async start(): Promise<void> {
        const now = (this.node.now ?? Date.now)();
        this.checkKeys(slotAt(now, this.node.network), await this.node.lastOnChainOpcertCounter(this.poolId));
        logger.info(`PQ block producer: pool ${this.poolId.slice(0, 16)}…, VRF ${this.vrfKeyHash.slice(0, 16)}…, opcert counter ${this.opcert.cert.counter} period ${this.opcert.cert.kesPeriod}${this.cfg.dryRun ? " (dry run: no forging)" : ""}`);
        this.ticker = new SlotTicker({ network: this.node.network, now: this.node.now }, (s, nowMs) => { void this.onSlot(s, nowMs); });
        this.ticker.start();
    }

    stop(): void {
        this.ticker?.stop();
        this.ticker = null;
    }

    private checkKeys(slot: bigint, chainCounter: bigint | null): void {
        const currentKesPeriod = kesPeriodOfSlot(slot, BigInt(this.node.genesis.slotsPerKESPeriod));
        const kesVkey = pqKesScheme(this.gate).publicKey(this.kesSeed);
        const check = pqCheckOpcert(this.opcert.cert, {
            currentKesPeriod,
            maxKesEvolutions: BigInt(this.node.genesis.maxKESEvolutions),
            lastOnChainCounter: chainCounter,
            kesVkey,
        });
        if (!check.ok) throw new Error(`PQ operational certificate rejected: ${check.reason}`);
    }

    async reloadCredentials(): Promise<CredentialReload> {
        try {
            const cold = loadPqColdVerificationKey(this.cfg.coldVkeyFile);
            if (hex(blake2b_224(cold)) !== this.poolId) throw new Error("operational certificate was issued by a different cold key");
            const opcert = readPqOperationalCert(this.cfg.opcertFile!);
            const kesSeed = loadPqKesSeed(this.cfg.kesSkeyFile!);
            const slot = slotAt((this.node.now ?? Date.now)(), this.node.network);
            const chainCounter = await this.node.lastOnChainOpcertCounter(this.poolId);
            const kesVkey = pqKesScheme(this.gate).publicKey(kesSeed);
            const check = pqCheckOpcert(opcert.cert, {
                currentKesPeriod: kesPeriodOfSlot(slot, BigInt(this.node.genesis.slotsPerKESPeriod)),
                maxKesEvolutions: BigInt(this.node.genesis.maxKESEvolutions),
                lastOnChainCounter: chainCounter,
                kesVkey,
            });
            if (!check.ok) return { ok: false, reason: check.reason, kind: "invalid-opcert" };
            const changed = opcert.cert.counter !== this.opcert.cert.counter || opcert.cert.kesPeriod !== this.opcert.cert.kesPeriod || hex(opcert.cert.kesVkey) !== hex(this.opcert.cert.kesVkey);
            this.opcert = opcert;
            this.credentialsAt = new Date().toISOString();
            if (changed) this.introduced = false;
            return { ok: true, counter: opcert.cert.counter, kesPeriod: opcert.cert.kesPeriod, evolution: check.evolution };
        } catch (err) {
            return { ok: false, reason: (err as Error)?.message ?? String(err), kind: "other" };
        }
    }

    private async onSlot(slot: bigint, nowMs: number): Promise<void> {
        if (this.forging) return;
        const epoch = Number(epochForSlot(slot, this.node.network));
        const nonceHex = await this.node.nonceFor(epoch);
        if (!nonceHex) return;
        const sigma = await this.node.sigmaFor(epoch, this.poolId);
        if (!sigma || sigma.num === 0n || sigma.den <= 0n) return;
        this.lastSigma.set(epoch, sigma);
        // PQ leadership is decided per slot: one LaV proof, no epoch-wide precompute.
        const proof = lav128fs.prove(this.gate.vrfSeed!, this.vrfSeed, praosVrfInput(slot, Uint8Array.from(Buffer.from(nonceHex, "hex"))));
        if (!isSlotLeader(pqLeaderValue(proof.output), sigma, this.node.genesis.activeSlotsCoeff)) return;
        const tip = await this.node.tip();
        if (!tip) { this.lastOutcome = { slot: slot.toString(), outcome: "missed", hash: null, note: "no chain tip" }; return; }
        const verdict = decideForge(slot, nowMs, {
            leaderSlots: new Set([slot.toString()]),
            tip: { slot: tip.slot, blockNumber: tip.blockNumber, hash: Uint8Array.from(Buffer.from(tip.hashHex, "hex")) },
            lastForgedSlot: this.lastForgedSlot,
            maxTipLagSlots: BigInt(settings().forgeTipLagSlots ?? 600),
        }, { network: this.node.network });
        if (!verdict.forge) { this.lastOutcome = { slot: slot.toString(), outcome: "missed", hash: null, note: verdict.reason }; this.lastError = verdict.reason; return; }
        if (this.cfg.dryRun) {
            this.lastOutcome = { slot: slot.toString(), outcome: "missed", hash: null, note: "dry run" };
            logger.info(`PQ block producer (dry run): would forge slot ${slot} as block ${verdict.blockNumber}`);
            return;
        }
        this.forging = true;
        try {
            let body: BodySegments = EMPTY_BODY;
            let included: TxParts[] = [];
            const candidates = this.node.mempoolSnapshot ? await this.node.mempoolSnapshot(slot) : await this.node.mempoolTxs();
            if (candidates.length) {
                const parsed: TxParts[] = [];
                const validated = !!this.node.mempoolSnapshot;
                for (const t of candidates) {
                    try {
                        let bytes = t.bytes, hash = t.hash;
                        if (!validated && this.node.era >= 8) {
                            const p = parseDijkstraMempoolTx(bytes);
                            bytes = p.blockBytes; hash = p.blockTxIdBytes;
                        }
                        parsed.push(splitTx(hash, bytes, this.node.era));
                    } catch { /* malformed: skipped */ }
                }
                const maxBody = await this.node.maxBlockBodySize(epoch);
                const a = assembleBody(parsed, maxBody);
                if (a.included.length) { body = a.segments; included = a.included; }
            }
            const protocolVersion = this.cfg.headerProtocolVersion ?? await this.node.protocolVersion(epoch);
            const attempt = (bodySegments: BodySegments): { bytes: Uint8Array; hash: string } => {
                const forged = forgePqBlock({
                    blockNumber: verdict.blockNumber,
                    slot,
                    prevHash: verdict.prevHash!,
                    nonce: Uint8Array.from(Buffer.from(nonceHex, "hex")),
                    cfg: this.gate as Pick<PQConfig, "vrfSeed" | "kesAlgId"> & { opcertReuse?: boolean },
                    vrfKeySeed: this.vrfSeed,
                    introduce: !this.introduced,
                    kesSeed: this.kesSeed,
                    opcert: this.opcert.cert,
                    protocolVersion,
                    slotsPerKESPeriod: BigInt(this.node.genesis.slotsPerKESPeriod),
                    body: bodySegments,
                });
                return { bytes: forged.blockFetchBytes, hash: hex(forged.headerHash) };
            };
            this.signedSlot = slot;
            this.writeState(this.lastForgedSlot);
            let got: { bytes: Uint8Array; hash: string };
            try {
                got = attempt(body);
                await this.node.adopt(got.bytes);
            } catch (err) {
                logger.warn(`PQ block producer: forge/adopt at slot ${slot} failed (${(err as Error)?.message ?? err}); trying empty body`);
                got = attempt(EMPTY_BODY);
                await this.node.adopt(got.bytes);
                included = [];
            }
            this.introduced = true;
            this.lastForgedSlot = slot;
            this.forged++;
            this.writeState(slot);
            this.lastOutcome = { slot: slot.toString(), outcome: "adopted", hash: got.hash, note: `block ${verdict.blockNumber}, ${included.length} tx` };
            const evict = included.map((t) => t.hash);
            if (evict.length) await this.node.dropFromMempool(evict).catch(() => undefined);
            logger.info(`PQ block producer: forged block ${verdict.blockNumber} at slot ${slot} (${included.length} tx, ${got.bytes.length} bytes) hash ${got.hash.slice(0, 16)}…`);
        } catch (err) {
            this.lastError = `slot ${slot}: ${(err as Error)?.message ?? err}`;
            this.lastOutcome = { slot: slot.toString(), outcome: "invalid", hash: null, note: this.lastError };
            logger.error(`PQ block producer: ${this.lastError}`);
        } finally {
            this.forging = false;
        }
    }

    stats(): ProducerStats {
        const now = (this.node.now ?? Date.now)();
        const cur = slotAt(now, this.node.network);
        const net = this.node.network;
        const spk = BigInt(this.node.genesis.slotsPerKESPeriod);
        const maxEvo = this.node.genesis.maxKESEvolutions;
        const period = kesPeriodOfSlot(cur, spk);
        const oc = this.opcert.cert;
        const evolution = Number(period - oc.kesPeriod);
        const expiresSlot = (oc.kesPeriod + BigInt(maxEvo)) * spk;
        const epoch = Number(epochForSlot(cur, net));
        const sigma = this.lastSigma.get(epoch);
        const ideal = sigma && sigma.den > 0n ? (Number(sigma.num) / Number(sigma.den)) * this.node.genesis.activeSlotsCoeff * Number(epochLengthSlots(epoch, net)) : null;
        const health: KesHealth = kesHealthOf(evolution, maxEvo);
        const outcome = this.lastOutcome?.slot === cur.toString() ? this.lastOutcome : null;
        const reports: LeaderSlotReport[] = this.lastOutcome ? [{ slot: this.lastOutcome.slot, time: new Date(slotStartMs(BigInt(this.lastOutcome.slot), net)).toISOString(), epoch: Number(epochForSlot(BigInt(this.lastOutcome.slot), net)), outcome: this.lastOutcome.outcome, hash: this.lastOutcome.hash, note: this.lastOutcome.note }] : [];
        const count = (k: LeaderSlotOutcome) => reports.filter((r) => r.outcome === k).length;
        return {
            poolId: this.poolId,
            vrfKeyHash: this.vrfKeyHash,
            opcert: { counter: oc.counter.toString(), kesPeriod: oc.kesPeriod.toString(), chainCounter: null },
            kesEvolution: evolution,
            kes: { period: period.toString(), evolution, remaining: Math.max(0, maxEvo - evolution), maxEvolutions: maxEvo, expiresAt: new Date(slotStartMs(expiresSlot, net)).toISOString(), expiresSlot: expiresSlot.toString(), health, counter: "unknown" },
            credentials: { source: this.kesSource, installed: true, lastUpdate: this.credentialsAt, agent: null },
            signedSlot: this.signedSlot?.toString() ?? null,
            missedLeaderChecks: this.ticker?.missedSlots ?? 0,
            scheduling: false,
            carriers: this.node.carriers?.() ?? null,
            scheduledEpochs: [epoch],
            leaderSlotsKnown: this.lastOutcome ? 1 : 0,
            nextLeaderSlot: null,
            leaderSlots: reports,
            epochStats: { epoch, leader: reports.length, ideal: ideal == null ? null : Math.round(ideal * 100) / 100, luck: ideal ? Math.round((reports.length / ideal) * 1000) / 10 : null, adopted: count("adopted") + count("confirmed"), confirmed: count("confirmed"), invalid: count("invalid"), missed: count("missed"), ghosted: count("ghosted"), stolen: count("stolen") },
            forged: this.forged,
            lastForgedSlot: this.lastForgedSlot?.toString() ?? null,
            lastError: this.lastError,
            dryRun: !!this.cfg.dryRun,
        };
    }

    private readonly lastSigma = new Map<number, { num: bigint; den: bigint }>();

    private readState(): bigint | null {
        const f = this.cfg.stateFile;
        if (!f || !existsSync(f)) return null;
        try {
            const j = JSON.parse(readFileSync(f, "utf8")) as { lastForgedSlot?: string };
            return j.lastForgedSlot != null ? BigInt(j.lastForgedSlot) : null;
        } catch { return null; }
    }

    private writeState(slot: bigint | null): boolean {
        const f = this.cfg.stateFile;
        if (!f) return true;
        try {
            const tmp = f + ".tmp";
            writeFileSync(tmp, JSON.stringify({ lastForgedSlot: slot?.toString() ?? null, introduced: this.introduced }));
            renameSync(tmp, f);
            return true;
        } catch { return false; }
    }
}

void 0;
