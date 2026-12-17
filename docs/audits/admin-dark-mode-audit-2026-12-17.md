# Admin Dark-Mode Audit & Fix — 2026-12-17

Scope: the whole `/admin/*` surface (`AdminLayout`, `admin-utils.js`, all 14 admin pages, `traffic-chart.ts`, `global.css`).
Mode set by `localStorage.adminDarkMode`; toggled in `settings.astro`; class applied to `<html>`.

## Root cause

`src/styles/global.css` themed admin dark mode with 16 exact-class rules
(`html.dark .bg-white`, `.bg-slate-50`, `.text-slate-900` …). Tailwind emits
different class names for every opacity variant (`bg-slate-50/50`,
`bg-slate-50/80`), every shade not listed (`bg-slate-200`, `text-slate-800`,
`text-brand-primary`) and every `hover:` variant (`hover:bg-slate-100`), so
those elements were never re-themed while the forced `!important` text
overrides *did* lighten their text — producing white layers with invisible
text and white-on-hover flashes.

## Findings (all verified from source; contrast computed from the hex values)

| # | Sev | Finding | Evidence |
|---|-----|---------|----------|
| F1 | P1 | Opacity/size variants of light backgrounds stayed light while their text was forced light | `bg-slate-50/50` 7×, `bg-slate-50/80` 4×, `bg-slate-50/40` 1×, `bg-slate-200` 15×, `bg-blue-50/50` 1× — e.g. `analytics.astro:54,258`, `seo-agent.astro` skills/recent runs, `AdminLayout.astro:338` unread notification (all attached examples). `bg-slate-50/80` + `text-slate-700` = 1.26:1 |
| F2 | P1 | `text-brand-primary` (#1B4E2B) had no dark override, 71 uses | 1.51:1 on `#1e293b` cards, 1.85:1 on `#0f172a` page bg — table links, badges, spinners, "Mark all as read" |
| F3 | P1 | `text-slate-800` not overridden (13×) and identical to the card hex | `landing-pages.astro:342` `bg-slate-100 text-slate-800` CTA = 1.00:1; `analytics.astro:247`, `editor.astro:589` chips = 1.00:1; headings at 1:1 |
| F4 | P2 | Semantic colored text on dark surfaces (40 uses not on a matching chip) | emerald-700 2.67:1, amber-700 2.91:1, blue-600 2.83:1, red-600 3.03:1 against `#1e293b` |
| F5 | P2 | `hover:` light variants not overridden (62×) | `hover:bg-slate-50` 23, `hover:bg-slate-100` 20, `hover:bg-slate-200` 11, `hover:bg-slate-50/50` 4, `hover:bg-white` 2, colored pastel hovers 7 |
| F6 | P2 | No dark scrollbar and no `color-scheme`; native chrome stayed light | zero `scrollbar` rules in `src/`, no `color-scheme` (notification modal list `max-h-[380px]`, sidebar, page scroller, selects/date pickers) |
| F7 | P2 | Chart.js canvas hardcoded light palette, never re-rendered on toggle | `traffic-chart.ts` grid `#f1f5f9`, point fill `#ffffff`, default `#666` ticks (2.55:1 on `#1e293b`) |
| F8 | P2 | EasyMDE editor white island in dark mode | `editor.astro:361-365` toolbar `#f8fafc`, `:1551` `.CodeMirror` `color:#0f172a !important`, `:1559` preview `#ffffff !important` |
| F9 | P2 | Landing-page builder preview (`#canvas`) got the dark overrides applied to published light-theme HTML | global dark rules had no `#canvas` exclusion; preview no longer matched what ships |
| F10 | P3 | Blanket `input, select, textarea` rule killed intentional `bg-white/10` translucent fields | AI prompt inputs `blog.astro:26-34`, `landing-pages.astro:27`, `builder.astro:247` |
| F11 | P3 | Surface separation lost | `border-slate-100` overridden to the card hex (invisible hairlines); `bg-slate-100` = card hex (no chip lift); `bg-white/90 text-slate-800` buttons stayed bright (`editor.astro:232,1243`) |
| F12 | P3 | `admin/login.astro` never got dark mode | it uses `BaseLayout`; the `adminDarkMode` class script lived only in `AdminLayout.astro:26-31` |
| F13 | P3 | Focus ring outer ring `#1B4E2B` ~1.5:1 on dark surfaces | global focus rule `0 0 0 2px #fff, 0 0 0 4px brand-primary` |
| — | — | Not issues (checked) | sidebar/nav (`bg-brand-dark` + light text), toasts (solid color + white text), modal shell (`bg-white`/`bg-slate-50`/`border-slate-200` exact classes), `divide-slate-100` |

## Fix (2026-12-17)

1. **`src/styles/global.css`** — rewrote the admin dark block:
   - `html.dark { color-scheme: dark; scrollbar-color: … }` + `::-webkit-scrollbar-*` (track `#0f172a`, thumb `#334155`, hover `#475569`).
   - Every visual rule carries `:not(#canvas *)`, so the builder preview keeps the exact published light colours.
   - Explicit selectors for all opacity variants (`bg-slate-50/40|50|80`, `bg-slate-200`, `bg-blue-50/50`…), chips (`bg-slate-100` → `#273449`), borders (`border-slate-100` → `#2c3b52` visible hairline), `text-slate-800`, `text-brand-primary` → `#6ee7a0`, semantic colors → 300/400 shades, and every `hover:` variant used in admin (`hover:bg-slate-50/100/200/white`, colored pastels, `hover:text-*`).
   - Gold CTAs keep their dark label (`bg-brand-accent` descendants stay `#1a2e35`).
   - Form-field rule kept, with overrides so `bg-white/10`, `bg-transparent`, `bg-slate-50/50` fields and `focus:bg-white` keep their intended look; placeholders themed.
   - Dark focus ring: `#1e293b` inner + `#6ee7a0` outer.
2. **`src/utils/traffic-chart.ts`** — palette chosen from `html.dark` (grid `#334155`, ticks `#94a3b8`, point fill `#1e293b`, dark tooltip); keeps last series per container and re-renders on the `admin-theme-change` event.
3. **`src/pages/admin/settings.astro`** — theme toggle dispatches `admin-theme-change` after flipping the class.
4. **`src/layouts/BaseLayout.astro`** — admin-only inline head script applies `dark` before first paint (`currentPath.startsWith('/admin')`), so `/admin/login` is themed and no admin page flashes light. Public pages never read `adminDarkMode`.
5. **`src/pages/admin/blog/editor.astro`** — `html.dark` rules for the EasyMDE toolbar, `.CodeMirror` textarea and preview pane.

## Verification

- `npx astro build` → 66 pages, exit 0.
- Built CSS contains `color-scheme:dark`, the scrollbar rules, and 62 `:not(#canvas *)` selectors.
- `traffic-chart` bundle includes the `admin-theme-change` listener; settings bundle dispatches it.
- `dist/admin/login/index.html` contains the pre-paint `adminDarkMode` init; `dist/index.html` contains only the source comment (no script).
- `dist/admin/blog/editor/index.html` contains the dark toolbar rules.

## Known limits (not changed)

- The landing-page **builder's editable canvas** stays light by design — it renders the shipped page.
- Charts only re-theme when the toggle is used (event-driven); a theme flip in another tab updates on next page load.
- `admin-utils.js` toast/modal markup uses exact classes only and works without changes.
