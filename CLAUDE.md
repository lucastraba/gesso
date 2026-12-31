# gesso

Read README.md first. It checks itself: `pnpm check` runs from `src/`, and the push hook does the same.

- After any change in `src/`, run `pnpm build` and commit `dist/` too. The check fails if they differ.
- A new rule needs its test in `test/rules/`, with the code that caused it among the invalid cases.
- Every project depends on this repo, but on a pinned tag, so main may move. Never move or reuse a tag.
- The picture in the README shows the steps of a push. When one changes, change `assets/how-it-works.excalidraw` (it opens on excalidraw.com) and export both PNGs again, light and dark.
