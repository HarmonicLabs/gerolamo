import { Component } from "solid-js";
import { Icon } from "../ui";

const docs = [
  { t: "Node configuration", p: "Every flag, config key and default.", href: "https://github.com/HarmonicLabs/gerolamo/blob/master/docs/CONFIG.md", meta: "docs/CONFIG.md" },
  { t: "Validation status", p: "What is checked, what is measured, what is next.", href: "https://github.com/HarmonicLabs/gerolamo/blob/master/docs/VALIDATION_STATUS.md", meta: "docs/VALIDATION_STATUS.md" },
  { t: "Runbook", p: "Relay, producer, public WebSocket, gotchas.", href: "https://github.com/HarmonicLabs/gerolamo/blob/master/docs/RUNBOOK_PREPROD_NODE.md", meta: "docs/RUNBOOK_PREPROD_NODE.md" },
  { t: "Blockfrost profiles", p: "tiny · light · medium · archive — size and API surface.", href: "https://github.com/HarmonicLabs/gerolamo/blob/master/docs/PLAN_BLOCKFROST_PROFILES.md", meta: "docs/PLAN_BLOCKFROST_PROFILES.md" },
  { t: "Install Gerolamino", p: "Load the extension and pick a relay.", href: "https://github.com/HarmonicLabs/gerolamino-ts/blob/main/docs/INSTALL_EXTENSION.md", meta: "gerolamino-ts/docs" },
  { t: "Gerolamino status", p: "What the browser client verifies and stores.", href: "https://github.com/HarmonicLabs/gerolamino-ts/blob/main/docs/STATUS.md", meta: "gerolamino-ts/docs" },
];

export const Resources: Component = () => (
  <section id="docs">
    <div class="shell">
      <div class="sec-head">
        <div class="sec-kicker">Docs & downloads</div>
        <h2>Read the source of truth.</h2>
        <p>Everything is in the open: protocol notes, configuration, validation evidence and release binaries.</p>
      </div>
      <div class="res">
        {docs.map((d) => (
          <a class="res-card" href={d.href} target="_blank" rel="noreferrer">
            <div class="t">{d.t} <Icon name="external" /></div>
            <p>{d.p}</p>
            <div class="meta">{d.meta}</div>
          </a>
        ))}
        <a class="res-card" href="https://github.com/HarmonicLabs/gerolamo/releases" target="_blank" rel="noreferrer">
          <div class="t">Release binaries <Icon name="download" /></div>
          <p>AOT builds for Linux, macOS and Windows with SHA256SUMS.</p>
          <div class="meta">github.com/HarmonicLabs/gerolamo/releases</div>
        </a>
        <a class="res-card" href="https://github.com/HarmonicLabs" target="_blank" rel="noreferrer">
          <div class="t">Harmonic Labs <Icon name="github" /></div>
          <p>gerolamo · gerolamino · gerolamino-ts · gerolamino-connector</p>
          <div class="meta">github.com/HarmonicLabs</div>
        </a>
      </div>

      <div style={{ "margin-top": "30px" }} class="banner">
        <div>
          <h3>Run a Cardano node this afternoon.</h3>
          <p>One binary, one command, a snapshot verified end to end.</p>
        </div>
        <div style={{ display: "flex", gap: "10px", "flex-wrap": "wrap" }}>
          <a class="btn btn-primary" href="https://github.com/HarmonicLabs/gerolamo/releases" target="_blank" rel="noreferrer">Download AOT <Icon name="download" size={15} /></a>
          <a class="btn btn-ghost" href="https://github.com/HarmonicLabs/gerolamo" target="_blank" rel="noreferrer"><Icon name="github" size={15} /> Star on GitHub</a>
        </div>
      </div>
    </div>
  </section>
);
