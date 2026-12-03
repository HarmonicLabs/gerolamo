import { existsSync } from "node:fs";
import { join } from "node:path";

export default {
  app: {
    name: "Gerolamo",
    identifier: "gerolamo.harmoniclabs.dev",
    version: "0.0.1",
  },
  build: {
    bun: {
      entrypoint: "src/bun/index.ts",
    },
    copy: {
      "dist/": "views/mainview/",
      // AOT node sidecar: the binary resolves ./src/config/<network>/config.json
      // relative to its cwd, so ship the config tree beside it as config-root/.
      ...(existsSync(join(import.meta.dir, "../dist/gerolamo-aot"))
        ? { "../dist/gerolamo-aot": "bin/gerolamo-aot" }
        : {}),
      ...(existsSync(join(import.meta.dir, "../src/config"))
        ? { "../src/config": "config-root/src/config" }
        : {}),
    },
    mac: { bundleCEF: false },
    linux: { bundleCEF: false, icon: "assets/icon.png" },
    win: { bundleCEF: false, icon: "assets/icon.png" },
  },
} as any;
