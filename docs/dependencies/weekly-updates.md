# Weekly dependency updates

GitHub Dependabot owns the weekly library update proposals. The
[configuration](../../.github/dependabot.yml) runs each supported ecosystem on
Monday at 02:00 UTC (11:00 KST). Each ecosystem can publish independently of
errors in another. All dependency names and eligible version levels are included.
There is no second package resolver, PR publisher, or automatic merge.

The proposals cover the root pnpm workspace and shared lockfile, the Swift host
package and both Xcode projects, the quality Gemfile and locked gems, and
GitHub Actions dependencies. The bot's update log is the authoritative account
of resolved, current, and failed updates. A lockfile-only npm transitive library
may remain at a compatible version; the supported options do not promise
independent latest-version bumps for every transitive npm dependency.

The npm React Native group matches the runtime, renderer, native bridges and
related development tools before the catch-all library group. This keeps their
proposals together for review, but Dependabot can still produce a partial group
when an update fails. Verify actual peer constraints and the full resolved
cohort before approving a proposal.

## Review all dependencies

The application is to migrate to Dependabot-compatible package systems as a
separate product/build migration. Until that migration is reviewed and shipped,
each weekly review must also examine the libraries that a package update cannot
update independently. The following are temporary compatibility obligations,
not a proposal for an additional automatic updater:

- **pnpm vendor patches:** when Dependabot reports an unused or incompatible
  version-specific patch, preserve the working behavior until a maintained
  upstream release, supported package replacement or app-owned public API can
  replace it without a patch. The migration must remove all external dependency
  patches, not introduce new patches or silently discard existing fixes. Direct
  and transitive React Native, React, Metro, and codegen versions must remain a
  compatible cohort.
- **CocoaPods:** the app's generated native lockfile is not a supported
  Dependabot ecosystem. Reconcile changed React Native or bridge dependencies
  with the existing pinned CocoaPods procedure and review the independent
  trunk dependencies. Validate the resulting lockfile with the existing
  deployment and iOS compile checks.
- **SwiftPM:** update the actual host, app, and OAuth-harness lockfiles
  consistently. The pinned SentencePiece Git revision may require an
  explicit upstream revision review if Dependabot cannot resolve it.
- **ONNX Runtime:** the immutable vendored Swift package and its verified
  original binary archives are not ordinary registry dependencies. Check
  upstream releases and use the [existing provenance procedure](onnxruntime-vendor.md);
  preserve exact commit/tree/blob proofs and official archive checksums.
- **Bundler:** the general support table still lists v2, but upstream Dependabot
  has implemented Bundler 4. Verify the actual job retains the repository's
  locked Bundler version, checksummed gem lock and platforms. Never downgrade
  the toolchain to make an update work.
- **Runtime and executable-tool pins:** review separately using their existing
  documented compatibility and integrity rules. A GitHub Actions dependency
  update must retain exact commit SHA pinning and be reviewed against the
  corresponding upstream release.

Use the actual Dependabot logs to identify and record each held version, its
latest known version, compatibility or provenance reason, and next action.
Do not hide unsupported dependencies behind blanket ignore rules or describe a
partial proposal as proof that every library is current.

## Verification and integration

After the configuration is merged to the default branch, inspect the first
native Dependabot update, or request a check using GitHub's Dependabot controls
if no job is active. An authorized maintainer can also request an individual
configured ecosystem update with the [Dependabot REST API](https://docs.github.com/en/rest/dependabot/updates).
For example, to check the root pnpm workspace:

```sh
gh api --method POST repos/eunsoogi/orot/dependabot/updates -f package_ecosystem=npm -f directory=/
```

The API returns an unfinished or very recent existing job rather than creating
a duplicate. A request for any configured directory checks every directory in
that entry. Inspect the actual published pull requests from each entry, or a
no-update/error outcome, and the exact lockfile changes. Configuration validation
alone does not establish that GitHub's update service ran successfully.

Dependabot PRs use the existing required quality, unit, host and iOS compile
checks and repository protection. Do not weaken these checks or grant
additional credentials to Dependabot-triggered workflows. Review and correct
the generated PR's metadata, dependency compatibility, generated locks,
vendor/patch integrity and required checks before merging through normal
protection. Native or device-specific acceptance remains separate.

References: [supported ecosystems](https://docs.github.com/en/code-security/reference/supply-chain-security/supported-ecosystems-and-repositories),
[grouping options](https://docs.github.com/en/code-security/reference/supply-chain-security/dependabot-options-reference#groups),
[configuration options](https://docs.github.com/en/code-security/reference/supply-chain-security/dependabot-options-reference),
[SwiftPM Xcode support](https://github.blog/changelog/2026-03-31-dependabot-now-supports-xcode-projects-using-swiftpm-with-xcodeproj-manifests/),
[Bundler 4 support](https://github.com/dependabot/dependabot-core/pull/15180),
and [pnpm patch failures](https://github.com/dependabot/dependabot-core/pull/16741).
