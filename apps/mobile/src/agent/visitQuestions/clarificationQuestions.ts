import { t } from '../../i18n';

/** App-owned wording cannot introduce a patient's unrecorded history. The model selects
 * the relevant gaps; a person can revise the resulting questions during review.
 * Prompt, display and exact-pair validation share this one catalog-backed list.
 * The shipped Korean-only catalog must preserve these safety-boundary values verbatim. */
export const clarificationKeys = [
  'careOptions',
  'symptomReview',
  'testingPurpose',
  'carePlan',
  'preparationRecords',
  'unconfirmedResults',
  'conflictingRecords',
  'medicationInformation',
  'symptomTiming',
  'visitPreparation',
  'followUp',
  'additionalTesting',
] as const;

export const clarificationQuestions = clarificationKeys.map(key => ({
  questionText: t(`nextVisit.clarification.${key}.question`),
  rationale: t(`nextVisit.clarification.${key}.rationale`),
}));

export function isKnownClarification(
  questionText: string,
  rationale: string,
): boolean {
  return clarificationQuestions.some(
    item => item.questionText === questionText && item.rationale === rationale,
  );
}

/** A missing or partial search is not proof of a record discrepancy. Keep legacy
 * pairs valid for saved drafts, but offer record reconciliation only for actual conflicts.
 * Conditional clinical questions do not assert symptoms, diagnoses or treatment use. */
export function clarificationQuestionsForEvidence(hasConflicts: boolean) {
  return clarificationQuestions.filter(
    item =>
      // Keep saved exact pairs valid, but do not offer logistical filler for new clinical drafts.
      ![
        'unconfirmedResults',
        'preparationRecords',
        'medicationInformation',
        'visitPreparation',
      ].some(
        key =>
          item.questionText ===
          t(
            `nextVisit.clarification.${key}.question` as Parameters<
              typeof t
            >[0],
          ),
      ) &&
      (hasConflicts ||
        item.questionText !==
          t('nextVisit.clarification.conflictingRecords.question')),
  );
}
