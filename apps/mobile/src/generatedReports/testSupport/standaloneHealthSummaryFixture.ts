import { AppState } from 'react-native';
import { quarantinedHistoryFixture } from '../../aiFeatures/integration/testSupport/quarantinedHistoryFixture';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { listRecentMaterial } from '../catalog';
import { createGeneratedReportReader } from '../readers';

export const historicalSummaryText = '심박수 128 count/min 기록이 있어요.';

/** `summaryText` builds a separate database whose report shares the ID and
 * creation time but not the body. */
export async function standaloneHealthSummaryFixture(summaryText?: string) {
  const f = await quarantinedHistoryFixture(summaryText);
  const unexpectedSourceRead = jest.fn(async () => {
    throw new Error('Historical display cannot open source readers.');
  });
  const protectedDatabase = guardedNativeDatabase(f.database);
  let current = true;
  const reader = createGeneratedReportReader(
    protectedDatabase,
    {
      data: unexpectedSourceRead,
      records: async () => f.repository,
    },
    owner => current && owner === protectedDatabase,
  );
  const row = (await reader.list()).find(item => item.id === f.saved.id)!;
  const revise = (value: number | string) => {
    const path = typeof value === 'number' ? '$.value.amount' : '$.value.unit';
    return f.database.execute(
      'UPDATE health_observations SET payload_json=json_set(payload_json,?,?) WHERE id=?',
      [path, value, f.inside.id],
    );
  };
  // #3142: a row that only falls inside the summary period no longer changes
  // or removes it. Tests of source-driven changes cite the row directly.
  const cite = () =>
    f.database.execute(
      "INSERT INTO symptom_summary_sources (summary_id, record_kind, record_id) VALUES (?, 'health_observation', ?)",
      [row.id, f.inside.id],
    );
  const body = async () =>
    (
      await f.database.execute(
        'SELECT result_json FROM symptom_summary_runs WHERE id=?',
        [row.id],
      )
    ).rows[0]?.result_json;
  const read = (signal = new AbortController().signal, onLost = jest.fn()) =>
    reader.read(row, signal, onLost);
  return {
    replaceOwner: () => {
      current = false;
    },
    ...f,
    protectedDatabase,
    row,
    revise,
    cite,
    read,
    body,
    reader,
    unexpectedSourceRead,
  };
}

export async function recentSummary({
  database,
  row,
}: Awaited<ReturnType<typeof standaloneHealthSummaryFixture>>) {
  return (await listRecentMaterial(database)).find(
    item => item.key === row.key,
  );
}

type Native = NonNullable<ReturnType<typeof conversationExecutionNative>>;
type Event = Parameters<Parameters<Native['subscribe']>[0]>[0];
export function holdMockHealthSummaryProtection() {
  const listeners = new Set<(event: Event) => void>();
  const verify = jest.fn<Promise<boolean>, []>().mockResolvedValue(true);
  const subscribed = jest.fn((next: (event: Event) => void) => {
    listeners.add(next);
    return () => {
      listeners.delete(next);
    };
  });
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () =>
      AppState.currentState === 'background' ? 'background' : 'active',
    protectedDataAvailable: verify,
    subscribe: subscribed,
  } as unknown as Native);
  return {
    verify,
    subscribed,
    phase: () =>
      listeners.forEach(listener => listener({ kind: 'phase' } as Event)),
    lock: () =>
      listeners.forEach(listener =>
        listener({ kind: 'protectedData', available: false } as Event),
      ),
  };
}
