import { VisitQuestionCreateSchema } from '@orot/domain';
import type { Results } from '../../agent/visitQuestions/testSupport/refusedReferences';
import type { ReviewMemoryScene } from '../../agent/visitQuestions/testSupport/reviewMemoryScene';
import { SqlCipherAgentMemoryStorage } from '../agentMemoryStorage';
import { setupConversationHistoryReceipts } from '../conversationHistoryReceipts';
import { questionsLeftOutOfMemory } from '../visitReviewMemory';
import { closedToEachUse, storeAnswersOver } from './closedMemoryReaders';
import { launch } from './deletedMemoryText';
import { asBefore } from './earlierMemoryBuild';
import { leaveMarks } from './leftMarks';
import { nameOfSource, storeSource, type Marked } from './markedSources';
import { at, memoryOver } from './memoriesOverSources';
import { results, rows, sample, sources } from './sourceKinds';
import {
  cell,
  marks,
  ofWholeConversation,
  type MarkName,
  type Stage,
} from './sourceMarkTable';

const label = { revision: 'synthetic', occurredAt: at, label: 'Synthetic' };
const digest = 'a'.repeat(64);
const partner = { ...label, kind: 'meal_record', id: 'partner' };
const generation = (sourceKind: string, sourceId: string, id: string) => ({
  generation: {
    ...{ version: 1, caveats: [] },
    sources: [
      {
        ...{ sourceKind, sourceId, evidenceId: id },
        ...{ sourceDigest: digest, evidenceDigest: digest },
      },
    ],
  },
});
const conversationSource = (kind: string, id: string) => ({
  ...{ ...label, kind, id },
  ...(kind === 'conversation_photo' && { observation: 'Synthetic' }),
});

/** What a question that names the source holds, by how it names it. */
export const questionForms = {
  /** Without an excerpt: also the source of a memory that it cites. */
  'question, by its ID': source => ({ ids: [nameOfSource(source)] }),
  'question, by its ID beside a typed source': source => ({
    ids: [nameOfSource(source)],
    conversationSources: [partner],
  }),
  /** A record from a recording or document: the question names that one. */
  'question, as evidence from another source': ({ kind, id }) =>
    [...rows, 'transcript_segment'].includes(kind)
      ? { ids: ['source-a'], ...generation('personal_record', 'source-a', id) }
      : undefined,
  'question, by its kind': ({ kind, id }) => {
    if (kind === 'evidence_span') return { evidenceSpanIds: [id] };
    if (['meal_record', 'conversation_photo'].includes(kind))
      return { conversationSources: [conversationSource(kind, id)] };
    if (kind === 'reviewed_memory') return { citedMemoryIds: [id] };
    if (!results.includes(kind)) return undefined;
    const type = {
      generated_conversation: 'conversation_turn',
      generated_summary: 'symptom_summary',
    }[kind];
    return {
      generatedArtifactSources: [
        {
          ...{ kind, id, revision: 'synthetic' },
          type: type ?? 'research_web_explanation',
        },
      ],
    };
  },
  'question, in its generation': ({ kind, id }) =>
    kind === 'reviewed_memory' ? generation(kind, id, id) : undefined,
} satisfies Record<string, (source: Marked) => object | undefined>;
export const memoryForms = ['memory, by its kind', 'memory, without a kind'];
export const forms = [...memoryForms, ...Object.keys(questionForms)];

export type Case = Readonly<{
  mark: MarkName;
  source: Marked;
  form: string;
  id: string;
}>;
const caseName = ({ mark, source, form }: Case) =>
  `${source.kind} | ${mark} | ${form}`;

/** Marks that the upgrade finds without knowing the kind of an ID. */
const foundWithoutKind = (mark: string, kind: string) =>
  (kind !== 'conversation_photo' && mark.startsWith('agent_memory_removed')) ||
  /^(newer|legacy_symptom)/.test(mark) ||
  (kind === 'manual_history' && ofWholeConversation.includes(mark));
/** The memory store refuses an ID in a mark of another kind. Such a citation is
 * not in its list, and its kind is known. */
const knowsItsKind = (form: string) =>
  /by its kind|as evidence/.test(form) && form.startsWith('question');
/** What the table says of this case. An ID that a memory stored without a kind
 * is not checked at the upgrade (decision 12). */
export const expected = ({ mark, source, form }: Case, stage: Stage) =>
  cell(mark, source.kind, stage).outcome === 'out' &&
  !(mark.endsWith('another kind') && knowsItsKind(form)) &&
  (form !== 'memory, without a kind' ||
    stage !== 'the upgrade' ||
    foundWithoutKind(mark, source.kind));

/** By each use that AI can make of what was saved, the cases that it leaves out. */
type Uses = Readonly<Record<string, ReadonlySet<string>>>;
const namesByQuestion = (kind: string) =>
  kind === 'reviewed_memory'
    ? ['question, by its kind', 'question, in its generation']
    : Object.keys(questionForms);

/** Store every possible cell of one stage in one database, leave the marks, and
 * return which of the cases each use by AI leaves out. */
export async function runStage(s: ReviewMemoryScene, f: Results, stage: Stage) {
  const db = s.database;
  // Thousands of small writes to a file that nobody opens again.
  await db.execute('PRAGMA synchronous = OFF');
  await db.execute(
    "INSERT INTO meal_entries (id, effective_at, local_date, ingested_at, payload_json) VALUES ('partner', ?, '2026-10-07', ?, '{}')",
    [at, at],
  );
  await s.records.put('source_record', {
    ...(await s.records.get('source_record', 'source-a'))!,
    id: 'recording',
    contentHash: `sha256:${'e'.repeat(64)}`,
  });
  // The app has these tables before the triggers of the saved memories.
  await db.transaction(setupConversationHistoryReceipts);
  await launch(db);
  if (stage === 'the upgrade') await asBefore(db);
  const cases: Case[] = [];
  const marked: { mark: MarkName; source: Marked }[] = [];
  const questions: Case[] = [];
  for (const [m, mark] of (Object.keys(marks) as MarkName[]).entries())
    for (const [k, kind] of sources.entries()) {
      if (kind === 'health_period') continue;
      if (cell(mark, kind, stage).outcome === 'never') continue;
      const store = async (key: string) => {
        const kept = ofWholeConversation.includes(mark);
        const source = await storeSource(f, kind, key, kept);
        marked.push({ mark, source });
        return source;
      };
      // Each citation has a source of its own, because what finds one of them must
      // not hide that another one is missed. A save judges each question alone.
      const apart = stage !== 'another save';
      const shared = apart ? undefined : await store(`s${m}-${k}`);
      const sourceOf = async (form: string) =>
        shared ?? (await store(`${forms.indexOf(form)}s${m}-${k}`));
      const add = async (form: string, own = false) => {
        const source = own ? await store(`a${m}-${k}`) : await sourceOf(form);
        const id = `c${m}-${k}-${forms.indexOf(form)}`;
        const one = { mark, source, form, id };
        cases.push(one);
        return one;
      };
      if (stage !== 'another save') {
        await add('memory, by its kind');
        // Nothing else names this one, so nothing else can tell its kind.
        if (![...results, 'reviewed_memory'].includes(kind))
          await add('memory, without a kind', true);
      }
      for (const form of namesByQuestion(kind)) {
        const names = questionForms[form as keyof typeof questionForms];
        if (!names({ kind, id: 'any', row: 'any', session: 'any' })) continue;
        const one = await add(form);
        const { ids = [], ...fields } = names(one.source) as { ids?: string[] };
        await s.put({ id: one.id, ...fields, ...s.over(...ids) });
        questions.push(one);
      }
    }
  const leave = () => leaveMarks(db, marked, stage === 'the change');
  // The triggers of earlier builds deleted a memory with its source.
  if (stage !== 'the change') await leave();
  if (stage === 'another save') {
    const { rows: held } = await db.execute(
      'SELECT id, payload_json FROM visit_questions',
    );
    const wanted = new Set(questions.map(({ id }) => id));
    const saved = held
      .filter(row => wanted.has(String(row.id)))
      .map(row =>
        VisitQuestionCreateSchema.parse(JSON.parse(String(row.payload_json))),
      );
    const leftOut = () =>
      questionsLeftOutOfMemory(db, saved, new Set(saved.map(({ id }) => id)));
    const before = await leftOut();
    await new SqlCipherAgentMemoryStorage(db).listRecords();
    const uses: Uses = {
      'before the list was read': before,
      'after the list was read': await leftOut(),
    };
    return { cases, uses };
  }
  const { rows: held } = await db.execute(
    "SELECT id, json_extract(payload_json, '$.provenance.sourceRecordIds') AS ids FROM visit_questions",
  );
  const heldIds = new Map(
    held.map(row => [row.id, JSON.parse(String(row.ids)) as string[]]),
  );
  const memories = cases.map(({ id, form, source }) => {
    const name = nameOfSource(source);
    const result = results.includes(source.kind);
    if (!form.startsWith('question')) {
      const kind = source.kind === sample ? 'health_observation' : source.kind;
      const typed = form === 'memory, by its kind' && !result;
      return memoryOver(id, [{ id: name, ...(typed && { kind }) }]);
    }
    return memoryOver(id, [
      { id, kind: 'visit_question' },
      ...heldIds.get(id)!.map(cited => ({ id: cited })),
      ...(result && form === 'question, by its kind' ? [{ id: name }] : []),
    ]);
  });
  // One statement, because the app prepares its triggers for each one.
  await db.execute(
    "INSERT INTO agent_memory_records (id, record_json) SELECT json_extract(value, '$.id'), value FROM json_each(?)",
    [JSON.stringify(memories)],
  );
  const ids = cases.map(({ id }) => id);
  await storeAnswersOver(s, ids);
  if (stage === 'the change') await leave();
  else await launch(db);
  const uses: Uses = await closedToEachUse(s, ids);
  return { cases, uses };
}

/** The cells of a mark that this stage left out. The memory over a health period
 * has tests of its own. */
export const missing = (mark: MarkName, cases: readonly Case[], stage: Stage) =>
  sources.filter(
    kind =>
      kind !== 'health_period' &&
      cell(mark, kind, stage).outcome !== 'never' &&
      !cases.some(one => one.mark === mark && one.source.kind === kind),
  );

/** The cases that AI may not use, as the test reports them. */
export const outOfUse = (
  mark: MarkName,
  cases: readonly Case[],
  isOut: (one: Case) => boolean,
) =>
  cases
    .filter(one => one.mark === mark && isOut(one))
    .map(caseName)
    .sort();
