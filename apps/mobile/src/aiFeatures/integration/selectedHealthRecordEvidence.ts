import type { EvidenceItem, EvidenceReference } from '@orot/agent-runtime';
import { linkedDoseMedication } from '../../healthEvidence/doseMedicationLink';
import type { LocalHealthEvidenceRecord } from '../../healthEvidence/localEvidenceRepository';
import type {
  SelectedHealthRecord,
  SelectedHealthRecordRead,
} from '../../healthEvidence/selectedHealthRecords';
import { deviceTimeZone } from '../../i18n/civilTime';
import type { RagConversationObserver } from '../../ragConversation/conversationObserver';
import type {
  EvidenceSourceReadResult,
  LocalEvidenceReferenceRegistry,
} from './evidenceRegistry';
import {
  fingerprint,
  jsonByteLength,
  MAX_FEATURE_EVIDENCE_PAYLOAD_BYTES,
} from './evidenceUtils';
import { healthOverviewFacts } from './healthOverviewFacts';
import type { AiFeatureLocalData } from './localData';
import { addProviderJsonEvidence } from './providerObservationEvidence';
import { retainedRecords } from './retainedMaterial';

export type SelectedHealthRecords = NonNullable<
  RagConversationObserver['selectedHealthRecords']
>;

// One saved compound citation admits at most 32 members.
const recordsPerItem = 32;

function memberReference(entry: LocalHealthEvidenceRecord): EvidenceReference {
  const record = entry.record as LocalHealthEvidenceRecord['record'] & {
    readonly effectiveAt?: string;
    readonly reviewState?: { readonly status: string };
  };
  const { sourceRecordIds } = record.provenance;
  const revision = fingerprint(record);
  return {
    sourceKind: 'personal_record',
    sourceId: sourceRecordIds[0] ?? record.id,
    sourceRevision: revision,
    evidenceId: record.id,
    evidenceRevision: revision,
    locator: {
      kind: 'local_record',
      recordKind: entry.kind,
      recordId: record.id,
      sourceRecordIds: [...sourceRecordIds],
    },
    effectiveTime: record.effectiveAt ?? null,
    reviewState:
      record.reviewState?.status === 'reviewed'
        ? 'reviewed'
        : record.reviewState
          ? 'unreviewed'
          : 'unknown',
  };
}

/** The exact stored facts of one row, never a statistic over several. */
function facts(
  entry: LocalHealthEvidenceRecord,
  dependencies: readonly LocalHealthEvidenceRecord[],
) {
  const medication = linkedDoseMedication(entry, dependencies);
  return {
    ...healthOverviewFacts(entry),
    ...(entry.kind === 'health_observation' && entry.record.workout
      ? { workoutActivity: entry.record.workout.activityName }
      : {}),
    ...(medication?.kind === 'medication_definition'
      ? { medicationName: medication.record.displayText }
      : {}),
  };
}

const allRecords = (read: SelectedHealthRecordRead) => [
  ...read.records,
  ...read.dependencies,
];

/** Registers only the ticked rows. Every later check reads those rows again,
 * so an edit, deletion or lost source refuses the item instead of altering it. */
function registerRecords(
  registry: LocalEvidenceReferenceRegistry,
  selected: readonly SelectedHealthRecord[],
  initial: SelectedHealthRecordRead,
  read: (
    selected: readonly SelectedHealthRecord[],
    signal: AbortSignal,
  ) => Promise<SelectedHealthRecordRead | undefined>,
): EvidenceItem {
  const revisions = (value: SelectedHealthRecordRead) =>
    fingerprint(allRecords(value).map(fingerprint).sort());
  const expected = revisions(initial);
  const readSource = async (
    signal: AbortSignal,
  ): Promise<EvidenceSourceReadResult> => {
    const current = await read(selected, signal);
    if (signal.aborted) return { status: 'unavailable' };
    if (!current || revisions(current) !== expected)
      return { status: 'changed' };
    return {
      status: 'available',
      document: { sourceKind: 'personal_record', records: allRecords(current) },
    };
  };
  const references = initial.records.map(memberReference);
  const revision = fingerprint(references);
  const id = 'selected-health-records-' + revision;
  return addProviderJsonEvidence(registry, {
    retained: retainedRecords(allRecords(initial)),
    reference: {
      sourceKind: 'personal_record',
      sourceId: id,
      sourceRevision: revision,
      evidenceId: id,
      evidenceRevision: revision,
      // Row identities stay in this local registry and the encrypted history.
      locator: {
        kind: 'health_overview',
        topic: 'selected_records',
        references: references.map(reference => ({ ...reference })),
      },
      effectiveTime: null,
      reviewState: references.every(item => item.reviewState === 'reviewed')
        ? 'reviewed'
        : 'unknown',
    },
    prefix: 'selected_health_records: ',
    value: {
      selection: 'exact_rows_chosen_by_the_user',
      timeZone: deviceTimeZone(),
      records: initial.records.map(entry => facts(entry, initial.dependencies)),
    },
    readSource,
    validate: async signal => (await readSource(signal)).status === 'available',
  });
}

/** Reads the ticked rows and issues fresh aliases for one request. */
export async function selectedHealthRecordEvidence(
  data: Pick<
    AiFeatureLocalData,
    'readSelectedHealthRecords' | 'findIdentifiers'
  >,
  registry: LocalEvidenceReferenceRegistry,
  selection: SelectedHealthRecords,
  protectedCurrent: () => Promise<boolean>,
  signal: AbortSignal,
): Promise<readonly EvidenceItem[]> {
  const read = async (
    selected: readonly SelectedHealthRecord[],
    demand: AbortSignal,
  ) => {
    if (demand.aborted || !(await protectedCurrent())) return;
    const result = await data.readSelectedHealthRecords?.(selected, demand);
    return !demand.aborted && (await protectedCurrent()) ? result : undefined;
  };
  const parts: {
    selected: readonly SelectedHealthRecord[];
    initial: SelectedHealthRecordRead;
  }[] = [];
  for (
    let offset = 0;
    offset < selection.records.length;
    offset += recordsPerItem
  ) {
    const selected = selection.records.slice(offset, offset + recordsPerItem);
    const initial = await read(selected, signal);
    if (!initial) throw new Error('The selected health records changed.');
    parts.push({ selected, initial });
  }
  if (!parts.length) throw new Error('No health records were selected.');
  // Register every identifier before any text is built, across all items.
  const records = parts.flatMap(part => allRecords(part.initial));
  for (const { record } of records)
    for (const id of [record.id, ...record.provenance.sourceRecordIds])
      registry.registerSensitiveIdentifier(id);
  for (const id of await data.findIdentifiers(JSON.stringify(records), signal))
    registry.registerSensitiveIdentifier(id);
  return parts.map(({ selected, initial }) =>
    registerRecords(registry, selected, initial, read),
  );
}

/** An oversized choice is refused before consent, never shortened. */
export function selectedHealthRecordsFit(items: readonly EvidenceItem[]) {
  return jsonByteLength(items) <= MAX_FEATURE_EVIDENCE_PAYLOAD_BYTES;
}
