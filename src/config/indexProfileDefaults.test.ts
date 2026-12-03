import { describe, expect, test } from "bun:test";
import { indexProfileDefaults } from "./settings";

describe("indexProfileDefaults", () => {
    test("tiny forces explorer off and a four-epoch report history", () => {
        expect(indexProfileDefaults("tiny")).toEqual({ explorerWorker: false, ledgerKeepEpochs: 4 });
    });
    test("light shares the tiny storage defaults", () => {
        expect(indexProfileDefaults("light")).toEqual({ explorerWorker: false, ledgerKeepEpochs: 4 });
    });
    test("medium and archive keep operator flags", () => {
        for (const p of ["medium", "archive"]) expect(indexProfileDefaults(p)).toEqual({});
    });
    test("unknown profile is a no-op (settings validation owns the error)", () => {
        expect(indexProfileDefaults("nope")).toEqual({});
    });
});
