/**
 * Compiled Plutus V2 scripts for the preprod e2e (fixtures, built with @harmoniclabs/uplc 2.0.7):
 * always-succeeds = (lam a (lam b (lam c (con unit ())))) ; always-fails = (lam a (lam b (lam c (error))))
 * script bytes = flat encoding (program 1.0.0); hash = blake2b_224(0x02 || bytes), lang tag 2 = PlutusV2.
 */
export const PLUTUS_V2_ALWAYS_SUCCEEDS = {
    scriptHex: "010000222499",
    hash: "bb77e0f2b2dc5bc30e3fb8ae4a3be84d15ca482b13c0aaa6d39852af",
} as const;
export const PLUTUS_V2_ALWAYS_FAILS = {
    scriptHex: "010000222601",
    hash: "735e58804eeeeaf9060254c4c4ab89ab27241c3990d6cadd39b4052d",
} as const;
