# Code size budgets

Each area of the repository has a budget of code lines (#4907, #4908). `CI, release, and quality gate tests` fails a pull request that adds lines beyond a budget and states no reason.

- **Measure**: lines of tracked text files that hold more than white space or a comment. `Format check` requires the formatted form of every maintained file, so the count is the one after the formatter.
- **Areas**: each folder of `apps/mobile/src`, the native code in `apps/mobile/ios`, the rest of `apps/mobile`, each package, `scripts`, and every other top-level folder. Tests and test support are counted beside each area as `(tests)`.
- **Left out**: binary files, dependency lock files, and the records of checks: this file, `docs/code-size-changes/` and [user-features.md](user-features.md).
- **Budget**: the baseline in the table below plus every recorded change in `docs/code-size-changes/`. The table never changes. Each pull request adds its own file, so two pull requests that raise the same area merge without a conflict, and nobody rewrites a number when `main` moves.

## What a pull request needs

Only the lines that the pull request itself adds count. They are measured against the commit of `main` that it merges onto, so lines that others added to `main` never fail it.

1. Merge the current `main`, commit, and list the rows that are needed. The name describes the feature.

   ```sh
   node scripts/ci/code-size.mjs draft consent-layout --pr 123
   ```

   "No area needs a record" means that nothing has to be added.
2. In `docs/code-size-changes/consent-layout.md`, replace every `#0: say what these lines are` with the issue and what the lines are:

   ```md
   # Consent layout

   - Pull request: #123

   | Area | Lines | Reason |
   | --- | ---: | --- |
   | `apps/mobile/src/diet (tests)` | +40 | #120: regression tests of the consent sheet |
   ```

3. Commit the file, then run the check:

   ```sh
   node scripts/ci/code-size.mjs check --base origin/main --pr 123
   ```

After later commits, run `draft` again. It updates the lines and keeps the reasons.

- A raise larger than the lines that the pull request adds to the area fails.
- Tests follow the same rule. Never delete or weaken a test to stay within a budget; state the reason instead.
- The record of a merged pull request stays as it is. A revert also adds its own record.

## Stages of #4907

A pull request of a stage adds `--stage <issue>` to `draft`, which writes `- Stage: #<issue>` into its record. The total of all areas must then go down, the budget of every area that became smaller goes down to its new size, and every area that grows states the code that was moved or merged into it.

## Reading the record

```sh
node scripts/ci/code-size.mjs report
```

The report shows every area, the baseline total, the current total, the lines by which budgets were lowered, the lines that stated raises added, and each raise with its area, lines, pull request, issue and reason. "Lines above a budget that no record states" come from pull requests that merged before this rule or with an old check.

## Baseline

The commit it was measured on is in [#4908](https://github.com/eunsoogi/orot/issues/4908).

| Area | Lines |
| --- | ---: |
| `.github` | 4303 |
| `apps/mobile` | 2491 |
| `apps/mobile (tests)` | 53799 |
| `apps/mobile/ios` | 50773 |
| `apps/mobile/ios (tests)` | 39376 |
| `apps/mobile/src/agent` | 19198 |
| `apps/mobile/src/agent (tests)` | 28972 |
| `apps/mobile/src/aiFeatures` | 63727 |
| `apps/mobile/src/aiFeatures (tests)` | 173984 |
| `apps/mobile/src/appEntry` | 2435 |
| `apps/mobile/src/appEntry (tests)` | 3052 |
| `apps/mobile/src/appointmentReminders` | 2531 |
| `apps/mobile/src/appointmentReminders (tests)` | 5256 |
| `apps/mobile/src/appointments` | 1291 |
| `apps/mobile/src/appointments (tests)` | 1116 |
| `apps/mobile/src/assistantAppearance` | 1790 |
| `apps/mobile/src/assistantAppearance (tests)` | 2859 |
| `apps/mobile/src/backup` | 2040 |
| `apps/mobile/src/backup (tests)` | 2441 |
| `apps/mobile/src/calendar` | 6929 |
| `apps/mobile/src/calendar (tests)` | 6029 |
| `apps/mobile/src/calendarModelSettings` | 1224 |
| `apps/mobile/src/calendarModelSettings (tests)` | 848 |
| `apps/mobile/src/carriedSummary` | 864 |
| `apps/mobile/src/carriedSummary (tests)` | 2501 |
| `apps/mobile/src/conversationTools` | 5094 |
| `apps/mobile/src/conversationTools (tests)` | 3886 |
| `apps/mobile/src/dailyReminders` | 240 |
| `apps/mobile/src/dateSelection` | 128 |
| `apps/mobile/src/dateSelection (tests)` | 625 |
| `apps/mobile/src/diet` | 19743 |
| `apps/mobile/src/diet (tests)` | 32245 |
| `apps/mobile/src/diseaseHypotheses` | 1302 |
| `apps/mobile/src/diseaseHypotheses (tests)` | 835 |
| `apps/mobile/src/encounterReview` | 4228 |
| `apps/mobile/src/encounterReview (tests)` | 9129 |
| `apps/mobile/src/externalMedicalEvidence` | 788 |
| `apps/mobile/src/externalMedicalEvidence (tests)` | 1239 |
| `apps/mobile/src/generatedReports` | 9486 |
| `apps/mobile/src/generatedReports (tests)` | 17249 |
| `apps/mobile/src/healthEvidence` | 16209 |
| `apps/mobile/src/healthEvidence (tests)` | 19239 |
| `apps/mobile/src/healthkit` | 16177 |
| `apps/mobile/src/healthkit (tests)` | 25665 |
| `apps/mobile/src/i18n` | 6448 |
| `apps/mobile/src/i18n (tests)` | 678 |
| `apps/mobile/src/layout` | 7183 |
| `apps/mobile/src/layout (tests)` | 7678 |
| `apps/mobile/src/localDataClear` | 493 |
| `apps/mobile/src/localDataClear (tests)` | 1926 |
| `apps/mobile/src/manualHistory` | 1325 |
| `apps/mobile/src/manualHistory (tests)` | 400 |
| `apps/mobile/src/medicalAppointments` | 4647 |
| `apps/mobile/src/medicalAppointments (tests)` | 7813 |
| `apps/mobile/src/medicalDocuments` | 4027 |
| `apps/mobile/src/medicalDocuments (tests)` | 4790 |
| `apps/mobile/src/memory` | 4911 |
| `apps/mobile/src/memory (tests)` | 18395 |
| `apps/mobile/src/native` | 31 |
| `apps/mobile/src/native (tests)` | 308 |
| `apps/mobile/src/navigation` | 12313 |
| `apps/mobile/src/navigation (tests)` | 16900 |
| `apps/mobile/src/nextVisitQuestions` | 5264 |
| `apps/mobile/src/nextVisitQuestions (tests)` | 4442 |
| `apps/mobile/src/nutritionReference` | 1332 |
| `apps/mobile/src/onboarding` | 2142 |
| `apps/mobile/src/onboarding (tests)` | 1844 |
| `apps/mobile/src/privacy` | 296 |
| `apps/mobile/src/privacy (tests)` | 893 |
| `apps/mobile/src/providers` | 21097 |
| `apps/mobile/src/providers (tests)` | 25839 |
| `apps/mobile/src/rag` | 656 |
| `apps/mobile/src/rag (tests)` | 1736 |
| `apps/mobile/src/ragConversation` | 61039 |
| `apps/mobile/src/ragConversation (tests)` | 113145 |
| `apps/mobile/src/recording` | 7291 |
| `apps/mobile/src/recording (tests)` | 10386 |
| `apps/mobile/src/replyNotifications` | 1077 |
| `apps/mobile/src/replyNotifications (tests)` | 1798 |
| `apps/mobile/src/routes` | 36622 |
| `apps/mobile/src/routes (tests)` | 88086 |
| `apps/mobile/src/storage` | 48722 |
| `apps/mobile/src/storage (tests)` | 73517 |
| `apps/mobile/src/transcription` | 2649 |
| `apps/mobile/src/transcription (tests)` | 2631 |
| `apps/mobile/src/treatmentContext` | 2829 |
| `apps/mobile/src/treatmentContext (tests)` | 2952 |
| `apps/mobile/src/ui` | 2592 |
| `apps/mobile/src/ui (tests)` | 2525 |
| `apps/mobile/src/voiceConversation` | 7989 |
| `apps/mobile/src/voiceConversation (tests)` | 15897 |
| `apps/mobile/src/voiceSettings` | 6250 |
| `apps/mobile/src/voiceSettings (tests)` | 6097 |
| `docs` | 6678 |
| `packages` | 4 |
| `packages/agent-memory` | 1974 |
| `packages/agent-memory (tests)` | 1284 |
| `packages/agent-runtime` | 19699 |
| `packages/agent-runtime (tests)` | 24898 |
| `packages/domain` | 3349 |
| `packages/domain (tests)` | 2652 |
| `packages/eval` | 952 |
| `packages/eval (tests)` | 1907 |
| `packages/model-runtime` | 918 |
| `packages/model-runtime (tests)` | 664 |
| `packages/provider-apple` | 785 |
| `packages/provider-apple (tests)` | 903 |
| `packages/provider-openai` | 7129 |
| `packages/provider-openai (tests)` | 6778 |
| `packages/rag` | 1371 |
| `packages/rag (tests)` | 2030 |
| `packages/storage` | 7258 |
| `packages/storage (tests)` | 10056 |
| `repository root` | 656 |
| `scripts` | 37486 |
| `scripts (tests)` | 63943 |
| `vendor` | 10329 |
| `vendor (tests)` | 888 |
