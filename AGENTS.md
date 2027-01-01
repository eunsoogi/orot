# Repository instructions

This file applies to the entire repository and all subdirectories. System, developer, and direct user instructions take precedence over these instructions. More deeply nested `AGENTS.md` files override this file within their subtree. If no stable rule is specific to a subtree, MUST NOT create a separate `AGENTS.md` file.

## Structure and source-of-truth documentation

- The iOS app is in `apps/mobile/`, and shared workspace packages are in `packages/*/`.
- [`README.md`](README.md) is the source of truth for the product overview and user-facing features; [`docs/development.md`](docs/development.md) is the source of truth for the development environment and check procedures (`MUST`).
- [`docs/code-quality.md`](docs/code-quality.md) is the source of truth for quality-check scope and tools; [`docs/releasing.md`](docs/releasing.md) is the source of truth for release verification, and `.github/workflows/release.yml` and the implementations in `scripts/release/` are the source of truth for its actual behavior (`MUST`). Do not copy detailed procedures into this file (`MUST NOT`).

## Naming

- Filenames, code identifiers, test scenarios, accessibility identifiers, and application strings MUST describe their feature, domain, or behavior. They MUST NOT embed issue numbers or use issue-specific prefixes.
- Issue references MUST remain in GitHub metadata or documentation where they provide traceability, rather than becoming implementation names or runtime dependencies.

## Screen continuity

- Keep displayed content, drafts, selection, scroll and open controls unchanged through inactivity, the app switcher, backgrounding, locking and return. Never hide or clear settled content or reread it just because the app resumed.
- Pause protected work while locked. Resume unfinished loading safely and check access when an action is taken. Apply actual deletion, hiding, data clear, consent withdrawal, account or source change, and newer data without waiting for foreground.
- Keep running recordings continuous and paused recordings paused, with the same audio, identity and elapsed time. Keep Live microphone rules independent and retain its displayed transcript until dismissal or actual revocation.
- When adding an app-state or protected-data observer, cover both retained display and action guards with transition tests.

## Changes and verification

- Before starting work, confirm the current changes and requested scope (MUST). Edit only the files needed within the assigned scope and preserve other contributors' changes (MUST). Do not include unrelated changes (MUST NOT).
- Test selection, required evidence, Simulator preflight and lifecycle, and result reuse MUST follow the canonical [testing policy](TEST.md).
- Verification MUST maximize coverage through unit and integration tests wherever they can faithfully prove the required behavior. UI tests MUST be limited to requirements that can only be faithfully verified through the actual UI or operating-system surface.
- On a shared local development host, Git working copies, the pnpm store, `node_modules` reuse, native build output, local check load, and retention and cleanup handoff MUST follow the [local disk section](docs/development.md#로컬-디스크와-작업-사본-공유) of the development documentation. Do not create a full clone, a copied `.git` directory, or a per-task package store, and do not rebuild a product when a valid reusable product with the same source revision, configuration, SDK, signing, and target exists under the [testing policy](TEST.md) (MUST NOT). Do not treat a working directory as orphaned only because its owner is missing from the agent list or shows a ready state (MUST NOT). Cleanup MUST follow the cleanup safety criteria in that section.
- Use [development documentation](docs/development.md) for environment setup, executable check and Simulator procedures, and source line checks. Use [code quality documentation](docs/code-quality.md) for quality-check scope, tools, and formatting follow-up. Use [iOS validation coverage](docs/ios-validation.md) for requirement mappings and revision-scoped evidence. Use [release documentation](docs/releasing.md) for release acceptance.

## Dependency package systems

- All external libraries and build dependencies MUST be declared through maintained, versioned packages in standard Dependabot-supported package systems, with the package manager's normal resolution and lockfiles. The only authorized library package managers are pnpm, Swift Package Manager, and Bundler. Migrate existing CocoaPods dependencies to SwiftPM and do not add new CocoaPods dependencies. Do not introduce Bazel, Cargo, or any additional package manager unless the owner explicitly changes this policy. GitHub Actions' native Dependabot ecosystem is automation, not an additional library package manager. Keep the repository's official weekly Dependabot update configuration and review its actual proposals through the required checks.
- External library replacements MUST use the original project or maintainer's official published, versioned package or documented first-party platform APIs. Unofficial forks, repackaged distributions and reimplementations of an external library MUST NOT substitute for its official distribution. The sole exception is the already selected IMG.LY ONNX Runtime SwiftPM package while Microsoft's official SwiftPM package is unavailable; prefer Microsoft's official package once it is restored and verified. No other exceptions are authorized.
- Authors MUST NOT patch, overlay, or modify external dependencies (including direct edits to `node_modules`), copy or vendor external library sources or binaries, use git submodules or raw revision-only/manual linkage for libraries, or introduce custom dependency fetch, resolution, or update mechanisms outside the supported package system. Do not work around these restrictions when a package or compatible release is unavailable (MUST NOT).
- Migrate existing nonconforming dependencies without dropping functionality, security, privacy, accessibility, data compatibility, or provenance and license checks. Track unresolved migrations explicitly. Normal app-owned integrations using public platform APIs and checksum-pinned non-library model, data, and toolchain assets are distinct from external library dependencies and MUST NOT be used to disguise a library-package workaround.

## Reuse and shared modules

- [`docs/code-reuse.md`](docs/code-reuse.md) is the source of truth for when to share code, where shared code lives, and the duplication checks (`MUST`). Do not copy its detailed rules into this file (`MUST NOT`).
- Before adding a component, hook, formatter, storage query, native bridge call, or test helper, authors MUST search the shared locations listed in that document and reuse or extend what exists. Authors MUST NOT copy existing code into a new file, including when splitting a file to satisfy the source line policy.
- Each native module MUST be read through one TypeScript wrapper file. Code MUST NOT access `NativeModules.<Name>` directly; the shared-module lint rules enforce this.
- Mocks and fixtures for the same module MUST come from the shared test-support locations. Tests MUST NOT redefine them inline when a shared one exists.
- Intentional duplication MUST carry the marker and reason defined in that document.

## Pull request requirements

- Pull request (PR) titles and bodies MUST be written in English. This requirement applies to PR metadata and MUST NOT change the existing language of Korean product documentation.
- Repository documentation and PR titles and bodies MUST use clear, natural prose, ordinary punctuation, and standard Markdown. They MUST NOT use unnecessary special characters or decorative symbols; meaningful code syntax, identifiers, commands, and URLs MUST be preserved.
- PR titles MUST follow the existing Conventional Commit convention, using `type(scope): description` or `type: description`. The type and description MUST be nonempty; scope is optional.
- An issue-owned PR MUST include an accurate closing reference to its issue, such as `Fixes #<issue-number>`, and MUST use the correct assignee, milestone, and applicable existing `type/*`, `area/*`, and `priority/*` labels.
- PR bodies MUST include a `Reuse check` section that states what was searched, which shared code was reused, extended, or added, and any intentional duplication with its reason, or `None`.
- After creating or updating an issue-owned PR, MUST use authenticated GitHub readback to verify its title and body, assignee, milestone, applicable labels, linked issue and closing reference, base branch, head branch and commit, and open/draft state before reporting completion or handing it off.
- PRs with incomplete required validation MUST remain drafts. When editing a PR body, preserve the PR's existing metadata and state, and verify them again afterward (`MUST`).

## Code comments

- Authors who write or modify code MUST add or update relevant, useful comments. Comments MUST explain the role and implementation intent of a function or module and, where applicable, non-obvious algorithms, domain constraints, time zones, durations or units, permission, consent or privacy boundaries, failure and recovery handling, and assumptions or limitations of external systems.
- Comments MUST explain reasons, invariants, or boundaries that are not clear from the code. Do not merely repeat the code or leave comments that no longer match the changed behavior (`MUST NOT`).
- Reviewers MUST check that changed code and its related comments agree. Do not put unsupported guarantees, secrets, credentials, or personal health information in comments (`MUST NOT`).
