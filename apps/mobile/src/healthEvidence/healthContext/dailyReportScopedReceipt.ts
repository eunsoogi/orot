import { stableJson } from '../../aiFeatures/integration/evidenceUtils';
import type { EvidenceCandidateScope } from '../evidenceCandidateScope';
import type { DailyReportCalendarWindow } from './dailyReportWindow';
import type { DailyReportSnapshotResult } from './dailyReportSnapshotResult';
import { dailyDocumentOmissionFor } from './dailyReportDocumentInventory';
import { dailyReportPrimarySourceKinds } from './dailyReportPrimarySources';
import {
  createScopedEvidenceReceipt,
  type ScopedEvidenceMutationWitness,
  type ScopedEvidenceGroup,
  type ScopedEvidenceGroupSpec,
  type ScopedEvidenceMember,
} from './scopedEvidenceProof';

const groups: readonly ScopedEvidenceGroupSpec[] = [
  {
    key: 'current',
    kinds: [
      ...dailyReportPrimarySourceKinds,
      'medication_definition',
      'medication_assertion',
      'source_record',
      'evidence_span',
      'transcript_segment',
    ],
  },
  { key: 'baseline', kinds: ['health_observation'] },
  { key: 'behavior', kinds: ['health_observation', 'dose_event'] },
];

/** The existing local Daily reader declares each exact selected group,
 * including empty groups, and preserves its own coverage/omission semantics.
 * Every returned value has one typed record, revision and physical lineage.
 * This local receipt never carries generation counters as evidence values:
 * the separate native mutation witness proves intervening events. */
export function dailyScopedEvidenceReceipt(input: {
  owner: object;
  epoch: number;
  calendar: DailyReportCalendarWindow;
  scope: EvidenceCandidateScope;
  membershipIdentity: string;
  snapshot: DailyReportSnapshotResult;
  witness?: ScopedEvidenceMutationWitness;
}) {
  const { snapshot } = input;
  const lists = [
    snapshot.values,
    snapshot.baselineValues ?? [],
    snapshot.behaviorValues ?? [],
  ];
  const values = lists.flat();
  const records = snapshot.sourceSnapshot.records;
  if (
    values.length !== records.length ||
    snapshot.lineage.length !== records.length
  )
    return;
  const admitted: ScopedEvidenceGroup[] = [];
  let offset = 0;
  for (const [index, items] of lists.entries()) {
    const members: ScopedEvidenceMember[] = [];
    for (const item of items) {
      const record = records[offset];
      const lineage = snapshot.lineage[offset++];
      if (
        !record ||
        !lineage ||
        record.source !== item.kind ||
        record.recordId !== item.record.id ||
        lineage.kind !== item.kind ||
        lineage.localId !== item.record.id ||
        lineage.revision !== record.revision
      )
        return;
      members.push({
        kind: item.kind,
        id: item.record.id,
        revision: record.revision,
        projection: [stableJson(record), stableJson(item), stableJson(lineage)],
      });
    }
    const group = groups[index];
    if (!group) return;
    admitted.push({ key: group.key, complete: true, members });
  }
  return createScopedEvidenceReceipt({
    owner: input.owner,
    epoch: input.epoch,
    mutationWitness: input.witness,
    selector: [
      stableJson(input.calendar),
      stableJson(input.scope),
      input.membershipIdentity,
    ],
    expectedGroups: groups,
    groups: admitted,
    // Preserve order alongside canonical group identity: provider ordinals are
    // assigned later from this exact stock read and cannot drift on reproof.
    facts: [
      stableJson(lists),
      stableJson(snapshot.recipientProvenance ?? null),
      stableJson(snapshot.lineage),
    ],
    coverage: [
      stableJson(snapshot.sourceSnapshot.coverage),
      dailyDocumentOmissionFor(snapshot) ?? null,
    ],
  });
}

/** Existing legacy strict comparison: the original deletion fence remains
 * part of the selected snapshot. Only the mutation counter/revision drift. */
export function dailyReportStrictProjection(
  snapshot: DailyReportSnapshotResult,
  includeDeletionFence = true,
) {
  return stableJson({
    ...snapshot,
    sourceSnapshot: {
      ...snapshot.sourceSnapshot,
      revision: null,
      mutationGeneration: null,
      deletionGeneration: includeDeletionFence
        ? snapshot.sourceSnapshot.deletionGeneration
        : null,
    },
  });
}
