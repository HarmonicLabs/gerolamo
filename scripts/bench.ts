// B6 regression guard: `bun run bench [--url http://host:3030]` runs benchmark-sync against a
// node's /metrics and then the local mempool-bench, and stores the raw output under docs/perf/results/.
import { mkdirSync, writeFileSync } from "node:fs";

const arg = (k: string, d: string): string => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1]! : d; };
const url = arg("url", process.env.BENCH_URL ?? "http://127.0.0.1:3030");

const run = (cmd: string[]): string => {
    const p = Bun.spawnSync(["bun", ...cmd], { stdout: "pipe", stderr: "pipe" });
    const text = p.stdout.toString() + p.stderr.toString();
    process.stdout.write(text);
    if (p.exitCode !== 0) throw new Error(`bench step failed (exit ${p.exitCode}): ${cmd[0]}`);
    return text;
};

const iso = new Date().toISOString();
const stamp = `${iso.slice(0, 10)}-${iso.slice(11, 16).replace(":", "")}`;
const out = [
    `# bun run bench ${iso} url=${url}`,
    run(["scripts/benchmark-sync.ts", "--url", url, "--seconds", arg("seconds", "30"), "--interval", "5"]),
    run(["scripts/mempool-bench.ts", "--n", arg("n", "200"), "--workers", arg("workers", "1")]),
].join("\n");

mkdirSync("docs/perf/results", { recursive: true });
const path = `docs/perf/results/${stamp}-bench.txt`;
writeFileSync(path, out);
console.error(`wrote ${path}`);
