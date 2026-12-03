import { describe, expect, test } from "bun:test";
import { indexProfileDefaults } from "./settings";

describe("indexProfileDefaults", () => {
    test("tiny forces explorer off and a four-epoch report history", () => {
        expect(indexProfileDefaults("tiny")).toEqual({ explorerWorker: false, ledgerKeepEpochs: 4 });
    });
    test("other profiles keep operator flags", () => {
        for (const p of ["light", "medium", "archive"]) expect(indexProfileDefaults(p)).toEqual({});
    });
    test("unknown profile is a no-op (settings validation owns the error)", () => {
        expect(indexProfileDefaults("nope")).toEqual({});
    });
});
