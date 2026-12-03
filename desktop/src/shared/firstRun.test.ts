import { describe, expect, test } from "bun:test";
import {
    DEFAULT_FIRST_RUN_NETWORK,
    FIRST_RUN_NETWORKS,
    defaultFirstRun,
    firstRunNetworkNote,
    isValidPort,
} from "./firstRun";

describe("first run defaults", () => {
    test("defaults to preprod on port 3030", () => {
        expect(defaultFirstRun()).toEqual({ network: "preprod", port: 3030 });
        expect(DEFAULT_FIRST_RUN_NETWORK).toBe("preprod");
    });

    test("offers preprod, preview and mainnet with notes", () => {
        expect(FIRST_RUN_NETWORKS.map((n) => n.id)).toEqual(["preprod", "preview", "mainnet"]);
        for (const n of FIRST_RUN_NETWORKS) expect(firstRunNetworkNote(n.id).length).toBeGreaterThan(10);
    });

    test("port validation", () => {
        expect(isValidPort(3030)).toBe(true);
        expect(isValidPort(1)).toBe(true);
        expect(isValidPort(65535)).toBe(true);
        expect(isValidPort(0)).toBe(false);
        expect(isValidPort(-1)).toBe(false);
        expect(isValidPort(3030.5)).toBe(false);
        expect(isValidPort(65536)).toBe(false);
    });
});
