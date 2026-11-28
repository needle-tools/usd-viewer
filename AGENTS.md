# Agent Notes

- Avoid full OpenUSD/wasm rebuilds unless they are required to prove a source-level change, produce release artifacts, or the user explicitly asks for one. They take a long time and can block the machine.
- Prefer incremental rebuilds, focused tests, metadata inspection, or narrowly updating generated metadata when behavior is already proven and only bookkeeping changed.
- Before starting any full rebuild, state why it is necessary and check whether a cheaper verification path would answer the same question.
- Generate USD fixture thumbnails/reference captures with the local native OpenUSD/Storm path, not the web viewer. Use local `usdview` for visual reference and the local thumbnail helper plus `usdrecord --renderer Storm` for card thumbnails so images match USD reference behavior.
- When a USD Museum exhibit reveals a gap in the sample collection, add a small, independently authored fixture that teaches the concept. Give it an observable expected result and reuse it in the relevant regression test.

- Do not remove, narrow or weaken product, marketing or support claims without explicit user approval. Report the exact wording and evidence first; treat implementation gaps as bugs to investigate rather than silently reducing the claims.

- Do not put changing inventory, coverage or test totals in public Markdown. Keep counts in generated machine-readable reports and test output; document the behavior and link to the inventory instead.

- Do not add verbose, redundant or implementation-focused UI labels and helper text. Keep control labels short and necessary. Put secondary explanations and diagnostic detail in tooltips; show warnings with an icon rather than raw unsupported-feature counts.
