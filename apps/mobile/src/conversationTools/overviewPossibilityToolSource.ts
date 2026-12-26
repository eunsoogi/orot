import type { SqlDatabase } from '@orot/storage';
import { stableJson } from '../aiFeatures/integration/evidenceUtils';
import {
  readLatestOwnedPossibility,
  type OverviewPossibilityOriginalStamp,
} from '../generatedReports/readLatestOwnedPossibility';

export type OverviewPossibilityReceipt = Readonly<{
  lease: Readonly<{ id: string; version: number }>;
  stamp?: OverviewPossibilityOriginalStamp;
  current(): boolean;
  openProtection():
    { current(): boolean; confirm(): Promise<boolean | null> } | undefined;
}>;

type DatabaseOwner = {
  open(signal: AbortSignal): Promise<SqlDatabase>;
  current(database: SqlDatabase): boolean;
};

async function stockDatabaseOwner(): Promise<DatabaseOwner> {
  const database =
    require('../storage/secureDatabase') as typeof import('../storage/secureDatabase');
  return {
    open: database.openLocalAgentMemoryDatabase,
    current: database.isCurrentLocalAgentMemoryDatabase,
  };
}

/** Reuse the exact Home original reader, never a general search or a legacy
 * prose renderer. Only the report is projected; citations remain local. */
export async function prepareOverviewPossibilityToolSource(
  input: {
    receipt: OverviewPossibilityReceipt;
    signal: AbortSignal;
    current(): boolean;
  },
  local = stockDatabaseOwner,
) {
  const { receipt, signal } = input;
  const native = receipt.openProtection();
  if (!native) return;
  let retired = false;
  const current = (demand: AbortSignal) =>
    !retired &&
    !signal.aborted &&
    !demand.aborted &&
    input.current() &&
    receipt.current() &&
    native.current();
  const confirm = async (demand: AbortSignal) =>
    current(demand) && (await native.confirm()) === true && current(demand);
  if (!(await confirm(signal))) return;
  const databaseOwner = await local();
  if (!(await confirm(signal))) return;
  const database = await databaseOwner.open(signal);
  const read = async (demand: AbortSignal) => {
    if (!databaseOwner.current(database) || !(await confirm(demand))) return;
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal.addEventListener('abort', abort, { once: true });
    demand.addEventListener('abort', abort, { once: true });
    try {
      if (!current(demand)) return;
      let exact:
        { raw: string; stamp: OverviewPossibilityOriginalStamp } | undefined;
      const detail = await readLatestOwnedPossibility(
        database,
        receipt.lease,
        controller.signal,
        {
          isCurrentDatabase: candidate =>
            current(demand) && databaseOwner.current(candidate),
          // Every use reads the exact original again, so a write of other
          // rows, such as the note that this tool started, does not end it.
          comparesOnEveryUse: true,
          overviewContinuity: { owns: databaseOwner.current },
          retireSelection: () => {
            retired = true;
          },
        },
        receipt.stamp,
        (raw, stamp) => {
          exact = { raw, stamp };
        },
      );
      if (
        !detail?.conversationPossibility ||
        !exact ||
        !(await confirm(demand)) ||
        detail.possibilityOriginalCurrent?.() !== true
      )
        return;
      return { report: detail.conversationPossibility, exact };
    } catch {
      // Unavailable exact typed original is not generic saved prose.
    } finally {
      signal.removeEventListener('abort', abort);
      demand.removeEventListener('abort', abort);
      abort();
    }
  };
  const original = await read(signal);
  if (!original || !current(signal)) return;
  const content = JSON.stringify({
    kind: 'disease_possibilities',
    warning:
      'Prior AI-generated possibilities, not a diagnosis or a new analysis.',
    report: original.report,
  });
  const stamp = stableJson(original.report);
  return {
    content,
    stamp: original.exact.stamp,
    async revalidate(demand: AbortSignal) {
      if (retired) return false;
      const next = await read(demand);
      if (
        !next ||
        next.exact.raw !== original.exact.raw ||
        stableJson(next.exact.stamp) !== stableJson(original.exact.stamp) ||
        stableJson(next.report) !== stamp
      )
        retired = true;
      return !retired && current(demand);
    },
  };
}
