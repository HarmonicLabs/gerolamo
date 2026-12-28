import { assertAbsPath } from "./paths";

export type NodeSpawnInput = {
  bunPath: string;
  repoRoot: string;
  network: string;
  port: number;
  dbPath: string;
  n2cSocket?: string | null;
  /** Absolute path to instance config.json overlay. */
  configPath?: string | null;
  /** Compiled Gerolamo node; when set the spawn runs it directly instead of bun + source. */
  aotBinary?: string | null;
  /** cwd for the AOT binary: must contain src/config/<network>/config.json. */
  aotConfigRoot?: string | null;
  /** Android ships liblmdb.so beside the binary (no system liblmdb). */
  lmdbLib?: string | null;
};

export type SpawnPlan = {
  argv: string[];
  cwd: string;
  /** Always empty: Gerolamo reads no environment variables, every setting is a flag (docs/CONFIG.md). */
  env: Record<string, string>;
};

export function buildNodeSpawn(input: NodeSpawnInput): SpawnPlan {
  const dbPath = assertAbsPath(input.dbPath, "dbPath");
  const aot = input.aotBinary ? assertAbsPath(input.aotBinary, "aotBinary") : null;
  const head = aot ? [aot, "start-gerolamo"] : [input.bunPath, "src/index.ts", "start-gerolamo"];
  const argv = [...head, "--network", input.network, "--port", String(input.port), "--db-path", dbPath];
  if (input.n2cSocket) argv.push("--n2c-socket", assertAbsPath(input.n2cSocket, "n2cSocket"));
  else argv.push("--no-n2c");
  if (input.configPath) argv.push("--config", assertAbsPath(input.configPath, "configPath"));
  if (input.lmdbLib) argv.push("--lmdb-lib", assertAbsPath(input.lmdbLib, "lmdbLib"));
  const cwd = aot ? assertAbsPath(input.aotConfigRoot ?? "", "aotConfigRoot") : input.repoRoot;
  return { argv, cwd, env: {} };
}

export type MithrilSpawnInput = {
  bunPath: string;
  repoRoot: string;
  network: string;
  dbPath: string;
  snapshotDir: string;
  skipApply?: boolean;
  /** Compiled Gerolamo node; when set the bootstrap runs it directly instead of bun + source. */
  aotBinary?: string | null;
  /** cwd for the AOT binary: must contain src/config/<network>/config.json. */
  aotConfigRoot?: string | null;
};

export function buildMithrilSpawn(input: MithrilSpawnInput): SpawnPlan {
  const dbPath = assertAbsPath(input.dbPath, "dbPath");
  const snapshotDir = assertAbsPath(input.snapshotDir, "snapshotDir");
  const aot = input.aotBinary ? assertAbsPath(input.aotBinary, "aotBinary") : null;
  const argv = [
    ...(aot ? [aot, "mithril-bootstrap"] : [input.bunPath, "src/index.ts", "mithril-bootstrap"]),
    "--network",
    input.network,
    "--engine",
    "ts",
    "--download-dir",
    snapshotDir,
    "--db",
    dbPath,
  ];
  if (input.skipApply) argv.push("--skip-apply");
  const cwd = aot ? assertAbsPath(input.aotConfigRoot ?? "", "aotConfigRoot") : input.repoRoot;
  return { argv, cwd, env: {} };
}
