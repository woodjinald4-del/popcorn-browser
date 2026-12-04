# Renderer dependencies (DEPS.md)

The renderer needs **no additional runtime npm dependencies** beyond what the
core agent already installs for the project:

- `react` ^18 — UI (already required by the project stack)
- `react-dom` ^18 — `createRoot` entry (already required by the project stack)
- `tailwindcss` ^3 — utility CSS, `darkMode: 'class'` (build-time)
- `postcss` ^8 — required by Tailwind v3 (build-time)
- `autoprefixer` ^10 — PostCSS plugin (build-time)
- `vite` ^5 — dev server / bundler (build-time, owned by core agent)
- `electron` — runtime host (owned by core agent)

No icon library, no state library, no router, no date library: the app uses
plain React state, inline SVG-free text glyphs for toolbar icons, and the
`window.lb` bridge for all persistence/IPC.
