/**
 * CIP-0206 post-quantum versioned object: algorithm ids, kinds and body bounds.
 * Contract: docs/pq/PLAN.md section 2.1.
 */
export const OBJECT_VERSION = 0x01;
export const OBJECT_HEADER_SIZE = 4;

export const OBJ_KIND = {
    PUBLIC_KEY: 0x01,
    SIGNATURE: 0x02,
    VRF_PROOF: 0x03,
} as const;

export type PqObjectKind = (typeof OBJ_KIND)[keyof typeof OBJ_KIND];

/** Inclusive [min, max] body length in bytes. */
export type BodyBounds = readonly [min: number, max: number];

export interface PqAlgSpec {
    readonly algId: number;
    readonly scheme: string;
    /** Allowed object kinds for this alg and their inclusive body-length bounds. */
    readonly sizes: Readonly<Partial<Record<PqObjectKind, BodyBounds>>>;
}

/** CIP-0206 assigned ids (0x0001-0x0004). */
export const CIP_ALG_ID = {
    ML_DSA_44: 0x0001,
    ML_DSA_65: 0x0002,
    ML_DSA_87: 0x0003,
    SLH_DSA_SHA2_128S: 0x0004,
} as const;

/** Local ids (outside CIP-0206): 0xF0xx / 0xF1xx / 0xF2xx / 0xF3xx. */
export const LOCAL_ALG_ID = {
    FN_DSA_512: 0xf001,
    SUM6KES_FN_DSA_512: 0xf101,
    HASHED_COMPACT_SUM6KES_FN_DSA_512: 0xf102,
    LAV_128_FS: 0xf202,
    FN_DSA_512_VOTE_LIST: 0xf301,
} as const;

export const KES_ALG_IDS: readonly number[] = [
    LOCAL_ALG_ID.SUM6KES_FN_DSA_512,
    LOCAL_ALG_ID.HASHED_COMPACT_SUM6KES_FN_DSA_512,
];

const exact = (n: number): BodyBounds => [n, n];

const specs: PqAlgSpec[] = [
    {
        algId: CIP_ALG_ID.ML_DSA_44,
        scheme: "ML-DSA-44",
        sizes: {
            [OBJ_KIND.PUBLIC_KEY]: exact(1312),
            [OBJ_KIND.SIGNATURE]: exact(2420),
        },
    },
    {
        algId: CIP_ALG_ID.ML_DSA_65,
        scheme: "ML-DSA-65",
        sizes: {
            [OBJ_KIND.PUBLIC_KEY]: exact(1952),
            [OBJ_KIND.SIGNATURE]: exact(3309),
        },
    },
    {
        algId: CIP_ALG_ID.ML_DSA_87,
        scheme: "ML-DSA-87",
        sizes: {
            [OBJ_KIND.PUBLIC_KEY]: exact(2592),
            [OBJ_KIND.SIGNATURE]: exact(4627),
        },
    },
    {
        algId: CIP_ALG_ID.SLH_DSA_SHA2_128S,
        scheme: "SLH-DSA-SHA2-128s",
        sizes: {
            [OBJ_KIND.PUBLIC_KEY]: exact(32),
            [OBJ_KIND.SIGNATURE]: exact(7856),
        },
    },
    {
        algId: LOCAL_ALG_ID.FN_DSA_512,
        scheme: "FN-DSA-512",
        sizes: {
            [OBJ_KIND.PUBLIC_KEY]: exact(897),
            [OBJ_KIND.SIGNATURE]: exact(666),
        },
    },
    {
        algId: LOCAL_ALG_ID.SUM6KES_FN_DSA_512,
        scheme: "Sum6KES-FN-DSA-512",
        sizes: {
            [OBJ_KIND.PUBLIC_KEY]: exact(32),
            [OBJ_KIND.SIGNATURE]: exact(2780),
        },
    },
    {
        algId: LOCAL_ALG_ID.HASHED_COMPACT_SUM6KES_FN_DSA_512,
        scheme: "HashedCompactSum6KES-FN-DSA-512",
        sizes: {
            [OBJ_KIND.PUBLIC_KEY]: exact(32),
            [OBJ_KIND.SIGNATURE]: exact(1755),
        },
    },
    {
        algId: LOCAL_ALG_ID.LAV_128_FS,
        scheme: "LaV-128-FS",
        sizes: {
            [OBJ_KIND.PUBLIC_KEY]: exact(6144),
            [OBJ_KIND.VRF_PROOF]: [1, 24576],
        },
    },
    {
        algId: LOCAL_ALG_ID.FN_DSA_512_VOTE_LIST,
        scheme: "FN-DSA-512-VoteList",
        sizes: {
            [OBJ_KIND.SIGNATURE]: [1, 2 * 1024 * 1024],
        },
    },
];

export const PQ_ALGS: ReadonlyMap<number, PqAlgSpec> = new Map(
    specs.map((s) => [s.algId, s] as const),
);
