import { STORAGE_TABLES } from '@orot/storage';

/** When a change of a source has to reach what was saved over it. */
export const stages = ['the upgrade', 'the change', 'another save'] as const;
export type Stage = (typeof stages)[number];

/** Everything that a saved memory or question can name as its source. */
export const rows = Object.keys(STORAGE_TABLES).filter(
  kind => kind !== 'transcript_segment',
);
const conversation = ['conversation_photo', 'conversation_user_statement'];
export const results = [
  ...['generated_conversation', 'generated_summary', 'generated_research'],
];
/** A record from Apple Health is named by its sample, not by its row. */
export const sample = 'apple_health_sample';
const others = ['transcript_segment', sample, 'manual_history', 'meal_record'];
export const sources = [
  ...[...rows, ...others, ...conversation, ...results],
  ...['reviewed_memory', 'health_period'],
];

const records = [...rows, ...others];
const [photo, statement] = conversation as [string, string];
const [answer, summary, research] = results as [string, string, string];
const memory = 'reviewed_memory';
const period = 'health_period';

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
const noTrace = 'an edit before the upgrade left no trace (decision 10)';
const words =
  "it is about the AI's answer, not the person's words (decision 9)";
const again =
  'the person saves the question again over the record as it is now';
const noRow =
  'a memory or a period version has marks of its own; a bare missing row is a new save under the same key';
const deletionMark = {
  on: [...records, ...conversation, ...results],
  otherwise: 'the ID of a memory or a period version is marked in other ways',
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
  'agent_memory_removed_sources, no kind': deletionMark,
  'agent_memory_removed_sources, another kind': otherKind,
  conversation_deleted_artifacts: {
    on: [...conversation, answer],
    otherwise: 'it names messages only',
  },
  conversation_artifact_removed_sessions: {
    on: [...conversation, answer],
    otherwise: 'no conversation holds it, or its row goes with the session',
  },
  'hidden conversation': {
    on: [...conversation, answer, research, 'manual_history'],
    otherwise: 'no conversation holds it',
  },
  conversation_artifact_generation: {
    on: [...conversation, answer, research],
    otherwise: 'no conversation holds it',
    never: [
      [
        [...conversation, answer, research],
        [change],
        'the app raises no generation, only a copied database can hold one',
      ],
    ],
  },
  legacy_symptom_deleted: { on: ['symptom_entry'], otherwise: own },
  transcript_artifact_staleness: {
    on: rows,
    otherwise: 'it names derived records only',
  },
  'newer transcript revision': { on: ['transcript_segment'], otherwise: own },
  'corrected note': { on: ['manual_history'], otherwise: own },
  'meal_entries.deleted_at': { on: ['meal_record'], otherwise: own },
  conversation_invalid_parents: {
    on: [statement, answer],
    otherwise: 'it names answers only',
    kept: [[[statement], stages, words]],
  },
  conversation_artifact_withdrawn_sources: {
    on: [statement, answer],
    otherwise: 'it names answers only',
    kept: [[[statement], stages, words]],
  },
  conversation_request_removed_sources: {
    on: [statement, answer],
    otherwise: 'it names requests only',
    kept: [[[statement], stages, words]],
  },
  conversation_invalid_summaries: { on: [summary], otherwise: own },
  research_artifact_invalid: { on: [research], otherwise: own },
  saved_report_source_edits: {
    on: results,
    otherwise: 'it names saved results only',
  },
  'memory deleted by the person': { on: [memory], otherwise: own },
  'memory withdrawn': { on: [memory], otherwise: own },
  saved_memory_changes: {
    on: [memory],
    otherwise: own,
    never: [[[memory], [upgrade], 'the table comes with the upgrade']],
  },
  saved_period_record_marks: {
    on: [period],
    otherwise: 'it names the memory over a period',
    never: [
      [[period], [upgrade], 'its rows for memories come with the upgrade'],
      [[period], [save], 'issue #4730'],
    ],
  },
} as const satisfies Record<string, Mark>;
export type MarkName = keyof typeof marks;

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
