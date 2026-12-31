<p align="center">
  <img src="assets/logo.svg" alt="gesso logo" width="112" height="112">
</p>

<h1 align="center">gesso</h1>

One set of checks for all of my projects, so that a mistake caught in one is caught in every other, and a new project starts with all of it. Named after the ground a canvas gets before any paint. It is made for how I work with coding agents: use what helps you, but expect it to change without notice.

A project joins with a pinned version of this repo, a `gesso.json` that says what it is, a two-line `eslint.config.js` and two git hooks. Projects differ by kind (`node`, `vue`, `python`) and by what they run. There are no levels: a small project gets the same rules as a big one.

## How a change goes live

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/how-it-works-dark.png">
  <img src="assets/how-it-works.png" alt="You say what you want. An agent writes it in its own copy of the project, runs gesso check, and has a fresh agent review it. The push asks whether it may go to main: if not, the agent hears what to do about it. If so, it reaches main on GitHub, directly or through a pull request, and goes live. Then another machine checks everything once more, and you get an alert if that fails. A mistake made twice becomes a new rule for all projects.">
</picture>

An agent can forget the check or the review and still say it is done. The push can't be forgotten: it stops, and says what is missing.

## Commands

| | |
|---|---|
| `pnpm dlx github:lucastraba/gesso join` | brings the current folder in: an empty one (after `git init`) gets a strict TypeScript start with one test, an existing project gets the checks with its test count measured |
| `pnpm gesso check` | everything: lint, types, the project's own steps, and the tests, counted |
| `pnpm gesso check --quick` | lint, types and the quick steps, which is what a push waits for |
| `pnpm gesso fix` | what the linter can fix by itself, and the current hooks, switched on. A hook that somebody else wrote is left alone and named |
| `pnpm gesso baseline` | after moving to a new version: count what its new rules find here |
| `pnpm gesso review` | a fresh agent reads what isn't on `main` yet. After a small fix it shows the last review again instead of making another (`--again` makes one) |
| `pnpm gesso answer 2 "…"` | what was done about finding 2, or why it isn't a problem |
| `gesso rounds 2026-12` | how many reviews each project's work took that month, and what stopped its pushes, from the records on this machine. Runs from any folder, `node dist/cli.js rounds` included |

## What it holds to

- **The count of old mistakes only goes down.** What a project already breaks when a rule arrives is recorded per file in `eslint-suppressions.json`. A push that raises a count is stopped. Only a new gesso version may record violations of a rule the project didn't have.
- **A test run has to say how many tests passed.** `gesso.json` names the fewest it accepts. An exit code of 0 isn't enough: one project's full check left out 336 Python tests and passed, and `pnpm test` in another ran none of its 420.
- **The push check looks at the commit, not the working folder** (`src/push.ts`), because several agents share the checkouts.
- **Code is reviewed before it reaches `main`** (`src/review.ts`), by an agent that didn't write it: Codex, or Claude when Codex wrote it or can't answer. The push waits until every blocking finding has an answer. The reviewer has to bring back a word it can only read from the commits, because a sandbox that can't run anything otherwise passes for "no findings". When Codex couldn't answer, the review and the push both end by saying so, with its error: sixty reviews in a row once fell to Claude without anybody noticing. Prose needs no review, and neither does a branch. If nobody can review, `GESSO_NO_REVIEW="why" git push` goes through and the reason is kept.
- **A review is one round** and lists everything at once. What doesn't block is for the author to weigh and needs no answer. A fix of up to 150 lines needs no second review, unless it silences a rule, skips a test or changes what is checked, and `gesso review` says so instead of making one: of the first 131 repeated reviews, 78 were of such a fix, some of three lines.
- **Every project says how it ships** (`ships`). With `"pull-request"`, a push to `main` is stopped and told to become a branch and a pull request. What `main` on GitHub says at that moment counts, so a push can't change the rule and use it, nor take `main` back to before it. If it can't wait, `GESSO_NO_PR="why" git push` goes through and the reason is kept. A merge on GitHub never meets the hook, and so no review either: run `pnpm gesso review` on the branch first.
- **A push to `main` says what goes live** (`live`, `src/live.ts`), and whether the folder it runs from can follow by itself. That one is said, not enforced.
- **New code is TypeScript.** A new `.js` file is stopped, unless its first lines say what can only load JavaScript: `// gesso: js -- why`. Files that were JavaScript already stay until somebody converts them.
- **An exception needs a written reason**, on the line itself: `// eslint-disable-next-line <rule> -- why`.
- **Every rule is an error or it is off.** Nobody reads warnings.

## gesso.json

| | |
|---|---|
| `kinds` | `node`, `vue`, `python`: which rules apply. Python files are checked by ruff, which `uvx` fetches (`src/python.ts`) |
| `ships` | how a change reaches `main`: `"main"` (pushed there) or `"pull-request"`. Required |
| `public` | whether others can read the repository, now or one day. Only `false` puts thread ids in its commits (below) |
| `live` | what runs from the project's folder, `~/repos/<name>`: each entry with `on` (the machine's name), `what` and `when`, which finishes the sentence "This push reaches it …": `at once`, `at the next run`, `after systemctl --user restart web` |
| `lint.ignore` | generated or foreign files |
| `lint.typed` | files a tsconfig covers: they get the rules that need types, such as a promise nobody waits for |
| `lint.pages` | plain `<script>` files, which share one scope |
| `types` | the commands that check types |
| `tests` | each with `name`, `run` and `atLeast`, the fewest tests that must pass. Counted for `node --test`, vitest, pytest and unittest, and for a script of your own that ends with a line such as `12 of 12 passed`. That is how scripts that look at a page in a browser get run |
| `steps` | anything else the full check should run; with `"quick": true` a push waits for it too |
| `needs` | other projects this one loads code from, at `~/repos/<name>` |
| `reminders` | each with `files` (patterns such as `src/prompts/**`) and `say`: a push that changes one of the files prints the sentence and goes on. For what no check can do, such as tests that cost money or whose result varies. `*` and `**` leave out names that start with a dot: write those in full |

## Which conversation

Most of these commits are made by agents in [T3 Code](https://github.com/pingdotgg/t3code), and why something was done is in the thread. So a commit made in a thread ends with its id. Nothing else is added, and every other byte of the message stays as it was:

```
T3-Thread: 0f8fad5b-d9cb-469f-a165-70867728950e
```

- T3 tells most agents the id. Where it doesn't, Codex and Hermes still know their own session, which T3 keeps beside the thread (`nativeThreadRef`). Then the line reads `T3-Thread: codex <session>` or `T3-Thread: hermes <session>`.
- A commit is made in one thread and gets one line. Rebased, cherry-picked, amended with `--amend --no-edit` or in an editor, or copied with `-C`, it keeps the one it has, and one without doesn't get any. With `--amend -m` the message is new and names the thread it was written in, because git doesn't tell the hook that it amends.
- Commits squashed in a rebase keep the line of each, also when it is the same one twice: every one of those conversations is part of the result. The command below shows the last. `git log --grep='T3-Thread: <id>'` finds them all.
- Only where `gesso.json` says `"public": false`, at the top level. A project that will be published says `true` from the start, because its history goes along.
- A message typed in an editor gets none. The hook (`hooks/prepare-commit-msg`) would have to write before the message is there, and closing the editor would no longer call the commit off. Nor does a message in which every line starts with `#`, because git may be about to call that one off. That goes for a title such as `#12 Fix the range` too.

`git log --format='%h %s %(trailers:key=T3-Thread,valueonly)'` lists them.

## A project with its own ESLint rules

`join` stops when it finds an ESLint config. Learned from the first two that had one:

- Rename it to `eslint.own.config.mjs`, join, and run it as a quick step: `eslint -c eslint.own.config.mjs --pass-on-unpruned-suppressions .` Without that flag it trips over the counts in `eslint-suppressions.json`, which aren't its own.
- Run it from the folder it was written for. With `-c`, ESLint reads the paths in it from the current folder, and a rule for `src/shared/**` that matches nothing passes. Break one of its rules on purpose to see that it still bites.
- `pnpm test` in an Nx workspace may run only what changed, which on `main` is nothing. Name the project's own test command in `gesso.json`.

## Where it runs

`pnpm install` switches the hooks on in a clone (`"prepare": "node .githooks/switch-on"`), and fails when it can't. Hooks that a clone has already, its own or through `core.hooksPath`, are never switched off: it names them and leaves gesso's off. `pnpm add` in a fresh clone doesn't run `prepare`, so `pnpm gesso check` fails where Git doesn't run the hooks, and `pnpm gesso fix` switches them on. Where `CI` is set, neither fails: nothing is pushed from there.

A push is checked by the gesso that the pushed commit asks for, whatever is checked out. If another one is installed, the push stops.

It runs on Node 22.13, and from 24 on. The start that `join` writes for a new project asks for 24.2.

The push hook runs the quick part on the machine that pushes. After a push to `main`, another machine runs all of it on a clean copy (a private script). gesso itself doesn't use GitHub Actions.

## Adding a rule

A mistake made twice, in any project, becomes a rule here. It goes in `src/rules/` with a test that holds the code that caused it, and a first comment that says when it happened. Use an existing ESLint rule when there is one. A rule about one product's own words or folders stays in that product's `eslint.config.js`.

## Decided against

Both were measured on my projects on 31 December 2026.

- **A check that a new test fails on the old code.** Of 64 commits with code and tests, 53 had tests that did, 20 of them only because the old code lacks something the test loads. Two couldn't be judged. I read eight of the other nine, and none was a bug fix with a test that proves nothing: they were page work, types, wording and shell scripts.
- **Planted bugs (mutation testing) as a check.** The tests of two projects caught 51 of 75, and 11 of the 24 that got through were in the two server files, so once was enough to learn where tests are missing. As a check it is slow: in a larger project, one planted bug took three minutes of tests.

## Releasing

`pnpm build`, commit `dist/` with the source (projects run `dist/`, because Node refuses TypeScript inside `node_modules`), raise `version`, push `main`, and only when that went through tag `v<version>` and push the tag. The hook doesn't look at tags. Projects stay on their pinned version until each one's own check passes on the new one.

To move a project: `pnpm remove gesso`, `pnpm add -D 'github:lucastraba/gesso#v<version>'`, `pnpm install`, `pnpm gesso fix`. Removed first, because `pnpm add` over an older gesso pairs the linter's parser with the project's own TypeScript, and with TypeScript 7 every lint then fails.

MIT © Lucas Traba
