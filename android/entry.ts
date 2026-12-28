// Entry of the single Android binary: gerolamo node CLI or the shell.
import { Main } from "../src/cli";
import { NODE_COMMANDS, runMobileShell } from "../desktop/src/bun/mobile";

const cmd = process.argv[2];
if (cmd && NODE_COMMANDS.has(cmd)) {
  Main();
} else {
  await runMobileShell();
}
