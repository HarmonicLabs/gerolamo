import { describe, expect, test } from "bun:test";
import { strictDatumError } from "./strictDatum";

// Adsam's report transactions: the two malformed datum encodings plutus-core refuses and the two
// controls cardano-node accepts.
const TRIGGER_WIDE_TAG = "84a300d90102818258206c1838b4090a3cb7a667f2651b1e8c3d816d4c1d29133d56b23966a684092513181b0182a300581d60767ba196a72b73dcbd10eee3df2890ceeb69aa25b0019c5c32599fe1011a000dbeb6028201d81844d802410182581d60767ba196a72b73dcbd10eee3df2890ceeb69aa25b0019c5c32599fe11a000cf58a021a0002893da100d9010281825820adbccd3e446f4c6fc9d5b1bb4016f68b05ffd71e25683196f1667a91f29cf2f8584068f63a8169fd72836ec63916ca778f09a08fe777a6cf3b0d11548cb4a6a8a38686058fc92a3dc32f5d3a6a340108470e91e80e3d4ce438a05c97bbdee8086502f5f6";
const CONTROL_ONE_BYTE_TAG = "84a300d90102818258208e6d8e088de08f829765869f86d8be52c9d784cea710a39aa123f980c1646b540a0182a300581d60767ba196a72b73dcbd10eee3df2890ceeb69aa25b0019c5c32599fe1011a000dade0028201d81843c2410182581d60767ba196a72b73dcbd10eee3df2890ceeb69aa25b0019c5c32599fe11a000cf5b6021a000288e5a100d9010281825820adbccd3e446f4c6fc9d5b1bb4016f68b05ffd71e25683196f1667a91f29cf2f858400be92fcdcef02edfa645785854676ab694919a24c48b040841e9a6b763c8314ef4edae7b965c3e5c4d210f81aa267de2de81261855424549df8154f459c4070df5f6";
const TRIGGER_NESTED_INDEF = "84a300d90102818258206c1838b4090a3cb7a667f2651b1e8c3d816d4c1d29133d56b23966a684092513181e0182a300581d60767ba196a72b73dcbd10eee3df2890ceeb69aa25b0019c5c32599fe1011a000dbeb6028201d818445f5fffff82581d60767ba196a72b73dcbd10eee3df2890ceeb69aa25b0019c5c32599fe11a000cf58a021a0002893da100d9010281825820adbccd3e446f4c6fc9d5b1bb4016f68b05ffd71e25683196f1667a91f29cf2f858403b44a22cafd64b4cafb91f404f35997b258fc29fa364192b22c62ec83be878bca95076a9ce18626530ba02fb6e989bef77713acb6ea93af174275ac101109204f5f6";
const CONTROL_DEFINITE_CHUNK = "84a300d901028182582019a28416cc2545e73abdc7232e188a303a1f1ad77e33b48ddc8ae7cb9b63862c18220182a300581d60767ba196a72b73dcbd10eee3df2890ceeb69aa25b0019c5c32599fe1011a000dade0028201d818435f40ff82581d60767ba196a72b73dcbd10eee3df2890ceeb69aa25b0019c5c32599fe11a000cf58a021a00028911a100d9010281825820adbccd3e446f4c6fc9d5b1bb4016f68b05ffd71e25683196f1667a91f29cf2f85840522555b7c7dd131a3b0b746fcdf34c6b099dacf7ee735a26e65cb52f581a122075402acb8153b8dceeb648fa1ece263a3afff4c770f1abcb4312d4cf5e5c2909f5f6";

describe("strictDatumError", () => {
    test("rejects a tag 2 with the wide 8-bit head (d8 02)", () => {
        expect(strictDatumError(Uint8Array.from(Buffer.from(TRIGGER_WIDE_TAG, "hex")))).toContain("wide head");
    });
    test("accepts the control with the one-byte tag head (c2)", () => {
        expect(strictDatumError(Uint8Array.from(Buffer.from(CONTROL_ONE_BYTE_TAG, "hex")))).toBeNull();
    });
    test("rejects an indefinite byte string with a nested indefinite chunk (5f 5f ff ff)", () => {
        expect(strictDatumError(Uint8Array.from(Buffer.from(TRIGGER_NESTED_INDEF, "hex")))).toContain("nested indefinite");
    });
    test("accepts the control with a definite chunk (5f 40 ff)", () => {
        expect(strictDatumError(Uint8Array.from(Buffer.from(CONTROL_DEFINITE_CHUNK, "hex")))).toBeNull();
    });
    test("is structural: d8 02 bytes inside a byte string payload are data, not a tag", () => {
        // 58 02 d8 02 = definite byte string of length 2 holding the bytes d8 02
        expect(strictDatumError(Uint8Array.from([0x58, 0x02, 0xd8, 0x02]))).toBeNull();
    });
    test("the same wide-head pattern inside a #6.24 payload is caught (inline datum)", () => {
        // 82 d8 18 58 03 d8 02 41  -> tag 24 (wide? no: d8 18 is tag 24 wide) ; build proper: tag 24 one-byte
        // d8 18 = tag 24 with the 8-bit argument (24 > 23, legal for tag 24); payload = d8 02 41 01? use c2 41 01? no:
        // payload bytes: d8 02 41 01 (tag2 wide over bytes 01) -> inside the tag 24 bytes
        const inner = Buffer.from("d8024101", "hex");
        const outer = Buffer.concat([Buffer.from([0xd8, 0x18, 0x58, inner.length]), inner]);
        expect(strictDatumError(Uint8Array.from(outer))).toContain("wide head");
    });

    test("audit slice 5 regression: an indefinite map before a wide-head inline datum does not bypass the scan", () => {
        // 82 bf ... ff = definite array holding an indefinite map; d8 18 44 d8 02 41 01 = tag 24 inline datum with a wide-head tag 2
        expect(strictDatumError(Uint8Array.from(Buffer.from("82bf008101ffd81844d8024101", "hex")))).toContain("wide head");
    });
});
