import type { LanguageModelMessage } from '@orot/model-runtime';
import type { TaskResponderContract } from '@orot/agent-runtime';
import { observedRecordAnswerPolicy } from '../execution/observedRecordAnswerPolicy';
import { QUESTION_DECISION_RELEVANCE_REASON } from './questionDecisionRelevance';
import type {
  VisitQuestionResponderInput,
  VisitQuestionTaskResult,
} from './taskContract';
import {
  createVisitSelectionResultSchema,
  expandVisitClarificationSelection,
  visitClarificationIds as clarificationIds,
} from './clarificationSelection';
import {
  UNKNOWN_QUESTION_EVIDENCE_REASON,
  UNSUPPORTED_QUESTION_FACTS_REASON,
  unknownEvidenceCorrection,
} from './taskValidation';
import { visitEvidenceLookupMessages } from './taskPrompt';

const boundedVisitSystemPrompt = [
  'Draft 1–5 distinct questions on symptom impact, evaluation, management tradeoffs, monitoring or follow-up. Favor concerns, meaningful changes and plans. No filler, audits, medicine lists, unexplained ranges or trivial sleep changes. Ask about tests only for a concern or unresolved evaluation.',
  'If unsupported, return needs_clarification; ask one focused visit-goal question if useful. Distinguish unavailable evidence from no useful finding; do not claim records are missing or care unnecessary. Use supplied evidence only: no diagnosis, treatment, dose changes or invention. Prior AI interpretations are historical; ranked excerpts prove neither completeness nor absence.',
  'Single values, ordinary variation, mismatched times, partial coverage or missing sources establish no trend, abnormality or conflict. Ask about explicit reliability concerns, documented errors or material conflicts without picking a side.',
  'confirmed_fact: 1–3 exact evidenceIds. clarification: kind, priority and distinct offered clarificationId only. One concise Korean sentence per question or rationale. End questions with exactly one question mark. No IDs in prose; cite only the unique IDs used.',
  'Copy exact necessary dates, values and full units. Never round, convert, compute or invent thresholds. Otherwise omit numbers.',
  'Read relevant medicines, measurements, activity, sleep and symptoms together for broad prep; detail=weekly for comparisons. Keep focused requests narrow. Check coverage and conflicts. Follow only material gaps; never reconfirm. Partial or unsearched is not absent; raw results are not trends.',
  'Heart rate: read activityContext for the full range. workout_overlap is timing, not cause/normality. no_recorded_workout_overlap does not prove rest; unknown is not inactivity or refusal. Keep samples; a lone maximum is not persistent.',
  'Medication: separate registration, prescription, confirmed use and dose events. not_registered is known schedule absence, not unavailable/nonuse. Missing labels preserve positive evidence. Catalog/prescriptions cannot establish use or nonuse elsewhere. Infer no prescriptions, missed doses or future adherence. Ask about meaningful change or clinical relevance.',
  'Sleep: use computed duration/stage labels, not codes; respect missing days and overlapping sensors.',
].join('\n');

/** A fresh bounded analysis uses the separately versioned app-owned clarification-ID wire. */
export function boundedVisitQuestionTask(
  task: TaskResponderContract<VisitQuestionTaskResult>,
): TaskResponderContract<VisitQuestionTaskResult> {
  return {
    ...task,
    taskVersion: '2',
    recoverInitialNativeReadError: true,
    allowPortableRevisionFinalization: true,
    requiredEvidenceLookupMessages: visitEvidenceLookupMessages,
    systemPrompt: `${boundedVisitSystemPrompt} ${observedRecordAnswerPolicy}`,
    createResultSchema: createVisitSelectionResultSchema,
    createMessages(
      input: VisitQuestionResponderInput,
    ): readonly LanguageModelMessage[] {
      // Ephemeral aliases preserve exact citation matching without exposing local record IDs.
      const evidence = input.evidence.items.map(item => ({
        evidenceId: item.evidenceId,
        sourceKind: item.sourceKind,
        effectiveTime: item.effectiveTime,
        reviewState: item.reviewState,
        content: item.content,
      }));
      return [
        {
          role: 'user',
          content: [
            `Request: ${input.request}`,
            `Appointment and user context: ${JSON.stringify(input.context ?? null)}`,
            `Available evidence: ${JSON.stringify(evidence)}`,
            `Record conflicts: ${JSON.stringify(input.evidence.conflicts)}`,
            `Search coverage and limits: ${JSON.stringify(input.evidence.coverage)}`,
            `Offered app clarification IDs: ${JSON.stringify(clarificationIds(input))}`,
          ].join('\n'),
        },
      ];
    },
    correctionInstructionForInvalidResult(reason: string): string | undefined {
      if (reason === QUESTION_DECISION_RELEVANCE_REASON)
        return 'Rewrite only supported, useful clinician decisions about management, symptom impact, evaluation choices or follow-up. Do not turn ordinary variation or missing comparability into a demand to verify the record. Preserve explicitly documented measurement errors or actual conflicts and the user’s explicit reliability question. Omit unrelated generic testing questions. Never invent a concern or pad a count; if no useful topic remains, return needs_clarification with one focused visit-goal question. Preserve all clinical, citation, consent and uncertainty constraints.';
      // All corrections share one retry and the original budget, consent and freshness checks.
      // Keep each measurement and unit from the same cited item; validation never converts units.
      // Unsafe copy remains terminal.
      if (reason === UNKNOWN_QUESTION_EVIDENCE_REASON)
        return unknownEvidenceCorrection;
      if (reason === 'An uncited clarification must use app-owned wording.')
        return 'Rewrite the response. For each clarification, select a distinct offered clarificationId without prose or evidenceIds. Keep confirmed facts supported by their cited records and obey all other constraints.';
      if (
        reason ===
        'Conflicting or absent evidence requires clarification-only questions.'
      )
        return 'Rewrite with only useful clarifications selected by offered clarificationId, without a minimum count; if none is useful, return needs_clarification. Do not assert or cite either side of a conflict; return an empty citations array.';
      if (reason === UNSUPPORTED_QUESTION_FACTS_REASON)
        return 'Correct date, value or unit errors using the same evidence. Copy exact dates from appointment context or cited evidence and each number with its complete unit verbatim from the same cited item; preserve the unit spelling and symbol. Do not round, convert, calculate or invent thresholds. Omit unnecessary or unsupported numbers. Keep concise Korean questions, uncertainty, citations and clinical safety. Return only the requested JSON.';
      if (reason !== 'A visit question must end with a question mark.')
        return undefined;
      return 'Rewrite each questionText as one concise Korean question ending with exactly one question mark. Preserve exact evidenceIds, uncertainty and clinical safety. Return only the requested JSON.';
    },
    validateResult(value, input, citations) {
      // Expand only a currently offered app-owned choice; keep the original
      // validator and its exact alias owner for all dated clinical evidence.
      return task.validateResult(
        expandVisitClarificationSelection(value, input),
        input,
        citations,
      );
    },
  };
}
