/**
 * PQ block view (Quantum Dingo, D2): decodes a BlockFetch `[8, [header, block_body]]`
 * whose header is the PQ (compact opcert) Dijkstra header and whose transaction
 * witness sets carry CIP-0206 objects. ledger-ts `VKeyWitness` (Hash32 32 B, Signature
 * 64 B) cannot decode those, so the body is decoded here into the shape the ledger
 * rules read from `MultiEraBlock`: `era`, `block.{header, transactions,
 * transactionBodies, transactionWitnessSets, auxiliaryDataSet, invalidTransactions,
 * leiosCertificate, perasCertificate, blockBodyBytes}`.
 *
 * Body decoding is ledger-ts where the fields are classical (tx bodies, aux data,
 * non-vkey witness fields); only the vkey witnesses (witness map key 0) are taken
 * raw as `{vkey: bytes, signature: bytes}` objects.
 */
import { Cbor, CborArray, CborBytes, CborMap, CborSimple, CborTag, CborUInt, LazyCborArray, type CborObj } from "@harmoniclabs/cbor";
import { blake2b_256 } from "@harmoniclabs/crypto";
import { DijkstraAuxiliaryData, DijkstraSubTransactionBody, DijkstraTxBody, DijkstraTxWitnessSet } from "@harmoniclabs/cardano-ledger-ts";
import { decodePqHeader, type PqHeader } from "../pq/header";
import type { PQConfig } from "../pq/config";

export interface PqBlockHeaderView {
    readonly __pq: true;
    readonly body: PqHeader["body"];
    readonly kesSignature: Uint8Array;
    /** exact header-body bytes (KES-signed message). */
    readonly bodyBytes: Uint8Array;
    /** `[body, signature]` bytes = what the header hash / `#6.24` carries. */
    readonly rawHeaderBytes: Uint8Array;
    toCborBytes(): Uint8Array;
    toCbor(): Uint8Array;
    toCborObj(): CborObj;
}

export interface PqBlockView {
    /** marker for the orchestrator (ledger-ts `instanceof MultiEraBlock` does not hold for this view). */
    readonly __pqBlockView: true;
    readonly era: 8;
    readonly block: {
        readonly header: PqBlockHeaderView;
        readonly transactions: any[];
        readonly transactionBodies: any[];
        readonly transactionWitnessSets: any[];
        readonly auxiliaryDataSet: Record<number, any>;
        readonly invalidTransactions: number[];
        readonly leiosCertificate: Uint8Array | null;
        readonly perasCertificate: Uint8Array | null;
        readonly blockBodyBytes: Uint8Array;
        computeBlockBodyHash(): Uint8Array;
    };
}

const isNil = (raw: Uint8Array): boolean => raw.length === 1 && raw[0] === 0xf6;

function setItems(v: CborObj): CborObj[] {
    if (v instanceof CborArray) return v.array;
    if (v instanceof CborTag && Number(v.tag) === 258 && v.data instanceof CborArray) return v.data.array;
    throw new Error("PQ block: witness set entry is not a CBOR set");
}

/** Witness map with key 0 (vkey witnesses) kept as raw object bytes. */
function decodePqWitnessSet(raw: Uint8Array): any {
    const map = Cbor.parse(raw, { keepRef: true });
    if (!(map instanceof CborMap)) throw new Error("PQ block: witness set is not a map");
    let vkeyWitnesses: Array<{ vkey: Uint8Array; signature: Uint8Array }> | undefined;
    const rest: Array<{ k: CborObj; v: CborObj }> = [];
    for (const { k, v } of map.map) {
        if (k instanceof CborUInt && k.num === 0n) {
            vkeyWitnesses = setItems(v).map((item) => {
                if (!(item instanceof CborArray) || item.array.length !== 2) throw new Error("PQ block: vkey witness is not a pair");
                const [vk, sig] = item.array;
                if (!(vk instanceof CborBytes) || !(sig instanceof CborBytes)) throw new Error("PQ block: vkey witness is not bytes");
                return { vkey: vk.bytes, signature: sig.bytes };
            });
        } else rest.push({ k, v });
    }
    const restWs: any = DijkstraTxWitnessSet.fromCborObj(new CborMap(rest));
    // ledger-ts defines the witness-set fields as getter-only (no setter) instance props:
    // copy the decoded rest fields onto a plain object that carries our raw vkey witnesses.
    // phase-2 needs the witness-set bytes as carried; keep the raw slice.
    return { ...restWs, vkeyWitnesses, cborRef: { toBuffer: () => raw } };
}

function rawCborOf(o: CborObj): Uint8Array {
    const ref = (o as any).subCborRef;
    return ref && typeof ref.toBuffer === "function" ? ref.toBuffer() : Cbor.encode(o);
}

/** Nasty transaction (Dijkstra key 23, CIP-118): its witness set key 0 carries PQ objects. */
function decodeNastyTransaction(raw: Uint8Array): any {
    const lazy = Cbor.parseLazy(raw) as LazyCborArray;
    if (!(lazy instanceof LazyCborArray) || lazy.array.length !== 3) {
        throw new Error("PQ block: nasty transaction must be [body, witness_set, auxiliary_data]");
    }
    const [bodyRaw, witsRaw, auxRaw] = lazy.array as [Uint8Array, Uint8Array, Uint8Array];
    const body: any = DijkstraSubTransactionBody.fromCbor(bodyRaw);
    const witnessSet = decodePqWitnessSet(witsRaw);
    const auxObj = Cbor.parse(auxRaw, { keepRef: true });
    const auxiliaryData = auxObj instanceof CborSimple && auxObj.simple === null
        ? null
        : DijkstraAuxiliaryData.fromCborObj(auxObj);
    return { body, witnessSet, auxiliaryData };
}

/** Decode a Dijkstra tx body, taking nasty transactions out before ledger-ts sees their PQ witnesses. */
function decodeDijkstraTxBodyPq(bodyRaw: Uint8Array): any {
    const parsed = Cbor.parse(bodyRaw, { keepRef: true });
    if (!(parsed instanceof CborMap)) throw new Error("PQ block: tx body is not a map");
    const nastyEntry = parsed.map.find(({ k }) => k instanceof CborUInt && k.num === 23n);
    if (!nastyEntry) return DijkstraTxBody.fromCborObj(parsed);
    const nasty = setItems(nastyEntry.v).map((s) => decodeNastyTransaction(rawCborOf(s)));
    const rest = parsed.map.filter(({ k }) => !(k instanceof CborUInt && k.num === 23n));
    // keep the original body bytes as cborRef so body.hash stays the real tx body hash
    const body: any = (DijkstraTxBody as any).fromCborObj(new CborMap(rest), bodyRaw);
    body.subTransactions = nasty;
    return body;
}

function decodeTx(rawTx: Uint8Array): any {
    const lazy = Cbor.parseLazy(rawTx) as LazyCborArray;
    if (lazy.array.length !== 4) throw new Error(`PQ block: block_transaction must have 4 fields, got ${lazy.array.length}`);
    const [bodyRaw, witsRaw, auxRaw, validRaw] = lazy.array as [Uint8Array, Uint8Array, Uint8Array, Uint8Array];
    const body: any = decodeDijkstraTxBodyPq(bodyRaw);
    const witnesses = decodePqWitnessSet(witsRaw);
    const validObj = Cbor.parse(validRaw);
    const isScriptValid = validObj instanceof CborSimple && validObj.simple === true;
    const auxiliaryData = isNil(auxRaw) ? undefined : DijkstraAuxiliaryData.fromCborObj(Cbor.parse(auxRaw, { keepRef: true }));
    return { body, witnesses, isScriptValid, auxiliaryData };
}

/**
 * Decode a PQ Dijkstra block (`[8, [header, block_body]]`) into the rule-facing view.
 * `cfg` names the network's KES scheme (0xF101/0xF102) the header signature must match.
 */
export function decodePqBlockView(blockData: Uint8Array, cfg?: Pick<PQConfig, "kesAlgId">): PqBlockView {
    const outer = Cbor.parseLazy(blockData);
    if (!(outer instanceof LazyCborArray) || outer.array.length !== 2) throw new Error("PQ block: not [era, block]");
    const eraObj = Cbor.parse(outer.array[0]!);
    if (!(eraObj instanceof CborUInt) || eraObj.num !== 8n) throw new Error("PQ block: not Dijkstra era 8");
    const inner = Cbor.parseLazy(outer.array[1]!);
    if (!(inner instanceof LazyCborArray) || inner.array.length !== 2) throw new Error("PQ block: not [header, block_body]");
    const headerRaw = inner.array[0]!;
    const bodyRaw = inner.array[1]!;
    const pq = decodePqHeader(headerRaw, cfg);
    const hdrLazy = Cbor.parseLazy(headerRaw) as LazyCborArray;
    const header: PqBlockHeaderView = {
        __pq: true,
        body: pq.body,
        kesSignature: pq.kesSignature,
        bodyBytes: hdrLazy.array[0]!,
        rawHeaderBytes: headerRaw,
        toCborBytes: () => headerRaw,
        toCbor: () => headerRaw,
        toCborObj: () => Cbor.parse(headerRaw),
    };

    const bodyLazy = Cbor.parseLazy(bodyRaw) as LazyCborArray;
    if (!(bodyLazy instanceof LazyCborArray) || bodyLazy.array.length !== 3) {
        throw new Error("PQ block: block_body must be [transactions, leios_cert, peras_cert]");
    }
    const txsRaw = Cbor.parseLazy(bodyLazy.array[0]!) as LazyCborArray;
    if (!(txsRaw instanceof LazyCborArray)) throw new Error("PQ block: transactions is not an array");
    const transactions = txsRaw.array.map((rawTx) => decodeTx(rawTx as Uint8Array));
    const transactionBodies = transactions.map((t) => t.body);
    const transactionWitnessSets = transactions.map((t) => t.witnesses);
    const invalidTransactions: number[] = [];
    const auxiliaryDataSet: Record<number, any> = {};
    transactions.forEach((t, i) => {
        if (!t.isScriptValid) invalidTransactions.push(i);
        if (t.auxiliaryData != null) auxiliaryDataSet[i] = t.auxiliaryData;
    });
    const leiosCertificate = isNil(bodyLazy.array[1]!) ? null : new Uint8Array(bodyLazy.array[1]!);
    const perasCertificate = isNil(bodyLazy.array[2]!) ? null : new Uint8Array(bodyLazy.array[2]!);

    return {
        __pqBlockView: true,
        era: 8,
        block: {
            header,
            transactions,
            transactionBodies,
            transactionWitnessSets,
            auxiliaryDataSet,
            invalidTransactions,
            leiosCertificate,
            perasCertificate,
            blockBodyBytes: bodyRaw,
            computeBlockBodyHash: () => new Uint8Array(blake2b_256(bodyRaw)),
        },
    };
}
