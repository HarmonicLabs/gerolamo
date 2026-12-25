import { Component, For, JSX, onCleanup, onMount, createSignal } from "solid-js";

/* ------------------------------------------------------------------ icons */
const paths: Record<string, () => JSX.Element> = {
  github: () => <path d="M9 19c-5 1.5-5-2.5-7-3m14 6v-3.9a3.4 3.4 0 0 0-1-2.6c3-.3 6.2-1.5 6.2-6.8A5.3 5.3 0 0 0 19.7 4 5 5 0 0 0 19.6.6S18.4.2 16 1.9a13.4 13.4 0 0 0-7 0C6.6.2 5.4.6 5.4.6A5 5 0 0 0 5.3 4a5.3 5.3 0 0 0-1.5 3.7c0 5.3 3.2 6.5 6.2 6.8a3.4 3.4 0 0 0-1 2.6V22" />,
  arrow: () => <><path d="M5 12h14" /><path d="m13 6 6 6-6 6" /></>,
  check: () => <path d="m5 12 5 5L20 7" />,
  terminal: () => <><path d="m5 7 5 5-5 5" /><path d="M12 19h7" /></>,
  box: () => <><path d="M21 8a2 2 0 0 0-1-1.7l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.7l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z" /><path d="m3.3 7 8.7 5 8.7-5" /><path d="M12 22V12" /></>,
  cpu: () => <><rect x="6" y="6" width="12" height="12" rx="2" /><path d="M9 1v3M15 1v3M9 20v3M15 20v3M1 9h3M1 15h3M20 9h3M20 15h3" /></>,
  layers: () => <><path d="m12 2 9 5-9 5-9-5 9-5Z" /><path d="m3 12 9 5 9-5" /><path d="m3 17 9 5 9-5" /></>,
  globe: () => <><circle cx="12" cy="12" r="10" /><path d="M2 12h20" /><path d="M12 2a15 15 0 0 1 0 20 15 15 0 0 1 0-20Z" /></>,
  shield: () => <><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z" /><path d="m9 12 2 2 4-4" /></>,
  zap: () => <path d="M13 2 3 14h9l-1 8 10-12h-9l1-8Z" />,
  book: () => <><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" /><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2Z" /></>,
  download: () => <><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><path d="m7 10 5 5 5-5" /><path d="M12 15V3" /></>,
  external: () => <><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" /><path d="M15 3h6v6" /><path d="M10 14 21 3" /></>,
  database: () => <><ellipse cx="12" cy="5" rx="9" ry="3" /><path d="M3 5v14a9 3 0 0 0 18 0V5" /><path d="M3 12a9 3 0 0 0 18 0" /></>,
  network: () => <><circle cx="12" cy="5" r="2" /><circle cx="5" cy="19" r="2" /><circle cx="19" cy="19" r="2" /><path d="M12 7v4M7.5 17.3 10 12M16.5 17.3 14 12" /></>,
  puzzle: () => <path d="M19.4 14.4a2 2 0 0 1 1.4.6 2 2 0 0 1 .6 1.4v2.2a2 2 0 0 1-.6 1.4 2 2 0 0 1-1.4.6h-2.2a2 2 0 0 0-1.4.6 2 2 0 0 0-.6 1.4 2 2 0 0 1-.6 1.4 2 2 0 0 1-1.4.6H6.2a2 2 0 0 1-1.4-.6 2 2 0 0 1-.6-1.4v-2.2a2 2 0 0 0-.6-1.4 2 2 0 0 0-1.4-.6H2a2 2 0 0 1-1.4-.6A2 2 0 0 1 0 16.2v-4.4a2 2 0 0 1 .6-1.4A2 2 0 0 1 2 9.8h.6a2 2 0 0 0 1.4-.6 2 2 0 0 0 .6-1.4 2 2 0 0 1 .6-1.4A2 2 0 0 1 6.6 5.8h2.2a2 2 0 0 0 1.4-.6A2 2 0 0 0 10.8 3.8 2 2 0 0 1 11.4 2.4 2 2 0 0 1 12.8 1.8h2.2a2 2 0 0 1 1.4.6 2 2 0 0 1 .6 1.4v2.2a2 2 0 0 0 .6 1.4 2 2 0 0 0 1.4.6 2 2 0 0 1 1.4.6 2 2 0 0 1 .6 1.4v2.2a2 2 0 0 1-.6 1.4 2 2 0 0 1-1.4.6Z" />,
};
export const Icon: Component<{ name: string; size?: number; class?: string }> = (p) => (
  <svg viewBox="0 0 24 24" width={p.size ?? 16} height={p.size ?? 16} fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" class={p.class} aria-hidden="true">
    {paths[p.name] ? paths[p.name]!() : paths.arrow()}
  </svg>
);

/* ------------------------------------------------------------------ logo */
export const Logo: Component<{ size?: number }> = (p) => (
  <svg viewBox="0 0 32 32" width={p.size ?? 30} height={p.size ?? 30} aria-hidden="true">
    <defs>
      <linearGradient id="lg" x1="0" y1="0" x2="32" y2="32" gradientUnits="userSpaceOnUse">
        <stop stop-color="#ff6a3d" /><stop offset="1" stop-color="#ff2d6f" />
      </linearGradient>
    </defs>
    <rect width="32" height="32" rx="9" fill="url(#lg)" />
    <g fill="#0a0c10">
      <circle cx="16" cy="11" r="4.1" />
      <circle cx="11.6" cy="19.4" r="4.1" />
      <circle cx="20.4" cy="19.4" r="4.1" />
    </g>
    <circle cx="16" cy="16.4" r="2.2" fill="#0a0c10" />
  </svg>
);

/* ------------------------------------------------------------------ effects */
export const Aurora: Component = () => (
  <div class="aurora" aria-hidden="true"><i /><i /><i /></div>
);

export const SplitText: Component<{ text: string; class?: string }> = (p) => (
  <span class={p.class} aria-label={p.text}>
    <For each={p.text.split(" ")}>
      {(word, w) => (
        <>
          <span class="split-word">
            <For each={[...word]}>
              {(ch, i) => <span class="split-char" style={{ "--i": `${w() * 7 + i()}` }} aria-hidden="true">{ch}</span>}
            </For>
          </span>
          {w() < p.text.split(" ").length - 1 ? " " : ""}
        </>
      )}
    </For>
  </span>
);

export const Spotlight: Component<{ icon: string; title: string; children: JSX.Element; tag?: string }> = (p) => (
  <article class="spot" onMouseMove={(e) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    (e.currentTarget as HTMLElement).style.setProperty("--mx", `${e.clientX - r.left}px`);
    (e.currentTarget as HTMLElement).style.setProperty("--my", `${e.clientY - r.top}px`);
  }}>
    <div class="ico"><Icon name={p.icon} /></div>
    <h3>{p.title}</h3>
    <p>{p.children}</p>
    {p.tag ? <div class="tag">{p.tag}</div> : null}
  </article>
);

export const CountUp: Component<{ value: number; suffix?: string; decimals?: number }> = (p) => {
  const [n, setN] = createSignal(0);
  let el: HTMLSpanElement | undefined;
  onMount(() => {
    if (!el) return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) { setN(p.value); return; }
    let raf = 0;
    const io = new IntersectionObserver((entries) => {
      if (!entries[0]?.isIntersecting) return;
      io.disconnect();
      const t0 = performance.now(), dur = 1300;
      const tick = (t: number) => {
        const k = Math.min(1, (t - t0) / dur);
        const eased = 1 - Math.pow(1 - k, 3);
        setN(p.value * eased);
        if (k < 1) raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    }, { threshold: 0.4 });
    io.observe(el);
    onCleanup(() => { io.disconnect(); cancelAnimationFrame(raf); });
  });
  return <span ref={el}>{n().toFixed(p.decimals ?? 0)}{p.suffix ?? ""}</span>;
};

export const CodeBlock: Component<{ title: string; code: string; note?: JSX.Element }> = (p) => {
  const [copied, setCopied] = createSignal(false);
  return (
    <div class="qs-card">
      <div class="head">
        <span>{p.title}</span>
        <button class="copy" onClick={async () => {
          try { await navigator.clipboard.writeText(p.code); setCopied(true); setTimeout(() => setCopied(false), 1600); } catch { /* */ }
        }}>{copied() ? "copied" : "copy"}</button>
      </div>
      <pre>{p.code}</pre>
      {p.note ? <div style={{ padding: "0 18px 16px" }} class="qs-note">{p.note}</div> : null}
    </div>
  );
};
