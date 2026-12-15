import type { EvidenceItem, TaskResponderInput } from '@orot/agent-runtime';
import type { JsonObject, LanguageModelMessage } from '@orot/model-runtime';
import { isObject } from '../../ragConversation/taskHistory';
import { compactSummaryMedicationPromptRows } from './healthSummaryMedicationPresentation';
import {
  compactScopedMedicationSchema,
  scopedMedicationPrompt,
} from './healthSummaryScopedMedication';

const prefix = 'health_context: ';

/** A closed singleton's app-owned ordinal selector cannot emit medication
 * prose. The immutable source and full period coverage stay on the merge. */
export function compactClosedMedicationMessages(
  input: TaskResponderInput,
  schema: JsonObject,
  source: EvidenceItem | undefined,
): readonly LanguageModelMessage[] | undefined {
  const properties = schema.properties;
  if (
    !source ||
    input.evidence.items.length !== 1 ||
    input.evidence.items[0] !== source ||
    !source.content.startsWith(prefix) ||
    !isObject(properties) ||
    Object.keys(properties).some(
      key => key !== 'recordSummaries' && key !== 'coverageNotes',
    ) ||
    compactScopedMedicationSchema(schema, source.evidenceId) === schema
  )
    return;
  const selections = properties.recordSummaries;
  if (
    !isObject(selections) ||
    !isObject(selections.properties) ||
    Object.keys(selections.properties).length !== 1
  )
    return;
  try {
    const facts: unknown = JSON.parse(source.content.slice(prefix.length));
    if (
      !isObject(facts) ||
      facts.topic !== 'medications' ||
      !Array.isArray(facts.medications) ||
      !isObject(facts.period) ||
      !Array.isArray(facts.limitations) ||
      Object.hasOwn(facts, 'doseHistory')
    )
      return;
    const output = compactSummaryMedicationPromptRows(facts.medications);
    const prompt = scopedMedicationPrompt(
      source.evidenceId,
      source.evidenceId,
      output,
    );
    if (!prompt) return;
    return [
      {
        role: 'user',
        content: JSON.stringify({
          request: input.request,
          id: source.evidenceId,
          effectiveTime: source.effectiveTime,
          period: facts.period,
          limitations: facts.limitations,
          ...(Object.hasOwn(facts, 'calendarDays')
            ? { calendarDays: facts.calendarDays }
            : {}),
          ...(Object.hasOwn(facts, 'partialDates')
            ? { partialDates: facts.partialDates }
            : {}),
          ...(Object.hasOwn(facts, 'omittedCatalogOnlyProfiles')
            ? { omittedCatalogOnlyProfiles: facts.omittedCatalogOnlyProfiles }
            : {}),
          ...prompt.facts,
          guide: prompt.guide.replace(
            'Null is unknown; period and limitation indexes are zero-based.',
            'Null is unknown.',
          ),
        }),
      },
    ];
  } catch {
    return;
  }
}
