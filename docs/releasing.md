# GitHub source releases

The `Release` workflow publishes a GitHub source release for the version already selected on `main`. It does not build or upload a signed iOS app.

## Dispatch

After the 0.1.0 changes are merged, all 18 protected checks pass on `main`, and `Integration Test` succeeds on `main` for the exact `main` SHA (see [Integration Test evidence](#integration-test-evidence)), the parent maintainer can dispatch **Release** from `main`:

1. Enter the stable version as `MAJOR.MINOR.PATCH`, without a `v` prefix or prerelease suffix. It must match the root `package.json` version and both iOS `MARKETING_VERSION` values. The tag uses that exact input; `0.1.0` creates tag `0.1.0`.
2. Run `dry-run` first. Its summary shows the candidate SHA, current `main` SHA, 18 protected checks, the five trusted workflow runs including the exact-SHA `Integration Test` run, the previous reachable version tag, and the complete generated commit-link list. Dry run makes no tag or release changes.
3. Choose `publish` only after reviewing that summary. The write job repeats the version, `main`, CI, tag, and release checks before it writes.

The workflow uses the workflow's own SHA as its candidate; callers do not provide a source SHA, CI run ID, readiness JSON, or approval claim. For each allowlisted quality, unit, policy and compile workflow, it selects the newest `push` or `workflow_dispatch` run for `main` at that exact commit. If `main` advances during Release verification, rerun Release only after the new SHA has its own successful `Integration Test` run. Each quality, unit, policy and compile workflow must pass its mapped protected jobs exactly once. A newer failed or incomplete eligible run cannot be hidden by an older success. Release dispatches run serially. A tag that already points elsewhere is never moved. If the same exact tag and source already have a published, non-prerelease GitHub Release, a repeat dispatch leaves it unchanged; drafts and prereleases fail closed.

Both modes run the full Swift host regressions, the complete unit suite and a clean iOS app compile after candidate verification, regardless of path selection. These jobs use no selected tests, earlier results or compile cache. Publication requires all of them to succeed.

## Integration Test evidence

`Integration Test` runs the native tests that need a hosted Mac and drive no app UI. Release requires its newest run on `main` at the exact candidate SHA to have completed successfully. The run may come from the daily schedule or from a person who dispatched the workflow on `main`. If the daily run used an earlier commit, dispatch the workflow on the current `main` commit.

- A run on another commit or another branch does not count, and neither does a pull request run.
- A missing, failed, cancelled, skipped or unfinished run stops Release. A newer run that did not succeed is not hidden by an older success on the same commit.
- Fix a failing part. Do not remove it, make it optional or allow it to fail so that a release passes.
- Only runs on GitHub count. A result from a local Mac does not replace them.

UI and end-to-end runs are development evidence. A person may start `E2E Test` before a release, but Release does not read any of its runs, whether they passed or failed.

## Previous version and commit list

The workflow paginates the repository tag list and considers only stable `MAJOR.MINOR.PATCH` tags, including historical `v`-prefixed tags. Annotated tags are peeled to their commit. The previous entry is the greatest lower version whose commit is an ancestor of the candidate; non-version, newer, and unreachable tags are ignored. If no previous reachable version tag exists, the notes list the candidate's full repository history. Ambiguous reachable tags for one version stop publication.

The release body links each commit to its GitHub commit page. It also records that physical-device and real provider/OAuth results remain unverified. CI simulator or synthetic-provider results are not presented as device or real-provider evidence.

## GitHub source versus iOS distribution

A GitHub Release contains the repository source snapshot, tag, and generated notes. This workflow uploads no IPA and does not make the iOS app installable on an iPhone. Simulator builds, XCTest/XCUITest results and their compatibility status checks do not establish a distribution signature. Synthetic account, Calendar or HealthKit results remain distinct from real account and physical-device validation.

Apple documents TestFlight and App Store distribution through App Store Connect and the Apple Developer Program in its [Xcode distribution guide](https://developer.apple.com/documentation/xcode/distributing-your-app-for-beta-testing-and-releases) and [TestFlight overview](https://developer.apple.com/help/app-store-connect/test-a-beta-version/testflight-overview/). The project does not have the paid Apple Developer Program membership or App Store Connect signing/upload setup needed for that route. TestFlight and App Store distribution are deferred to issue #174 for 0.2.0.
