import { Component, For, Show } from "solid-js";
import { FIRST_RUN_NETWORKS, type FirstRunNetwork } from "../../shared/firstRun";
import { btnSecondary } from "./nodeUI";

type Props = {
  busy: boolean;
  error: string;
  onStart: (network: FirstRunNetwork) => void;
  onAdvanced: () => void;
};

/** First launch only: pick a network, press Start. Everything else is editable later. */
export const FirstRunWizard: Component<Props> = (props) => (
  <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-6">
    <div class="w-full max-w-2xl rounded-2xl border border-border bg-bg-card shadow-2xl p-8 first-run-card">
      <p class="font-mono text-[11px] tracking-[0.2em] text-accent">GEROLAMO</p>
      <h1 class="mt-2 text-2xl font-semibold text-text">Run your first node</h1>
      <p class="mt-2 text-[13px] text-text-secondary leading-relaxed">
        Pick a network. The node writes its database under your user data folder and starts serving.
        Ports, data path and every other setting stay editable in Config after this.
      </p>

      <div class="mt-6 grid grid-cols-1 md:grid-cols-3 gap-3">
        <For each={FIRST_RUN_NETWORKS}>
          {(n) => (
            <button
              type="button"
              onClick={() => props.onStart(n.id)}
              disabled={props.busy}
              class="text-left rounded-xl border border-border hover:border-accent/60 hover:bg-bg-overlay transition-colors p-4 disabled:opacity-50"
              data-network={n.id}
            >
              <div class="text-[15px] font-semibold text-text">{n.label}</div>
              <div class="mt-1 text-[11px] text-text-muted leading-snug">{n.note}</div>
            </button>
          )}
        </For>
      </div>

      <Show when={props.busy}>
        <p class="mt-4 text-[12px] text-accent">Starting the node…</p>
      </Show>
      <Show when={props.error}>
        <p class="mt-4 text-[12px] text-red-400">{props.error}</p>
      </Show>

      <div class="mt-6 flex items-center justify-between">
        <button type="button" class={btnSecondary} onClick={props.onAdvanced} disabled={props.busy}>
          Advanced setup
        </button>
        <span class="text-[11px] text-text-dim">Preprod is the safe default.</span>
      </div>
    </div>
  </div>
);

export default FirstRunWizard;
