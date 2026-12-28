/**
 * Compiled Plutus V2 scripts for the preprod e2e (fixtures, built with @harmoniclabs/uplc 2.0.7):
 * always-succeeds = (lam a (lam b (lam c (con unit ())))) ; always-fails = (lam a (lam b (lam c (error))))
 * script bytes = flat encoding (program 1.0.0); hash = blake2b_224(0x02 || bytes), lang tag 2 = PlutusV2.
 */
export const PLUTUS_V2_ALWAYS_SUCCEEDS = {
    scriptHex: "010000222499",
    hash: "bb77e0f2b2dc5bc30e3fb8ae4a3be84d15ca482b13c0aaa6d39852af",
    /** CBOR bytestring of the flat program - the witness content the ledger hashes (double-CBOR). */
    cborHex: "46010000222499",
    /** blake2b_224(0x02 || cborHex bytes): the script credential of a script-locked address. */
    addressHash: "52c6af0c9b744b4eecce838538a52ceb155038b3de68e2bb2fa8fc37",
} as const;
export const PLUTUS_V2_ALWAYS_FAILS = {
    scriptHex: "010000222601",
    hash: "735e58804eeeeaf9060254c4c4ab89ab27241c3990d6cadd39b4052d",
    cborHex: "46010000222601",
    addressHash: "51936f3c98a04b6609aa9b5c832ba1182cf43a58e534fcc05db09d69",
} as const;
