/**
 * PQ pool onboarding (docs/pq/DEVNET_JOIN_PLAN.md Phase D4): build the
 * stake-registration + pool-registration transaction from a CIP-0206 wallet
 * (ML-DSA-44 payment/stake) and a FN-DSA-512 pool cold key. Wire shape copied
 * from the devnet's own community-pool registration txs: Dijkstra tx
 * `[body, wits, aux, valid]`, outputs as maps `{0: addr, 1: coin}`, witnesses
 * signing `blake2b_256(body CBOR)`, cold-key witness = 901-B FN-DSA object.
 */
import { Cbor, CborArray, CborBytes, CborMap, CborSimple, CborTag, CborUInt } from "@harmoniclabs/cbor";
import { blake2b_224, blake2b_256 } from "@harmoniclabs/crypto";
import { CIP_ALG_ID, LOCAL_ALG_ID, OBJ_KIND } from "../pq/alg";
import { encodeObject } from "../pq/object";
import { mlDsa44 } from "../pq/schemes/ml_dsa";
import { fnDsa512 } from "../pq/schemes/fn_dsa";
import type { PqColdKey } from "../pq/opcert";
import { stakeAddressBytes } from "./operator";

const setOf = (items: unknown[]) => new CborTag(258, new CborArray(items as never[]));

export interface PqWalletKeyPair {
    readonly seed: Uint8Array;
    readonly vkeyObj: Uint8Array;
}

export interface PqWalletInputs {
    readonly payment: PqWalletKeyPair;
    readonly stake: PqWalletKeyPair;
    /** Raw 57-byte base address (`baseAddressBytes(0, payHash, stakeHash)`). */
    readonly addressBytes: Uint8Array;
}

export interface PqPoolRegistrationArgs {
    readonly pool: { readonly cold: PqColdKey; readonly vrfVkeyObj: Uint8Array };
    readonly wallet: PqWalletInputs;
    readonly input: { readonly txHash: Uint8Array; readonly index: number; readonly lovelace: bigint };
    readonly fee?: bigint;
    readonly poolDeposit?: bigint;
    readonly stakeDeposit?: bigint;
    readonly cost?: bigint;
    readonly pledge?: bigint;
    /** true for a re-registration of an existing pool: no stake registration cert and no new deposits. */
    readonly poolUpdate?: boolean;
    readonly margin?: readonly [bigint, bigint];
    readonly relays?: CborArray[];
}

export interface PqPoolIds {
    readonly poolHash: Uint8Array;
    readonly vrfKeyHash: Uint8Array;
    readonly payHash: Uint8Array;
    readonly stakeHash: Uint8Array;
}

export function pqPoolIds(pool: PqPoolRegistrationArgs["pool"], wallet: PqWalletInputs): PqPoolIds {
    return {
        poolHash: new Uint8Array(blake2b_224(pool.cold.vkeyObj)),
        vrfKeyHash: new Uint8Array(blake2b_256(pool.vrfVkeyObj)),
        payHash: new Uint8Array(blake2b_224(wallet.payment.vkeyObj)),
        stakeHash: new Uint8Array(blake2b_224(wallet.stake.vkeyObj)),
    };
}

export interface PqPoolRegistrationTx {
    /** Block-form transaction (`[body, wits, aux, is_valid]`). */
    readonly txBytes: Uint8Array;
    /** Submit/mempool form (`[body, wits, aux]`, Dijkstra `mempool_transaction`). */
    readonly mempoolBytes: Uint8Array;
    readonly txId: Uint8Array;
    readonly bodyBytes: Uint8Array;
    readonly bodyHash: Uint8Array;
    readonly changeLovelace: bigint;
}

export function buildPqPoolRegistrationTx(args: PqPoolRegistrationArgs): PqPoolRegistrationTx {
    const fee = args.fee ?? 1_000_000n;
    const update = args.poolUpdate === true;
    const poolDeposit = update ? 0n : (args.poolDeposit ?? 500_000_000n);
    const stakeDeposit = update ? 0n : (args.stakeDeposit ?? 2_000_000n);
    const cost = args.cost ?? 340_000_000n;
    const pledge = args.pledge ?? 0n;
    const [mNum, mDen] = args.margin ?? [1n, 100n];
    const changeLovelace = args.input.lovelace - poolDeposit - stakeDeposit - fee;
    if (changeLovelace <= 0n) throw new Error("input does not cover pool deposit + stake deposit + fee");
    const ids = pqPoolIds(args.pool, args.wallet);

    const stakeReg = new CborArray([
        new CborUInt(7),
        new CborArray([new CborUInt(0), new CborBytes(ids.stakeHash)]),
        new CborUInt(stakeDeposit),
    ]);
    const margin = new CborTag(30, new CborArray([new CborUInt(mNum), new CborUInt(mDen)]));
    const poolReg = new CborArray([
        new CborUInt(3),
        new CborBytes(ids.poolHash),
        new CborBytes(ids.vrfKeyHash),
        new CborUInt(pledge),
        new CborUInt(cost),
        margin,
        new CborBytes(stakeAddressBytes(0, ids.stakeHash)),
        setOf([new CborBytes(ids.stakeHash)]),
        new CborArray(args.relays ?? []),
        new CborSimple(null), // metadata slot is always present (Dijkstra pool_params must have 9 fields)
    ]);
    const certs = update ? [poolReg] : [stakeReg, poolReg];
    const body = new CborMap([
        { k: new CborUInt(0), v: setOf([new CborArray([new CborBytes(args.input.txHash), new CborUInt(args.input.index)])]) },
        {
            k: new CborUInt(1),
            v: new CborArray([
                new CborMap([
                    { k: new CborUInt(0), v: new CborBytes(args.wallet.addressBytes) },
                    { k: new CborUInt(1), v: new CborUInt(changeLovelace) },
                ]),
            ]),
        },
        { k: new CborUInt(2), v: new CborUInt(fee) },
        { k: new CborUInt(4), v: setOf(certs) },
    ]);
    const bodyBytes = Cbor.encode(body);
    const bodyHash = new Uint8Array(blake2b_256(bodyBytes));

    const witness = (vkeyObj: Uint8Array, sigBody: Uint8Array, algId: number) =>
        new CborArray([new CborBytes(vkeyObj), new CborBytes(encodeObject(algId, OBJ_KIND.SIGNATURE, sigBody))]);
    const witnesses = new CborMap([
        {
            k: new CborUInt(0),
            v: setOf([
                witness(args.wallet.payment.vkeyObj, mlDsa44.sign(args.wallet.payment.seed, bodyHash), CIP_ALG_ID.ML_DSA_44),
                witness(args.wallet.stake.vkeyObj, mlDsa44.sign(args.wallet.stake.seed, bodyHash), CIP_ALG_ID.ML_DSA_44),
                witness(args.pool.cold.vkeyObj, fnDsa512.sign(args.pool.cold.seed, bodyHash), LOCAL_ALG_ID.FN_DSA_512),
            ]),
        },
    ]);
    // Block form: [body, witnesses, auxiliary_data, is_valid]; mempool/submit form drops is_valid.
    const txBytes = Cbor.encode(new CborArray([body, witnesses, new CborSimple(null), new CborSimple(true)]));
    const mempoolBytes = Cbor.encode(new CborArray([body, witnesses, new CborSimple(null)]));
    return { txBytes, mempoolBytes, txId: bodyHash, bodyBytes, bodyHash, changeLovelace };
}
