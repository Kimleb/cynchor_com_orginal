# Ambient Terminal Layer — Root Cause & Fix

## Root Cause
1. **Single Root Layout:** Inspection of `src/app/**/layout.tsx` confirms there are no nested layouts for `/product`, `/teams`, `/individuals`, `/about`, or `/security`. All five marketing subpages render through the single root `src/app/layout.tsx`, which mounts `<AmbientTerminalLayer />` unconditionally at `z-0` and wraps `{children}` in `<main className="relative z-10 flex-1 flex flex-col">`.
2. **Opaque Page-Level Backgrounds Occluding `z-0`:** Each of the five marketing subpages had an opaque canvas background class (`bg-[#09090B]` or `bg-bg`) on its top-level wrapper `<div>` inside `<main className="relative z-10">`:
   - `src/app/product/page.tsx`: `bg-[#09090B]`
   - `src/app/teams/page.tsx`: `bg-[#09090B]`
   - `src/app/individuals/page.tsx`: `bg-[#09090B]`
   - `src/app/about/page.tsx`: `bg-bg`
   - `src/app/security/page.tsx`: `bg-[#09090B]` (or `bg-bg`)

Because `<main>` is stacked at `z-10` above `<AmbientTerminalLayer />` (`z-0`), painting an opaque `#09090B` background on the full-width page wrapper completely covered the ambient layer (whereas `src/app/page.tsx` had its `bg-bg` removed when moving the layer to `layout.tsx`).

## Fix
- Remove the redundant `bg-[#09090B]` / `bg-bg` background class from the outer wrapper of `/product`, `/teams`, `/individuals`, `/about`, and `/security` (since `<body>` in `src/app/layout.tsx` already sets `bg-bg`).
- Keep `<AmbientTerminalLayer />` mounted in one place only: `src/app/layout.tsx`.
