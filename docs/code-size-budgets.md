# Code size budgets

Each row is the highest number of code lines an area may hold (#4907, #4908). `CI, release, and quality gate tests` fails a pull request when an area exceeds its budget, when a budget rises, or when an area has no budget.

- **Measure**: lines of tracked text files that hold more than white space or a comment. `Format check` requires the formatted form of every maintained file, so the count is the one after the formatter.
- **Areas**: each folder of `apps/mobile/src`, the native code in `apps/mobile/ios`, the rest of `apps/mobile`, each package, `scripts`, and every other top-level folder. Tests and test support are counted beside each area as `(tests)`.
- **Left out**: binary files, dependency lock files, and the two records written by checks, this file and [user-features.md](user-features.md).
- **Lowering a budget**: after a deletion, run `node scripts/ci/code-size.mjs write` and commit the result. Budgets only go down. A new area is possible when the sum of all budgets does not rise.

```sh
node scripts/ci/code-size.mjs report
node scripts/ci/code-size.mjs check --base "$(git merge-base origin/main HEAD)"
```

The baseline and the commit it was measured on are in [#4908](https://github.com/eunsoogi/orot/issues/4908).

| Area | Lines |
| --- | ---: |
| `.github` | 4302 |
| `apps/mobile` | 2491 |
| `apps/mobile (tests)` | 53718 |
| `apps/mobile/ios` | 50752 |
| `apps/mobile/ios (tests)` | 39331 |
| `apps/mobile/src/agent` | 19191 |
| `apps/mobile/src/agent (tests)` | 28972 |
| `apps/mobile/src/aiFeatures` | 63724 |
| `apps/mobile/src/aiFeatures (tests)` | 173548 |
| `apps/mobile/src/appEntry` | 2409 |
| `apps/mobile/src/appEntry (tests)` | 2874 |
| `apps/mobile/src/appointmentReminders` | 2531 |
| `apps/mobile/src/appointmentReminders (tests)` | 5256 |
| `apps/mobile/src/appointments` | 1291 |
| `apps/mobile/src/appointments (tests)` | 1116 |
| `apps/mobile/src/assistantAppearance` | 1786 |
| `apps/mobile/src/assistantAppearance (tests)` | 2859 |
| `apps/mobile/src/backup` | 2028 |
| `apps/mobile/src/backup (tests)` | 2184 |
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
| `apps/mobile/src/diet` | 19688 |
| `apps/mobile/src/diet (tests)` | 31808 |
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
| `apps/mobile/src/healthkit` | 16175 |
| `apps/mobile/src/healthkit (tests)` | 25585 |
| `apps/mobile/src/i18n` | 6427 |
| `apps/mobile/src/i18n (tests)` | 678 |
| `apps/mobile/src/layout` | 7183 |
| `apps/mobile/src/layout (tests)` | 7692 |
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
| `apps/mobile/src/providers` | 21055 |
| `apps/mobile/src/providers (tests)` | 25651 |
| `apps/mobile/src/rag` | 656 |
| `apps/mobile/src/rag (tests)` | 1736 |
| `apps/mobile/src/ragConversation` | 61034 |
| `apps/mobile/src/ragConversation (tests)` | 112971 |
| `apps/mobile/src/recording` | 7291 |
| `apps/mobile/src/recording (tests)` | 10386 |
| `apps/mobile/src/replyNotifications` | 1077 |
| `apps/mobile/src/replyNotifications (tests)` | 1798 |
| `apps/mobile/src/routes` | 36607 |
| `apps/mobile/src/routes (tests)` | 87782 |
| `apps/mobile/src/storage` | 48646 |
| `apps/mobile/src/storage (tests)` | 73060 |
| `apps/mobile/src/transcription` | 2649 |
| `apps/mobile/src/transcription (tests)` | 2631 |
| `apps/mobile/src/treatmentContext` | 2829 |
| `apps/mobile/src/treatmentContext (tests)` | 2952 |
| `apps/mobile/src/ui` | 2592 |
| `apps/mobile/src/ui (tests)` | 2525 |
| `apps/mobile/src/voiceConversation` | 7989 |
| `apps/mobile/src/voiceConversation (tests)` | 15897 |
| `apps/mobile/src/voiceSettings` | 6093 |
| `apps/mobile/src/voiceSettings (tests)` | 5630 |
| `docs` | 6656 |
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
| `packages/provider-openai (tests)` | 6763 |
| `packages/rag` | 1371 |
| `packages/rag (tests)` | 2030 |
| `packages/storage` | 7258 |
| `packages/storage (tests)` | 10056 |
| `repository root` | 656 |
| `scripts` | 37303 |
| `scripts (tests)` | 63596 |
| `vendor` | 10329 |
| `vendor (tests)` | 888 |
