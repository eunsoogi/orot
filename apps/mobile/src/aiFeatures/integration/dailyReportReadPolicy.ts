import { appDataReads } from '../../conversationTools/appDataReads';
import type { DailyReportSnapshotResult } from '../../healthEvidence/healthContext/dailyReportSnapshotResult';
import {
  dailyReportSourceRecordIsAvailable,
  type DailyReportCalendarWindow,
} from '../../healthEvidence/healthContext/dailyReportWindow';
import type { LocalEvidenceData } from '../../healthEvidence/localEvidenceData';
import {
  admittedSpan,
  maxSupplementBytes,
} from './dailyReportDocumentSupplementSource';
import { dailyReportDocumentPreviewLimit } from './dailyReportDocumentFacts';
import { dailyReportProviderFacts } from './dailyReportProjection';
import { dailyReportSensorFacts } from './dailyReportSensorFacts';
import { stableJson, utf8ByteLength } from './evidenceUtils';

type Read = (typeof appDataReads)[keyof typeof appDataReads];

// A local model is not a grant to open another feature's registry. New common
// reads must make an explicit decision here before Daily can advertise them.
export const dailyReadPolicy = {
  [appDataReads.health]: 'observation',
  [appDataReads.personal]: 'record',
  [appDataReads.documents]: 'excerpt',
  [appDataReads.memory]: 'requires-reviewed-memory-snapshot',
  [appDataReads.generated]: 'requires-artifact-owner',
  [appDataReads.conversation]: 'requires-conversation-scope',
  [appDataReads.research]: 'requires-research-snapshot',
  [appDataReads.personalSource]: 'requires-artifact-reference',
  [appDataReads.memorySource]: 'requires-artifact-reference',
} as const satisfies Record<Read, string>;

type Groups = readonly (readonly number[])[];
export function dailyReadAt(
  snapshot: DailyReportSnapshotResult,
  groups: Groups,
  day: DailyReportCalendarWindow,
  index: number,
) {
  const members = groups[index];
  if (!members?.length || new Set(members).size !== members.length) return;
  const first = snapshot.values[members[0]!];
  if (!first) return;
  for (const position of members) {
    const value = snapshot.values[position];
    const receipt = snapshot.sourceSnapshot.records[position];
    const binding = snapshot.lineage[position];
    if (
      !value ||
      value.kind !== first.kind ||
      !receipt ||
      !binding ||
      receipt.contextRole ||
      receipt.source !== value.kind ||
      receipt.recordId !== value.record.id ||
      binding.kind !== value.kind ||
      binding.source !== receipt.source ||
      binding.localId !== value.record.id ||
      binding.recordId !== receipt.recordId ||
      !receipt.revision ||
      binding.revision !== receipt.revision ||
      !dailyReportSourceRecordIsAvailable(receipt, day)
    )
      return;
  }
  const span = admittedSpan(snapshot, groups, day, index);
  if (span)
    return { name: appDataReads.documents, index, stamp: span.stamp, span };
  const name =
    first.kind === 'health_observation'
      ? appDataReads.health
      : members.length === 1 &&
          (first.kind === 'appointment' ||
            first.kind === 'symptom_entry' ||
            first.kind === 'dose_event' ||
            first.kind === 'transcript_segment')
        ? appDataReads.personal
        : undefined;
  if (!name) return;
  return {
    name,
    index,
    stamp: stableJson([
      snapshot.sourceSnapshot.deletionGeneration,
      members.map(position => snapshot.sourceSnapshot.records[position]),
    ]),
    span: undefined,
  };
}
export type DailyRead = NonNullable<ReturnType<typeof dailyReadAt>>;

export function dailyReadDefinition(
  name: DailyRead['name'],
  indexes: number[],
) {
  const purpose = {
    observation: 'Verify observation or sensor stats/count.',
    record: 'Verify symptom, dose, recording or visit plan (not attendance).',
    excerpt: 'Read approved document excerpt.',
  }[dailyReadPolicy[name]];
  return {
    name,
    description: purpose + ' Index: ' + indexes.join(', ') + '.',
    inputSchema: {
      type: 'object',
      required: ['index'],
      properties: { index: { type: 'integer' } },
      additionalProperties: false,
    },
  } as const;
}

/** Rebuild from the fresh DB read. Never unfold a sensor group, expose raw IDs,
 * or use the model's index as a row offset. */
export async function projectDailyRead(
  read: DailyRead,
  fresh: DailyReportSnapshotResult,
  groups: Groups,
  data: Pick<LocalEvidenceData, 'findIdentifiers'>,
  signal: AbortSignal,
  initialFactText?: string,
): Promise<
  | { index: number; text: string }
  | { index: number; text: string; kind: string; sourceCount: number }
  | {
      index: number;
      kind: string;
      sourceCount: number;
      matchesInitialFact: true;
    }
  | undefined
> {
  const values = [
    ...fresh.values,
    ...(fresh.baselineValues ?? []),
    ...(fresh.behaviorValues ?? []),
  ];
  const { span, index } = read;
  if (span) {
    const [prefix, full] = await dailyReportProviderFacts(
      data,
      values,
      [
        { modelText: span.text.slice(0, dailyReportDocumentPreviewLimit) },
        { modelText: span.text },
      ],
      signal,
      '[local identifier withheld]',
    );
    // A redaction crossing the preview boundary must not reveal a fragment.
    if (!prefix || !full || !full.text.startsWith(prefix.text)) return;
    const text = full.text.slice(prefix.text.length).trim();
    return text && utf8ByteLength(text) <= maxSupplementBytes
      ? { index, text }
      : undefined;
  }
  const local = dailyReportSensorFacts(
    fresh.values,
    fresh.sourceSnapshot.records,
  );
  const fact = local.facts[index];
  const members = local.sourceIndexes[index];
  if (!fact || !members || stableJson(members) !== stableJson(groups[index]))
    return;
  const [item] = await dailyReportProviderFacts(
    data,
    values,
    [fact],
    signal,
    '[local identifier withheld]',
  );
  if (!item?.text.trim() || utf8ByteLength(item.text) > maxSupplementBytes)
    return;
  const kind = fresh.values[members[0]!]!.kind;
  const key = { index, kind, sourceCount: members.length };
  // The initial request already carries this exact redacted text under this
  // index. Reproof and redaction still run anew before confirming equality.
  return item.text === initialFactText
    ? { ...key, matchesInitialFact: true }
    : { ...key, text: item.text };
}

export function requestedIndex(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const args = value as Record<string, unknown>;
  if (
    Object.keys(args).length !== 1 ||
    typeof args.index !== 'number' ||
    !Number.isSafeInteger(args.index) ||
    args.index < 0
  )
    return;
  return args.index;
}

/** Offer only indexes the exact current Daily snapshot can prove. */
export function collectDailyReads(
  snapshot: DailyReportSnapshotResult,
  groups: Groups,
  day: DailyReportCalendarWindow,
) {
  const admitted = new Map<number, DailyRead>();
  const available = new Map<DailyRead['name'], number[]>();
  groups.forEach((_, index) => {
    const read = dailyReadAt(snapshot, groups, day, index);
    if (!read) return;
    admitted.set(index, read);
    const indexes = available.get(read.name) ?? [];
    indexes.push(index);
    available.set(read.name, indexes);
  });
  return { admitted, available };
}

/** Revalidation cannot retarget an already accepted callback to another excerpt. */
export function dailyReadStillMatches(
  fresh: DailyReportSnapshotResult,
  groups: Groups,
  day: DailyReportCalendarWindow,
  initial: DailyRead,
) {
  const row = dailyReadAt(fresh, groups, day, initial.index);
  return (
    row?.name === initial.name &&
    row.stamp === initial.stamp &&
    row.span?.text === initial.span?.text
  );
}
