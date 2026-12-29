import { ofConversation, writtenKinds } from './markWriters';
import {
  conversation,
  memory,
  period,
  records,
  results,
  sample,
  sources,
} from './sourceKinds';

/** When a change of a source has to reach what was saved over it. */
export const stages = ['the upgrade', 'the change', 'another save'] as const;
export type Stage = (typeof stages)[number];

const [photo, statement] = conversation as [string, string];

type Mark = Readonly<{
  /** The sources that this change or mark can name. */
  on: readonly string[];
  /** Why it can name no other source. */
  otherwise: string;
  /** Why what was saved is out of use, if the source itself is still there. */
  because?: string;
  /** Where AI may still use what was saved, with the reason. */
  kept?: readonly (readonly [
    kinds: readonly string[],
    at: readonly Stage[],
    reason: string,
  ])[];
  /** Where it cannot happen, although it can name the source. */
  never?: Mark['kept'];
}>;
const [upgrade, change, save] = stages;
const own = 'only that source has it';
const unwritten = 'no code writes it for this kind (see markWriters)';
const noTrace = 'an edit before the upgrade left no trace (decision 10)';
const words =
  "it is about the AI's answer, not the person's words (decision 9)";
const again =
  'the person saves the question again over the record as it is now';
const noRow =
  'a memory or a period version has marks of its own; a bare missing row is a new save under the same key';
const deletionMark = {
  on: [...records, ...conversation, ...results],
  otherwise:
    'a memory gets this mark only beside one of its own, a period version only without a kind',
  never: [
    [
      [photo],
      [change],
      'the app deletes the row of a photo and marks its message',
    ],
  ],
} as const;
/** Records of two kinds can have one ID. */
const ownIds = records.filter(kind => kind !== sample);
const otherKind = {
  on: ownIds,
  otherwise: 'these IDs carry their kind or name nothing else in the app',
  because: 'the memory store refuses this ID whatever its kind, as on main',
} as const;

/** Every trace that a deletion or an edit leaves. Unless `kept` or `never` says
 * otherwise, what was saved over the source is out of use at every stage. */
export const marks = {
  nothing: {
    on: sources,
    otherwise: '',
    kept: [[sources, stages, 'its sources did not change (criterion 4)']],
  },
  'its row is gone': {
    on: [...records, ...conversation, ...results],
    otherwise: noRow,
  },
  'its content was edited': {
    on: sources.filter(kind => ![photo, 'transcript_segment'].includes(kind)),
    otherwise: 'a sent photo and a transcript revision are never edited',
    kept: [
      [[...records, statement, memory, period], [upgrade], noTrace],
      [[...records, statement, memory], [save], again],
    ],
    never: [[[period], [save], 'issue #4730']],
  },
  'source_deletion_tombstones, its kind': deletionMark,
  'source_deletion_tombstones, no kind': deletionMark,
  'source_deletion_tombstones, another kind': {
    ...otherKind,
    kept: [[ownIds, [upgrade, change], 'another record was deleted']],
  },
  'agent_memory_removed_sources, its kind': deletionMark,
  'agent_memory_removed_sources, no kind': {
    ...deletionMark,
    on: [...deletionMark.on, period],
  },
  'agent_memory_removed_sources, another kind': otherKind,
  conversation_deleted_artifacts: {
    on: writtenKinds('conversation_deleted_artifacts'),
    otherwise: unwritten,
  },
  conversation_artifact_removed_sessions: {
    on: writtenKinds('conversation_artifact_removed_sessions'),
    otherwise: 'no conversation holds it',
  },
  'hidden conversation': {
    on: writtenKinds('conversation_artifact_sessions'),
    otherwise: 'no conversation holds it',
  },
  conversation_artifact_generation: {
    on: writtenKinds('conversation_artifact_generation'),
    otherwise: 'no conversation holds it',
    never: [
      [
        [...ofConversation, 'manual_history'],
        [change],
        'the app raises no generation, only a copied database can hold one',
      ],
    ],
  },
  legacy_symptom_deleted: {
    on: writtenKinds('legacy_symptom_deleted'),
    otherwise: unwritten,
  },
  transcript_artifact_staleness: {
    on: writtenKinds('transcript_artifact_staleness'),
    otherwise: unwritten,
  },
  'newer transcript revision': { on: ['transcript_segment'], otherwise: own },
  'corrected note': { on: ['manual_history'], otherwise: own },
  'meal_entries.deleted_at': { on: ['meal_record'], otherwise: own },
  conversation_invalid_parents: {
    on: writtenKinds('conversation_invalid_parents'),
    otherwise: unwritten,
    kept: [[[statement], stages, words]],
  },
  conversation_artifact_withdrawn_sources: {
    on: writtenKinds('conversation_artifact_withdrawn_sources'),
    otherwise: unwritten,
    kept: [[[statement], stages, words]],
  },
  conversation_request_removed_sources: {
    on: writtenKinds('conversation_request_removed_sources'),
    otherwise: unwritten,
    kept: [[[statement], stages, words]],
  },
  conversation_invalid_summaries: {
    on: writtenKinds('conversation_invalid_summaries'),
    otherwise: unwritten,
  },
  research_artifact_invalid: {
    on: writtenKinds('research_artifact_invalid'),
    otherwise: unwritten,
  },
  saved_report_source_edits: {
    on: writtenKinds('saved_report_source_edits'),
    otherwise: unwritten,
  },
  'memory deleted by the person': { on: [memory], otherwise: own },
  'memory withdrawn': { on: [memory], otherwise: own },
  saved_memory_changes: {
    on: writtenKinds('saved_memory_changes'),
    otherwise: unwritten,
    never: [[[memory], [upgrade], 'the table comes with the upgrade']],
  },
  saved_period_record_marks: {
    on: writtenKinds('saved_period_record_marks'),
    otherwise: unwritten,
    never: [
      [
        [memory, period],
        [upgrade],
        'its rows for memories come with the upgrade',
      ],
      [[period], [save], 'issue #4730'],
    ],
  },
} as const satisfies Record<string, Mark>;
export type MarkName = keyof typeof marks;

/** A note that the person wrote belongs to no Conversation. One that a
 * Conversation kept goes with it. */
export const ofWholeConversation: readonly string[] = [
  'hidden conversation',
  'conversation_artifact_removed_sessions',
  'conversation_artifact_generation',
];

export type Cell = Readonly<{ outcome: 'out' | 'kept' | 'never'; why: string }>;
/** What must happen to a memory over this source, and why. */
export function cell(name: MarkName, kind: string, stage: Stage): Cell {
  const mark: Mark = marks[name];
  if (!mark.on.includes(kind)) return { outcome: 'never', why: mark.otherwise };
  const rule = (list: Mark['kept']) =>
    list?.find(([kinds, at]) => kinds.includes(kind) && at.includes(stage));
  const never = rule(mark.never);
  if (never) return { outcome: 'never', why: never[2] };
  const kept = rule(mark.kept);
  if (kept) return { outcome: 'kept', why: kept[2] };
  return {
    outcome: 'out',
    why: mark.because ?? 'a source is gone or changed (criterion 2)',
  };
}
