# Code size budgets

Each area of the repository has a budget of code lines (#4907, #4908). `CI, release, and quality gate tests` fails a pull request that adds lines beyond a budget and states no reason.

- **Measure**: lines of tracked text files that hold more than white space or a comment. `Format check` requires the formatted form of every maintained file, so the count is the one after the formatter. The TypeScript parser finds the comments of scripts. In every other language each line is read alone: only a line that is a whole comment is left out, and a comment over several lines counts.
- **Areas**: each folder of `apps/mobile/src`, the native code in `apps/mobile/ios`, the rest of `apps/mobile`, each package, `scripts`, and every other top-level folder. Tests and test support are counted beside each area as `(tests)`.
- **Left out**: images and models, the dependency lock files by their exact paths, the record files directly in `docs/code-size-changes/`, and the rows of the tables in this file and in [user-features.md](user-features.md). The other text of both files counts.
- **Budget**: the baseline in the table below plus every recorded change in `docs/code-size-changes/`. The table never changes. Each pull request adds its own file, so two pull requests that raise the same area merge without a conflict, and nobody rewrites a number when `main` moves.

## What a pull request needs

Only the lines that the pull request itself adds count. They are measured against the commit of `main` that it merges onto, so lines that others added to `main` never fail it.

1. Merge the current `main`, commit, and list the rows that are needed. The name describes the feature.

   ```sh
   node scripts/ci/code-size.mjs draft consent-layout --pr 123
   ```

   "No area or item needs a record" means that nothing has to be added. When one reason covers every row, add `--reason "#120: regression tests of the consent sheet"`.
2. In `docs/code-size-changes/consent-layout.md`, replace every `#0: say what these lines are` with the issue and what the lines are:

   ```md
   # Consent layout

   - Pull request: #123

   | Area | Lines | Reason |
   | --- | ---: | --- |
   | `apps/mobile/src/diet (tests)` | +40 | #120: regression tests of the consent sheet |
   | `texts: diet.consent.old` | removed | #120: the notice names each item instead |
   ```

3. Commit the file, then run the check:

   ```sh
   node scripts/ci/code-size.mjs check --base origin/main --pr 123
   ```

After later commits, run `draft` again. It updates the lines and keeps the reasons.

- A raise states exactly the lines beyond the budget, which are never more than the pull request adds. An area below its budget needs none.
- A budget is lowered to the new size of the area at most. When `main` moves an area meanwhile, `draft` writes the current number.
- An item of [user-features.md](user-features.md) that leaves the list is `removed`, and one that no longer names a test is `none`. The reason for `none` says why no test can show the item. For a changed wording, the old action is `removed` and the new one is listed. An item that the pull request leaves alone has no row.
- A record holds nothing besides its title, the two facts and the rows, because it is not counted.
- Tests follow the same rule. Never delete or weaken a test to stay within a budget; state the reason instead.
- The record of a merged pull request stays as it is. A revert also adds its own record.

## Stages of #4907

A pull request of a stage adds `--stage <issue>` to `draft`, which writes `- Stage: #<issue>` into its record. The total of all areas must then go down, the budget of every area that became smaller goes down to its new size, and every area that grows states all of its new lines as code that was moved or merged into it. No item of the feature list changes from a test to `none`.

## Reading the record

```sh
node scripts/ci/code-size.mjs report
```

The report shows every area, the baseline total, the current total, the lines by which budgets were lowered, the lines that stated raises added, and each raise with its area, lines, pull request, issue and reason. "Lines above a budget that no record states" come from pull requests that merged before this rule or with an old check.

## Baseline

The baseline is measured on commit `4d753b7366aa20ac37838d59eabb841509fa3143`.

| Area | Lines |
| --- | ---: |
| `.github` | 4403 |
| `apps/mobile` | 2479 |
| `apps/mobile (tests)` | 48542 |
| `apps/mobile/ios` | 52437 |
| `apps/mobile/ios (tests)` | 38870 |
| `apps/mobile/src/agent` | 18826 |
| `apps/mobile/src/agent (tests)` | 28776 |
| `apps/mobile/src/aiFeatures` | 65703 |
| `apps/mobile/src/aiFeatures (tests)` | 177474 |
| `apps/mobile/src/appEntry` | 2572 |
| `apps/mobile/src/appEntry (tests)` | 3241 |
| `apps/mobile/src/appointmentReminders` | 2531 |
| `apps/mobile/src/appointmentReminders (tests)` | 5258 |
| `apps/mobile/src/appointments` | 1291 |
| `apps/mobile/src/appointments (tests)` | 1116 |
| `apps/mobile/src/assistantAppearance` | 1791 |
| `apps/mobile/src/assistantAppearance (tests)` | 2837 |
| `apps/mobile/src/backup` | 2051 |
| `apps/mobile/src/backup (tests)` | 2246 |
| `apps/mobile/src/calendar` | 6929 |
| `apps/mobile/src/calendar (tests)` | 5888 |
| `apps/mobile/src/calendarModelSettings` | 1224 |
| `apps/mobile/src/calendarModelSettings (tests)` | 848 |
| `apps/mobile/src/carriedSummary` | 864 |
| `apps/mobile/src/carriedSummary (tests)` | 2501 |
| `apps/mobile/src/conversationTools` | 5134 |
| `apps/mobile/src/conversationTools (tests)` | 3436 |
| `apps/mobile/src/dailyReminders` | 240 |
| `apps/mobile/src/dateSelection` | 205 |
| `apps/mobile/src/dateSelection (tests)` | 627 |
| `apps/mobile/src/diet` | 19428 |
| `apps/mobile/src/diet (tests)` | 33835 |
| `apps/mobile/src/diseaseHypotheses` | 1302 |
| `apps/mobile/src/diseaseHypotheses (tests)` | 831 |
| `apps/mobile/src/encounterReview` | 4228 |
| `apps/mobile/src/encounterReview (tests)` | 9146 |
| `apps/mobile/src/externalMedicalEvidence` | 797 |
| `apps/mobile/src/externalMedicalEvidence (tests)` | 1274 |
| `apps/mobile/src/generatedReports` | 9669 |
| `apps/mobile/src/generatedReports (tests)` | 18358 |
| `apps/mobile/src/healthEvidence` | 22287 |
| `apps/mobile/src/healthEvidence (tests)` | 21091 |
| `apps/mobile/src/healthkit` | 16177 |
| `apps/mobile/src/healthkit (tests)` | 25602 |
| `apps/mobile/src/i18n` | 6259 |
| `apps/mobile/src/i18n (tests)` | 692 |
| `apps/mobile/src/layout` | 7365 |
| `apps/mobile/src/layout (tests)` | 7599 |
| `apps/mobile/src/localDataClear` | 493 |
| `apps/mobile/src/localDataClear (tests)` | 1930 |
| `apps/mobile/src/manualHistory` | 1325 |
| `apps/mobile/src/manualHistory (tests)` | 400 |
| `apps/mobile/src/medicalAppointments` | 4647 |
| `apps/mobile/src/medicalAppointments (tests)` | 7812 |
| `apps/mobile/src/medicalDocuments` | 4027 |
| `apps/mobile/src/medicalDocuments (tests)` | 4816 |
| `apps/mobile/src/memory` | 4946 |
| `apps/mobile/src/memory (tests)` | 18224 |
| `apps/mobile/src/native` | 31 |
| `apps/mobile/src/native (tests)` | 55 |
| `apps/mobile/src/navigation` | 12313 |
| `apps/mobile/src/navigation (tests)` | 16758 |
| `apps/mobile/src/nextVisitQuestions` | 5264 |
| `apps/mobile/src/nextVisitQuestions (tests)` | 4557 |
| `apps/mobile/src/nutritionReference` | 1332 |
| `apps/mobile/src/onboarding` | 2142 |
| `apps/mobile/src/onboarding (tests)` | 1844 |
| `apps/mobile/src/privacy` | 407 |
| `apps/mobile/src/privacy (tests)` | 1343 |
| `apps/mobile/src/providers` | 21532 |
| `apps/mobile/src/providers (tests)` | 26137 |
| `apps/mobile/src/rag` | 663 |
| `apps/mobile/src/rag (tests)` | 1994 |
| `apps/mobile/src/ragConversation` | 61131 |
| `apps/mobile/src/ragConversation (tests)` | 114656 |
| `apps/mobile/src/recording` | 7257 |
| `apps/mobile/src/recording (tests)` | 9934 |
| `apps/mobile/src/replyNotifications` | 1091 |
| `apps/mobile/src/replyNotifications (tests)` | 1798 |
| `apps/mobile/src/routes` | 37620 |
| `apps/mobile/src/routes (tests)` | 90643 |
| `apps/mobile/src/storage` | 53232 |
| `apps/mobile/src/storage (tests)` | 77617 |
| `apps/mobile/src/transcription` | 2649 |
| `apps/mobile/src/transcription (tests)` | 2606 |
| `apps/mobile/src/treatmentContext` | 2829 |
| `apps/mobile/src/treatmentContext (tests)` | 2958 |
| `apps/mobile/src/ui` | 2606 |
| `apps/mobile/src/ui (tests)` | 2584 |
| `apps/mobile/src/voiceConversation` | 7989 |
| `apps/mobile/src/voiceConversation (tests)` | 15880 |
| `apps/mobile/src/voiceSettings` | 6264 |
| `apps/mobile/src/voiceSettings (tests)` | 6064 |
| `docs` | 6417 |
| `packages` | 4 |
| `packages/agent-memory` | 1959 |
| `packages/agent-memory (tests)` | 1295 |
| `packages/agent-runtime` | 20276 |
| `packages/agent-runtime (tests)` | 25527 |
| `packages/domain` | 3349 |
| `packages/domain (tests)` | 2652 |
| `packages/eval` | 952 |
| `packages/eval (tests)` | 462 |
| `packages/model-runtime` | 952 |
| `packages/model-runtime (tests)` | 717 |
| `packages/provider-apple` | 748 |
| `packages/provider-apple (tests)` | 903 |
| `packages/provider-openai` | 7092 |
| `packages/provider-openai (tests)` | 6772 |
| `packages/rag` | 1384 |
| `packages/rag (tests)` | 2063 |
| `packages/storage` | 7268 |
| `packages/storage (tests)` | 10029 |
| `repository root` | 694 |
| `scripts` | 35237 |
| `scripts (tests)` | 18502 |
| `vendor` | 7580 |
