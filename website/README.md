# gerolamo.dev — site

One site for **Gerolamo** (node / relay / producer) and **Gerolamino** (browser light client).

## Stack

- SolidJS + TypeScript + Vite, Bun as the package manager and dev runtime
- Bespoke CSS design system (`src/styles.css`) — no UI framework, no Tailwind
- ReactBits-style effects adapted to Solid: aurora, split text, spotlight cards, count-up, marquee

## Develop

```bash
bun install
bun run dev        # http://127.0.0.1:5199
bun run typecheck
bun run build      # static output in dist/
```

## Structure

```
src/App.tsx                 page composition
src/ui.tsx                  icons, logo, aurora, split text, count-up, code block
src/components/             Nav, Hero, Products, Features, Architecture, Quickstart, Resources, Footer
src/styles.css              tokens and the entire layout/responsive design
```

## Notes

- The hero calls the split-text effect with per-character gradient text; the icon set is
  factory-based because reusing Solid JSX nodes moves the same DOM node between parents.
- Reduced-motion users get the final count-up values and no entrance animations.
- Links point at the GitHub sources of truth (docs, releases, runbook); the public preprod
  relay is `wss://n2n.onchainapps.io/ws-n2n` (N2N, not the `/preprod/ws` JSON stream).
