import { observedRecordAnswerPolicy } from '../agent/execution/observedRecordAnswerPolicy';
import {
  hasInternalSummaryTerminology,
  summaryCommunicationGuidance,
  summaryCommunicationIssue,
} from './summaryCommunication';
import { hasMixedSummarySources } from './summarySourceSeparation';
import { createSymptomSummarySchema } from './symptomSummarySchema';
import { summaryResponseGuidance } from './summaryEnvelopeCorrection';
import { SUMMARY_UNCERTAINTY_REASON } from './summaryUncertainty';
import {
  normalizeSummarySections,
  summaryPresentationIssue,
  SUMMARY_PRESENTATION_REASONS,
} from './summaryPresentation';
import type { JsonValue } from '@orot/model-runtime';
import type { TaskResponderContract } from '@orot/agent-runtime';
import { extractPartialJsonStringAtPath } from '@orot/agent-runtime';
import {
  validateDiseaseHypothesisResult,
  canPreviewDiseaseHypothesisSummary,
} from './resultValidation';
import {
  MAX_SYMPTOM_SUMMARY_SECTIONS,
  type DiseaseHypothesisAnalysis,
} from './types';
import { providerDiagnostic } from '../providers/diagnostics';
import { reportSummaryEmptySection } from './summaryEmptySectionDiagnostic';
import {
  summaryLanguageIssue,
  SUMMARY_LANGUAGE_REASONS,
} from './summaryLanguage';
import { applySummaryCoverageNotes } from './summaryCoverageNotes';
import {
  SUMMARY_FACT_REASONS,
  summaryFactIssue,
} from './summaryFactValidation';
import {
  discardUnsupportedSummarySections,
  noteOmittedSummaryContent,
  preparePartialSummaryUncertainty,
} from './summaryPartialValidation';
import { summaryCorrection } from './summaryCorrection';
import { MEDICAL_DOCUMENT_USE_GUIDANCE } from '../healthEvidence/medicalDocumentGuidance';

/** A separately selected factual summary never retries or disguises a refused disease assessment. */
export const symptomSummaryTask: TaskResponderContract<DiseaseHypothesisAnalysis> =
  {
    taskType: 'symptom_record_summary',
    taskVersion: '8',
    requiredToolEvidenceKinds: ['personal_record', 'external_medical'],
    // Every revised request below already includes all current facts; keep tool history as receipts.
    nativeToolResultMode: 'evidence_references',
    ...summaryResponseGuidance,
    allowRankedLocalEvidence: true,
    allowBoundedExternalEvidence: true,
    // Incomplete coverage is disclosed after citation validation; unattributed conflicts still stop the runtime.
    allowPartialEvidence: true,
    systemPrompt:
      summaryCommunicationGuidance +
      observedRecordAnswerPolicy +
      ' ' +
      'Summarize explicit facts in saved medication, dose, activity, step-count, health-measurement and symptom records. This is a factual record summary, not a disease assessment. ' +
      'For this broad summary prefer local-health-context with detail=summary across all available topics. Omit days/window unless the user requested a narrower period so all available imported history is included. Use the app-calculated window without auditing unobserved dates. If unavailable, use the personal-record tool with view=health_overview. Preserve actual dates and units; describe only supplied comparisons. ' +
      'Use a separate concise section for each available record topic, plus separate medical-context sections, up to eight total. Each cited topic must state concrete supplied facts: medication names, measurement values with units, activity counts, and sleep stages or individual intervals. Never substitute an empty heading or a promise that records follow. A missing source display does not make a normalized amount or unit unavailable. ' +
      'Convert clock times to displayTimeZone, or explicitly label the retained source time zone such as UTC. For step_count, count means steps, not occurrences. Express sleep interval durations readably in minutes and seconds. ' +
      'Medication, activity and measurement records are usable without symptom notes, transcripts or photographs. Present confirmed observations first; do not lead with an empty symptom section or claim all evidence is missing. State limits on subjective symptoms, causes and associations only where relevant. ' +
      'Search activity, steps, blood pressure, heart rate, body mass and sleep as well as medications. Do not make the summary medication-only when other relevant facts are available. ' +
      'Also search by topic for imported medical documents such as checkup results, using local-medical-documents when it is available and otherwise the personal-record tool without view=health_overview; health_overview and local-health-context do not include them. Summarize relevant document facts in their own section. ' +
      MEDICAL_DOCUMENT_USE_GUIDANCE +
      ' ' +
      'Distinguish current user-confirmed medication use, Health medication registration, prescription records and individual dose completion. Registration alone does not prove a prescription. Missing dose records never mean unknown medication use or missed doses. For health_context use its computed coverage, daily means and comparisons: no raw category codes, no adding sensor step series, and calendar-day sleep union is not a complete night. For raw sleep samples describe the individual interval. Keep evidence IDs in citation arrays, never prose. ' +
      'Use uncertaintyNotes only for actual interpretive limits, as an array of concise Korean notes; omit it or use an empty array when no limit applies. Do not return a scalar uncertainty field or an English placeholder. Include missingData only when it is necessary for this summary and could not be established through permitted searches; otherwise omit it or use an empty array. ' +
      'Do not create a standalone section that only states missing subjective-symptom coverage. When that limit matters and all supplied clinical records are typed non-symptom records, use coverageNotes=["no_symptom_entries_in_supplied_records"] instead; the app verifies this supplied-subset limit and places it in uncertainty. Omit coverageNotes otherwise. ' +
      'The request includes both a personal-record summary and public medical context explaining the recorded concepts. After searching personal records, use the public medical literature tool for related general concepts. Queries must contain only generic medical concepts, never names, identifiers or verbatim private records. ' +
      'Previously generated artifacts are historical AI interpretations, not independently verified health facts. If used, describe them explicitly as earlier AI output in a separate section and cite the generated artifact. Do not turn their interpretations into observations. ' +
      "Keep record facts and medical context in separate sections. Cite only retrieved publications for medical context. If tool errors, denied consent or insufficient sources prevent completing research, state that actual limitation and do not invent an explanation. Population-level findings never establish this person's diagnosis or cause. " +
      "Do not describe appointment times or locations as symptoms. Do not infer the person's disease, cause, clinical risk or abnormality, or recommend treatment. Distinguish unavailable evidence from negative findings. " +
      'Use exact evidence IDs for every section. Write titles, summaries, uncertaintyNotes and missing information in Korean.',
    resultSchema: createSymptomSummarySchema(),
    createResultSchema: createSymptomSummarySchema,
    createMessages(input) {
      return [
        {
          role: 'user',
          content: JSON.stringify({
            request: input.request,
            // Source timestamps remain exact; the model receives the device's display zone explicitly.
            displayTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
            records: input.evidence.items.map(item => ({
              content: item.content,
              evidenceId: item.evidenceId,
              // Final/correction requests rebuild messages without tool history; retain authoritative provenance.
              sourceKind: item.sourceKind,
              effectiveTime: item.effectiveTime,
            })),
            coverage: input.evidence.coverage,
            outputInstructions:
              'Write section titles, summaries, uncertaintyNotes and missingData in Korean. Omit uncertaintyNotes or use an empty array if no actual interpretive limit applies. Group sections by records.sourceKind: personal_record facts, external_medical context, and historical generated_artifact interpretations must be separate, with supportingEvidence IDs from that kind only. Return contraryEvidence as an empty array. Top-level citations must match the used IDs.',
          }),
        },
      ];
    },
    projectStreamedText(raw) {
      // Show each bounded topic while retaining the unfinished-draft notice and every section's safety guard.
      const summaries = Array.from(
        { length: MAX_SYMPTOM_SUMMARY_SECTIONS },
        (_, index) =>
          extractPartialJsonStringAtPath(raw, [
            'value',
            'sections',
            index,
            'summary',
          ]),
      ).filter(
        (text): text is string =>
          typeof text === 'string' &&
          canPreviewDiseaseHypothesisSummary(text) &&
          !hasInternalSummaryTerminology(text),
      );
      return summaries.length ? summaries.join('\n\n') : undefined;
    },
    correctionInstructionForInvalidResult: summaryCorrection,
    validateResult(value, input) {
      if (
        !value ||
        typeof value !== 'object' ||
        Array.isArray(value) ||
        Object.keys(value).some(
          key => !['sections', 'coverageNotes'].includes(key),
        )
      ) {
        providerDiagnostic('disease', 'validation', 'task_summary_fields');
        return { status: 'invalid', reason: 'Expected summary sections.' };
      }
      // Reuse exact-current-reference and uncertainty validation; the app sets the presentation mode.
      const prepared = preparePartialSummaryUncertainty(
        (value as Record<string, JsonValue>).sections,
      );
      if (prepared.status === 'invalid') {
        providerDiagnostic(
          'disease',
          'validation',
          'task_summary_uncertainty_notes',
        );
        return { status: 'invalid', reason: SUMMARY_UNCERTAINTY_REASON };
      }
      const partial = discardUnsupportedSummarySections(
        normalizeSummarySections(prepared.sections, input),
        input,
      );
      const validated = validateDiseaseHypothesisResult(
        {
          hypotheses: partial.sections,
        } as JsonValue,
        input,
        {
          allowEmptyUncertainty: true,
          maxSections: MAX_SYMPTOM_SUMMARY_SECTIONS,
          // Only closed categories reach the opt-in native sink, never raw validation reasons.
          onInvalid: code =>
            providerDiagnostic('disease', 'validation', `task_summary_${code}`),
        },
      );
      if (validated.status === 'valid') {
        const presentationIssue = summaryPresentationIssue(validated.value);
        if (presentationIssue) {
          providerDiagnostic(
            'disease',
            'validation',
            `task_summary_${presentationIssue}`,
          );
          return {
            status: 'invalid',
            reason: SUMMARY_PRESENTATION_REASONS[presentationIssue],
          };
        }
        if (hasMixedSummarySources(validated.value)) {
          providerDiagnostic('disease', 'validation', 'task_summary_sources');
          return {
            status: 'invalid',
            reason: 'Keep record facts and medical context separate.',
          };
        }
        const factIssue = summaryFactIssue(
          validated.value,
          input.evidence.items,
          issue =>
            providerDiagnostic(
              'disease',
              'validation',
              `task_summary_medication_${issue}`,
            ),
          reportSummaryEmptySection,
        );
        if (factIssue) {
          providerDiagnostic(
            'disease',
            'validation',
            factIssue === 'missing'
              ? 'task_summary_medication'
              : `task_summary_${factIssue}`,
          );
          return {
            status: 'invalid',
            reason: SUMMARY_FACT_REASONS[factIssue],
          };
        }
      }
      // A valid schema alone must not publish an untranslated provider response.
      const languageIssue =
        validated.status === 'valid'
          ? summaryLanguageIssue(validated.value)
          : undefined;
      if (languageIssue) {
        providerDiagnostic(
          'disease',
          'validation',
          `task_summary_language_${languageIssue.field}`,
        );
        providerDiagnostic(
          'disease',
          'validation',
          `task_summary_language_${languageIssue.shape}`,
        );
        return {
          status: 'invalid',
          reason: SUMMARY_LANGUAGE_REASONS[languageIssue.field],
        };
      }
      if (validated.status !== 'valid') return validated;
      const communicationIssue = summaryCommunicationIssue(validated.value);
      if (communicationIssue)
        return { status: 'invalid', reason: communicationIssue };
      const covered = applySummaryCoverageNotes(
        validated.value,
        (value as Record<string, JsonValue>).coverageNotes,
        input.evidence.items,
      );
      if (covered.status !== 'valid') {
        providerDiagnostic('disease', 'validation', 'task_summary_coverage');
        return covered;
      }
      if (partial.omitted || prepared.omitted)
        return noteOmittedSummaryContent(covered.value);
      return {
        ...covered,
        value: { ...covered.value, presentation: 'symptom_summary' },
      };
    },
  };
