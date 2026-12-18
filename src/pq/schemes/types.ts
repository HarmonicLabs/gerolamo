export interface SignatureScheme {
  readonly algId: number;
  readonly seedSize: number;
  publicKey(seed: Uint8Array): Uint8Array;
  sign(seed: Uint8Array, msg: Uint8Array): Uint8Array;
  verify(publicKey: Uint8Array, msg: Uint8Array, signature: Uint8Array): boolean;
}

export interface KESLeaf extends SignatureScheme {
  readonly verificationKeySize: number;
  readonly signatureSize: number;
}

export interface KESPrimitive {
  readonly algId: number;
  readonly seedSize: number;
  readonly signatureSize: number;
  publicKey(seed: Uint8Array): Uint8Array;
  sign(seed: Uint8Array, period: number, msg: Uint8Array): Uint8Array;
  verify(root: Uint8Array, period: number, msg: Uint8Array, signature: Uint8Array): boolean;
}
