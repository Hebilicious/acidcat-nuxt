# Engineering rules

This repository holds `@hebilicious/acidcat-nuxt` (`modules/acidcat`), a Nuxt 4.7+ / Nuxt 5 module for [AcidCat](https://github.com/Hebilicious/acidcat) supporting both `@acid-cat/core-ts` and `@acid-cat/core-effect`. Read `modules/acidcat/AGENTS.md` before changing the module.

## Layout

- Everything Nuxt lives in `modules/acidcat/`: its `.nuxt`, `tsconfig.json`, playground, fixtures, TypeScript 6, and moon tasks. The root holds only repository-wide tooling and lists modules through `modules/*` in `pnpm-workspace.yaml` and `.moon/workspace.yml`.

## Tooling

- Every operation is a moon task in the `moon.yml` of the project it belongs to; the root `moon.yml` holds only repository-wide checks and `verify`. Do not add `package.json` scripts. Run `moon run <project>:<task>`, and find tasks with `moon query tasks`; use `pnpm` directly only for dependency management.
- Every dependency is pinned exactly, once, in a catalog in `pnpm-workspace.yaml`: `catalog` for the repository's tooling, `catalogs.nuxt-module` for what the module uses. Packages name `catalog:` or `catalog:nuxt-module`.
- TypeScript only: no JavaScript files, no `any`, no `@ts-ignore`. Vue components use `<script setup lang="ts" vapor>`.
- `oxlint` lints with Ultracite's presets plus the vendored anti-slop rules (`tools/oxlint/anti-slop`), and `oxfmt` formats with Ultracite's settings; `vize` formats and lints Vue. Do not introduce ESLint or Prettier. A rule is disabled only on the line it concerns, with its reason after `--`.
- Treat request, storage and file data as `unknown` and check it before it becomes a typed value. Mark the place that does so with a `BOUNDARY:` comment, and justify every type assertion with `SAFETY:`.
- `hk` checks each commit message with gommage, formatting on commit, and lint and type checks on push. Install it with `moon run app:hooks-install`, and fix what it reports instead of bypassing it.
- Commits and pull requests carry no AI attribution. `moon run app:authorship-fix -- <range>` strips it from commits that already have it.

## Evidence

- `moon run app:verify` runs every check and every proof; CI runs exactly that.
- A module's behaviour is proven by its tests booting a real Nuxt app from `playground/` or `test/fixtures`. Tests fail only for a reason a change controls: no wall-clock budgets, no retries, no widened expectations to reach green.

## Working in the repository

- Use Git to inspect every change: `git status` before editing and `git diff` afterwards. Preserve unrelated work and never run destructive Git commands.
- Temporary files go in `.tmp/` under a name of your own; delete only that name when you finish.

## Branches and pull requests

- Never work directly on `main`. Every change reaches `main` through a pull request, merged with a squash merge; the pull request title becomes the commit on `main` and follows Conventional Commits, which release-please reads.
- Each task gets its own branch and its own worktree in `.worktrees/<branch>`, created from an up-to-date `main` with `git worktree add .worktrees/<branch> -b <branch> main`; run `pnpm install` in it and do all the work there.
- Push the branch and open the pull request with `gh pr create --base main --head <branch>`.
- A human reviews each pull request. Merge only after the human accepts the work, or when the human's current message explicitly says to merge without review.
- After the merge, update the main checkout with `git -C <repository root> pull --ff-only origin main` and remove the worktree with `git worktree remove .worktrees/<branch>`.

## Releases

release-please opens a release pull request on `main`; merging it tags `acidcat/vX.Y.Z`, which starts `.github/workflows/release-acidcat.yml` to publish `@hebilicious/acidcat-nuxt` to npm with OIDC trusted publishing.
