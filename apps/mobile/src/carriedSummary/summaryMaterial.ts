import { estimatedTextTokens } from '@orot/agent-runtime';
import type { LanguageModelProvider } from '@orot/model-runtime';
import type { SqlDatabase } from '@orot/storage';
import { carriedRevision } from '../storage/carriedSummaryRevision';
import type {
  CarriedSummary,
  CarriedSummarySource,
  PendingCarriedReport,
} from '../storage/carriedSummaryStore';
import {
  readCarriedTurn,
  readCarriedTurnPage,
  type CarriedTurn,
  type CarriedTurnPosition,
} from '../storage/carriedSummaryTurns';
import {
  listEarlierReports,
  loadDailyReport,
  loadRecapReport,
  loadTurnReport,
  type LoadedReport,
} from './savedReports';
import {
  carriedSummaryFits,
  readableCarriedReport,
  readableCarriedTurn,
  type CarriedReportEntry,
  type CarriedSummaryMaterial,
  type CarriedTurnEntry,
} from './summaryRequest';
import { claimsWithinSummary, type CarriedSummarySizes } from './summarySize';

type Item = Readonly<{
  at: string;
  id: string;
  load(): Promise<
    | LoadedReport
    | Readonly<{
        turn: CarriedTurnEntry;
        sources: readonly CarriedSummarySource[];
      }>
    | 'later'
    | undefined
  >;
}>;

function loadPending(
  database: SqlDatabase,
  { kind, id }: PendingCarriedReport,
  signal: AbortSignal,
) {
  if (kind === 'daily') return loadDailyReport(database, id, signal);
  if (kind === 'recap') return loadRecapReport(database, id);
  return readCarriedTurn(database, id).then(turn =>
    turn ? loadTurnReport(database, turn) : undefined,
  );
}

/** One turn as an item of the conversation. A turn that carries a report is
 * read as that report. Of a Daily Summary turn only the question is read. */
const turnItem = (database: SqlDatabase, turn: CarriedTurn): Item => ({
  at: turn.createdAt,
  id: turn.id,
  async load() {
    const report = await loadTurnReport(database, turn);
    if (report) return report;
    const { createdAt: at, question, answer } = turn;
    const kind = turn.call ? 'call' : turn.dailyReport ? 'question' : 'turn';
    return {
      turn:
        kind === 'call'
          ? { at, call: answer }
          : kind === 'question'
            ? { at, question }
            : { at, question, answer },
      sources: [
        {
          kind,
          id: turn.id,
          revision: turn.call ?? carriedRevision.turn(turn.visitQuestions),
          sessionId: turn.sessionId,
        },
      ],
    };
  },
});

/** Turns after the cutoff merged with `earlier`, newest first, page by page.
 * A long history is not read past the point where the request is full. */
async function* newestFirst(
  database: SqlDatabase,
  after: CarriedTurnPosition | undefined,
  earlier: readonly Item[],
  onNewest: (turn: CarriedTurnPosition) => void,
): AsyncGenerator<Item> {
  const rest = [...earlier];
  let before: CarriedTurnPosition | undefined;
  do {
    const page = await readCarriedTurnPage(database, after, before);
    if (!before && page.turns[0]) onNewest(page.turns[0]);
    for (const turn of page.turns) {
      while (rest[0] && rest[0].at > turn.createdAt) yield rest.shift()!;
      yield turnItem(database, turn);
    }
    before = page.next;
  } while (before);
  yield* rest;
}

/** Put the one request together, from nothing but the summary before it, saved
 * reports and Conversation turns.
 *
 * The summary before it may come from a model with a larger window. Only its
 * leading whole claims within the current size are read. Its sources all stay
 * sources of the new summary. When not even its first claim fits, the request
 * is put together as if there were none.
 *
 * 1. The waiting reports are reserved first, newest first. One that does not
 *    fit loses whole statements from its end.
 * 2. The conversation since the summary before it follows, newest first, in
 *    whole turns. Without such a summary the newest earlier saved reports take
 *    their place among these turns by time, inside the same bound.
 * 3. The first item that does not fit ends the reading. What is older is
 *    skipped for good and stays readable through the lookup tools.
 *
 * Undefined when no waiting report can be read. */
export async function carriedSummaryMaterial(
  database: SqlDatabase,
  previous: CarriedSummary | undefined,
  pending: readonly PendingCarriedReport[],
  sizes: CarriedSummarySizes,
  provider: LanguageModelProvider,
  signal: AbortSignal,
) {
  const carried = claimsWithinSummary(
    previous?.claims ?? [],
    sizes.summaryTokens,
  );
  const before = carried.length ? previous : undefined;
  const reports: { at: string; entry: CarriedReportEntry }[] = [];
  const turns: CarriedTurnEntry[] = [];
  const sources: CarriedSummarySource[] = [];
  const material = (
    report?: CarriedReportEntry,
    turn?: CarriedTurnEntry,
  ): CarriedSummaryMaterial => ({
    ...(before ? { previousSummary: carried } : {}),
    reports: [
      ...(report ? [report] : []),
      ...[...reports]
        .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))
        .map(({ entry }) => entry),
    ],
    turns: [...(turn ? [turn] : []), ...turns],
  });
  const fits = (report?: CarriedReportEntry, turn?: CarriedTurnEntry) =>
    carriedSummaryFits(material(report, turn), sizes, provider);

  const settled: PendingCarriedReport[] = [];
  for (const waiting of pending) {
    const loaded = await loadPending(database, waiting, signal);
    if (signal.aborted) return;
    if (loaded === 'later') continue;
    settled.push(waiting);
    if (!loaded) continue;
    const { entry } = loaded;
    let kept = entry.claims.length;
    const shortened = () => ({ ...entry, claims: entry.claims.slice(0, kept) });
    while (kept > 0 && !(await fits(shortened()))) kept--;
    if (!kept) continue;
    reports.push({ at: waiting.notedAt, entry: shortened() });
    sources.push(...loaded.sources);
  }
  if (!reports.length) return;

  const reserved = new Set(settled.map(({ id }) => id));
  const earlier = before
    ? []
    : (await listEarlierReports(database)).map(({ kind, id, at }): Item => ({
        id,
        at,
        load: () =>
          kind === 'daily'
            ? loadDailyReport(database, id, signal)
            : loadRecapReport(database, id),
      }));
  let cutoff = previous?.cutoff;
  let conversationTokens = 0;
  for await (const item of newestFirst(
    database,
    before?.cutoff,
    earlier,
    newest => {
      cutoff = { createdAt: newest.createdAt, id: newest.id };
    },
  )) {
    if (signal.aborted) return;
    if (reserved.has(item.id)) continue;
    const loaded = await item.load();
    if (!loaded || loaded === 'later') continue;
    const entry =
      'turn' in loaded
        ? readableCarriedTurn(loaded.turn)
        : readableCarriedReport(loaded.entry);
    conversationTokens += estimatedTextTokens(JSON.stringify(entry));
    if (conversationTokens > sizes.conversationTokens) break;
    if ('turn' in loaded) {
      if (!(await fits(undefined, loaded.turn))) break;
      turns.unshift(loaded.turn);
    } else {
      if (!(await fits(loaded.entry))) break;
      reports.push({ at: item.at, entry: loaded.entry });
    }
    sources.push(...loaded.sources);
  }
  return { material: material(), sources, settled, cutoff };
}
