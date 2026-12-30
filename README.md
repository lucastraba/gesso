# gesso

One set of checks for all of Lucas's projects, so that a mistake caught in one is caught in every other, and a new project starts with all of it. Named after the ground a canvas gets before any paint. Agreed with Lucas on 2026-12-30.

A project joins with a pinned version of this repo, a `gesso.json` that says what it is, a two-line `eslint.config.js` and the push hook. Projects differ by kind (`node`, `vue`, `python`) and by what they run. There are no levels: a small project gets the same rules as a big one.

## Commands

| | |
|---|---|
| `pnpm gesso check` | everything: lint, types, the project's own steps, and the tests, counted |
| `pnpm gesso check --quick` | lint and types, which is what a push waits for |
| `pnpm gesso fix` | what the linter can fix by itself |
| `pnpm gesso baseline` | after moving to a new version: count what its new rules find here |

## What it holds to

- **The count of old mistakes only goes down.** What a project already breaks when a rule arrives is recorded per file in `eslint-suppressions.json`. A push that raises a count is stopped. Only a new gesso version may record violations of a rule the project didn't have.
- **A test run has to say how many tests passed.** `gesso.json` names the fewest it accepts. An exit code of 0 isn't enough: k-twitch's full check left out 336 Python tests and passed, and `pnpm test` in Stone ran none of its 420.
- **The push check looks at the commit, not the working folder** (`src/push.ts`), because several agents share the checkouts.
- **An exception needs a written reason**, on the line itself: `// eslint-disable-next-line <rule> -- why`.
- **Every rule is an error or it is off.** Nobody reads warnings.

## Adding a rule

A mistake made twice, in any project, becomes a rule here. It goes in `src/rules/` with a test that holds the code that caused it, and a first comment that says when it happened. Use an existing ESLint rule when there is one. A rule about one product's own words or folders stays in that product's `eslint.config.js`.

## Releasing

`pnpm build`, commit `dist/` with the source (projects run `dist/`, because Node refuses TypeScript inside `node_modules`), raise `version`, tag `v<version>`, push both. Projects stay on their pinned version until each one's own check passes on the new one.

The Mac has no GitHub login for private packages (seen 2026-12-30), so projects can't be installed there yet. nyx and hal9000 can.
