import { isLocalConversationMemoryId, type SqlDatabase } from '@orot/storage';
import { fingerprintConsentSnapshot } from '../agent/execution/consentFingerprint';
import type { ManualHistoryScreenRepository } from '../manualHistory/types';
import {
  exclusiveDatabaseSection,
  type ExclusiveDatabaseSection,
} from '../storage/exclusiveDatabaseSection';
import { savedMemoryShareRevision } from '../storage/savedMemoryShareRevision';
import { readExactSelectedHistory } from './readExactSelectedHistory';
import {
  savedMemoryShareNative,
  type SavedMemoryShareNative,
} from './savedMemoryShareNative';
import type { HistorySavedMemory, SavedMemory } from './unifiedSavedMemories';

interface Selection {
  repository: ManualHistoryScreenRepository;
  revision: string;
  section: ExclusiveDatabaseSection;
  bridge: SavedMemoryShareNative;
}
const lists = new WeakMap<readonly SavedMemory[], Selection>();
let nextAttachment = 0;

export function hasMemoryShareList(rows: readonly SavedMemory[]) {
  return lists.has(rows);
}

/** Only a stock list can bind the pre-read stamp. No historical detail,
 * projection, bookmark or arbitrary array of otherwise similar rows can. */
export async function beginSavedMemoryList(
  database: SqlDatabase,
  repository: ManualHistoryScreenRepository,
) {
  const section = exclusiveDatabaseSection(database);
  const bridge = savedMemoryShareNative();
  if (!section || !bridge || !repository.currentOwner?.()) return;
  const revision = await savedMemoryShareRevision(database);
  if (!revision || !repository.currentOwner()) return;
  return (rows: readonly SavedMemory[]) => {
    lists.set(rows, { repository, revision, section, bridge });
  };
}

export type SavedMemoryShareTarget = {
  readonly row: HistorySavedMemory;
  readonly attachment: string;
  readonly share: (
    current: () => boolean,
    signal: AbortSignal,
  ) => Promise<void>;
};

function candidate(row: SavedMemory): row is HistorySavedMemory {
  return (
    'sourceKind' in row &&
    row.sourceKind === 'manual_history' &&
    row.id === 'manual-history:' + row.record.id &&
    !isLocalConversationMemoryId(row.record.id) &&
    row.record.provenance.origin === 'user_reported' &&
    !!row.record.title.trim() &&
    !!row.record.details.trim() &&
    row.text === row.record.title + '\n' + row.record.details
  );
}

/** Native preflight sees identifiers only and runs outside React's render.
 * Materialize capabilities for the visible page, not every saved record. */
export async function eligibleMemoryShares(
  rows: readonly SavedMemory[],
  offset: number,
  end: number,
  current: () => boolean,
) {
  const source = lists.get(rows);
  if (!source || !current()) return [];
  const { bridge, section, repository, revision } = source;
  const page = rows.slice(offset, end).filter(candidate);
  const own = () => current() && repository.currentOwner?.() === true;
  if (!page.length || !own()) return [];
  const ids = page.map(row => row.record.id);
  const admitted = await section(async () =>
    own() ? bridge.eligible(ids, revision) : [],
  );
  if (!own() || !Array.isArray(admitted)) return [];
  return page.flatMap((row): SavedMemoryShareTarget[] => {
    if (!admitted.includes(row.record.id)) return [];
    const attachment = String(++nextAttachment);
    return [
      {
        row,
        attachment,
        share: (live, signal) =>
          shareSelectedMemory(source, row, attachment, live, signal),
      },
    ];
  });
}

async function shareSelectedMemory(
  { repository, bridge, revision }: Selection,
  row: HistorySavedMemory,
  attachment: string,
  live: () => boolean,
  signal: AbortSignal,
) {
  const current = () =>
    live() && !signal.aborted && repository.currentOwner?.() === true;
  if (!current() || !candidate(row)) return;
  const token = await bridge.capture(row.record.id, revision, attachment);
  if (typeof token !== 'string' || !token)
    throw new Error('The selected Memory row is unavailable.');
  let retired = false;
  const retire = () => {
    if (retired) return;
    retired = true;
    bridge.retire(token);
  };
  signal.addEventListener('abort', retire, { once: true });
  try {
    if (!current()) return;
    // Apply the very same schema and lineage checks as the detail screen.
    const versions = await readExactSelectedHistory(
      repository,
      row.record.id,
      current,
    );
    if (!current()) return;
    if (JSON.stringify(versions?.at(-1)) !== JSON.stringify(row.record))
      throw new Error('The selected Memory revision changed.');
    const digest = await fingerprintConsentSnapshot(row.text);
    if (!current()) return;
    const status = await bridge.present(token, digest);
    if (status !== 'cancelled' && status !== 'completed')
      throw new Error('The selected Memory could not be shared.');
  } finally {
    signal.removeEventListener('abort', retire);
    retire();
  }
}
