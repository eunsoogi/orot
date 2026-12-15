import type { TaskResponderInput } from '@orot/agent-runtime';
import type { JsonObject } from '@orot/model-runtime';
import { overviewSelectionSources } from './summaryOverviewSelections';

// This closed selection already has its typed schema and exact evidence. Do not
// repeat discovery policy for tools the final writer cannot call.
export const closedOverviewPrompt =
  'Korean facts only. records: [ID,time,overview]; shared sensor fields apply to all rows. rowOptions gives labels for r0,r1,... by ID. Select those rows; other sources use cited sections. Exact dates, time zone, units and sleep durations; steps are steps, raw sleep is not a whole night. Keep actual medication use, prescriptions and registration distinct. No invented absences, diagnoses, risk, causes or treatment. Keep material limits and urgent facts. IDs only in citations.';

export const closedOverviewResult =
  'JSON only: {type:"result",value:{recordSelections,sections?,coverageNotes?},citations}. recordSelections: [{sourceId,rows:[row keys],limitationCodes?:["subset_only"]}]. sections for other IDs only: [{title,summary,supportingEvidence:[one ID],contraryEvidence:[],uncertaintyNotes?:[Korean strings],missingData?:[Korean strings]}]. Omit coverageNotes unless needed and verified as no_symptom_entries_in_supplied_records. No extra fields. citations is the unique union of used record IDs.';

export function overviewObject(content: string): JsonObject | undefined {
  if (!content.startsWith('health_overview: ')) return;
  try {
    const value: unknown = JSON.parse(
      content.slice('health_overview: '.length),
    );
    if (value && typeof value === 'object' && !Array.isArray(value))
      return value as JsonObject;
  } catch {
    // Malformed evidence stays on the existing unmodified path.
    return undefined;
  }
}

export function closedOverview(input: TaskResponderInput) {
  return (
    input.research?.canRequestEvidence === false &&
    overviewSelectionSources(input) &&
    input.evidence.items.every(
      item =>
        item.sourceKind === 'personal_record' &&
        overviewObject(item.content) !== undefined,
    )
  );
}

export function shareSensorFields(value: JsonObject): JsonObject {
  const rows = value.sensorSummaries;
  if (!Array.isArray(rows) || rows.length < 2) return value;
  const objects = rows.filter(
    (row): row is JsonObject =>
      !!row && typeof row === 'object' && !Array.isArray(row),
  );
  if (objects.length !== rows.length) return value;
  const common = Object.fromEntries(
    Object.entries(objects[0]!).filter(([key, field]) =>
      objects.every(
        row =>
          Object.hasOwn(row, key) &&
          JSON.stringify(row[key]) === JSON.stringify(field),
      ),
    ),
  );
  if (!Object.keys(common).length) return value;
  return {
    ...value,
    sensorSummaries: {
      shared: common,
      rows: objects.map(row =>
        Object.fromEntries(
          Object.entries(row).filter(([key]) => !Object.hasOwn(common, key)),
        ),
      ),
    },
  };
}
