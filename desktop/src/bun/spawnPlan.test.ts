import { describe, expect, test } from "bun:test";
import { buildMithrilSpawn, buildNodeSpawn } from "./spawnPlan";

describe("buildNodeSpawn", () => {
  test("every setting is a flag; no environment", () => {
    const plan = buildNodeSpawn({
      bunPath: "/opt/bun/bin/bun",
      repoRoot: "/opt/gerolamo",
      network: "preprod",
      port: 3040,
      dbPath: "/tmp/g.db",
    });
    expect(plan.argv).toEqual(["/opt/bun/bin/bun", "src/index.ts", "start-gerolamo", "--network", "preprod", "--port", "3040", "--db-path", "/tmp/g.db", "--no-n2c"]);
    expect(plan.cwd).toBe("/opt/gerolamo");
    expect(plan.env).toEqual({});
  });

  test("AOT binary: spawn the binary directly, cwd = config root", () => {
    const plan = buildNodeSpawn({
      bunPath: "/opt/bun/bin/bun",
      repoRoot: "/opt/gerolamo",
      aotBinary: "/app/bin/gerolamo-aot",
      aotConfigRoot: "/app/config-root",
      network: "preprod",
      port: 3040,
      dbPath: "/tmp/g.db",
    });
    expect(plan.argv).toEqual(["/app/bin/gerolamo-aot", "start-gerolamo", "--network", "preprod", "--port", "3040", "--db-path", "/tmp/g.db", "--no-n2c"]);
    expect(plan.cwd).toBe("/app/config-root");
    expect(plan.env).toEqual({});
  });

  test("Android passes --lmdb-lib from the bundled native library dir", () => {
    const plan = buildNodeSpawn({
      bunPath: "",
      repoRoot: "",
      aotBinary: "/app/lib/arm64-v8a/libgerolamo.so",
      aotConfigRoot: "/data/user/0/app/files/root",
      network: "preview",
      port: 3030,
      dbPath: "/data/user/0/app/files/gerolamo.db",
      lmdbLib: "/app/lib/arm64-v8a/liblmdb.so",
    });
    expect(plan.argv).toContain("--lmdb-lib");
    expect(plan.argv[plan.argv.indexOf("--lmdb-lib") + 1]).toBe("/app/lib/arm64-v8a/liblmdb.so");
  });

  test("AOT binary without a config root is rejected", () => {
    expect(() =>
      buildNodeSpawn({
        bunPath: "/usr/bin/bun",
        repoRoot: "/tmp/repo",
        aotBinary: "/app/bin/gerolamo-aot",
        network: "preprod",
        port: 3030,
        dbPath: "/tmp/g.db",
      }),
    ).toThrow(/aotConfigRoot/);
  });

  test("rejects relative dbPath", () => {
    expect(() =>
      buildNodeSpawn({
        bunPath: "/usr/bin/bun",
        repoRoot: "/tmp/repo",
        network: "preprod",
        port: 3030,
        dbPath: "data/gerolamo.db",
      }),
    ).toThrow(/absolute/);
  });

  test("N2C socket and instance config as flags", () => {
    const plan = buildNodeSpawn({
      bunPath: "/usr/bin/bun",
      repoRoot: "/tmp/repo",
      network: "preprod",
      port: 3030,
      dbPath: "/tmp/g.db",
      n2cSocket: "/tmp/node.socket",
      configPath: "/tmp/inst/config.json",
    });
    expect(plan.argv.slice(3)).toEqual(["--network", "preprod", "--port", "3030", "--db-path", "/tmp/g.db", "--n2c-socket", "/tmp/node.socket", "--config", "/tmp/inst/config.json"]);
    expect(plan.argv).not.toContain("--no-n2c");
  });
});
describe("buildMithrilSpawn", () => {
  test("uses --engine ts and chosen dirs", () => {
    const plan = buildMithrilSpawn({
      bunPath: "/usr/bin/bun",
      repoRoot: "/tmp/repo",
      network: "preprod",
      dbPath: "/tmp/g.db",
      snapshotDir: "/tmp/snaps",
      skipApply: false,
    });
    expect(plan.argv).toEqual([
      "/usr/bin/bun",
      "src/index.ts",
      "mithril-bootstrap",
      "--network",
      "preprod",
      "--engine",
      "ts",
      "--download-dir",
      "/tmp/snaps",
      "--db",
      "/tmp/g.db",
    ]);
    expect(plan.cwd).toBe("/tmp/repo");
  });

  test("AOT binary: mithril-bootstrap runs the binary with cwd = config root", () => {
    const plan = buildMithrilSpawn({
      bunPath: "/opt/bun/bin/bun",
      repoRoot: "/opt/gerolamo",
      aotBinary: "/app/bin/gerolamo-aot",
      aotConfigRoot: "/app/config-root",
      network: "preprod",
      dbPath: "/tmp/g.db",
      snapshotDir: "/tmp/snap",
    });
    expect(plan.argv.slice(0, 4)).toEqual(["/app/bin/gerolamo-aot", "mithril-bootstrap", "--network", "preprod"]);
    expect(plan.cwd).toBe("/app/config-root");
  });

  test("adds --skip-apply when requested", () => {
    const plan = buildMithrilSpawn({
      bunPath: "/usr/bin/bun",
      repoRoot: "/tmp/repo",
      network: "preprod",
      dbPath: "/tmp/g.db",
      snapshotDir: "/tmp/snaps",
      skipApply: true,
    });
    expect(plan.argv).toContain("--skip-apply");
  });
});
