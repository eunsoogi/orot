import { render } from '@testing-library/react-native';
import { createDailyReportIdentity } from '@orot/domain';
import type { ExecutionConsentPort } from '@orot/agent-runtime';
import type { SqlDatabase } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { withoutSavedReportChecks } from '../../../storage/testSupport/withoutSavedReportChecks';
import { createDailyReportStorage } from '../../../storage/dailyReportStorage';
import { DailyReportRoute } from '../DailyReportRoute';
import { createDailyReportFeature } from '../dailyReportFeature';
import { openDailyReportPresentationOwner } from '../openDailyReportDatabase';
import {
  prepareReportDatabase,
  reportProvider,
  reportRequest,
  reportService,
} from '../testSupport/dailyReportFailureStageFixtures';

jest.mock('../openDailyReportDatabase', () => ({
  openDailyReportDatabase: jest.fn(),
  openDailyReportPresentationOwner: jest.fn(),
}));

const identity = createDailyReportIdentity('2035-01-01', 'UTC');

async function store(saved: boolean) {
  const f = openSqliteTestDatabase(':memory:');
  await prepareReportDatabase(f.database);
  if (saved)
    expect(
      (await reportService(f.database, reportProvider())(reportRequest()))
        .status,
    ).toBe('completed');
  return f;
}

/** The store owner changes while the display reads: the new owner's saved
 * values are read instead, with no check and no strict lookup. */
test('a display read whose store owner changes reads the new owner saved values only', async () => {
  const previous = await store(false);
  const next = await store(true);
  try {
    // The previous owner is replaced before its read settles.
    jest
      .mocked(openDailyReportPresentationOwner)
      .mockResolvedValueOnce({
        database: previous.database,
        current: () => false,
      })
      .mockResolvedValueOnce({ database: next.database, current: () => true });
    const feature = createDailyReportFeature(
      {} as ExecutionConsentPort,
      {} as Parameters<typeof createDailyReportFeature>[1],
    );
    const result = await withoutSavedReportChecks(() =>
      feature.lookup(identity, undefined, 'overview-presentation'),
    );
    expect(result.status).toBe('saved');
    expect(openDailyReportPresentationOwner).toHaveBeenCalledTimes(2);
  } finally {
    previous.close();
    next.close();
  }
});

/** A failed saved-row read is a failure, never "no saved report" (#3150),
 * and still runs no strict lookup. */
test('a display read whose saved row read fails is an error, with no check', async () => {
  const f = await store(true);
  try {
    const failing: SqlDatabase = {
      execute: f.database.execute,
      transaction: work =>
        f.database.transaction(tx =>
          work({
            ...tx,
            execute: async (query, values) => {
              if (query.includes('SELECT h.active_run_id'))
                throw new Error('synthetic read failure');
              return tx.execute(query, values);
            },
          }),
        ),
    };
    const result = await withoutSavedReportChecks(() =>
      createDailyReportStorage(failing).lookup(
        identity,
        undefined,
        'overview-presentation',
      ),
    );
    expect(result.status).toBe('error');
  } finally {
    f.close();
  }
});

test('leaving the dedicated daily screen cancels its display read', async () => {
  let signal: AbortSignal | undefined;
  const feature = {
    lookup: jest.fn((_identity: unknown, next?: AbortSignal) => {
      signal = next;
      return new Promise(() => {});
    }),
    preview: jest.fn(async () => ({ status: 'not_today' as const })),
    start: jest.fn(),
    active: jest.fn(() => null),
    retain: jest.fn(() => () => {}),
  } as unknown as ReturnType<typeof createDailyReportFeature>;
  const view = await render(
    <DailyReportRoute
      feature={feature}
      initialIdentity={identity}
      providerSelection={null}
      onBack={jest.fn()}
      onChat={jest.fn()}
    />,
  );
  expect(signal?.aborted).toBe(false);
  await view.unmount();
  expect(signal?.aborted).toBe(true);
});

/** The dedicated screen never publishes a report read from a replaced store
 * owner (between the service's last owner check and publishing): it reads
 * the new owner's saved values; a later owner change hides the old body. */
test('the dedicated daily screen publishes only the current owner saved report', async () => {
  const f = await store(true);
  try {
    const saved = await createDailyReportStorage(f.database).lookup(
      identity,
      undefined,
      'overview-presentation',
    );
    let current = true;
    const lookup = jest
      .fn()
      .mockResolvedValueOnce({ ...saved, presentationOwner: () => false })
      .mockResolvedValue({ ...saved, presentationOwner: () => current });
    const feature = {
      lookup,
      preview: jest.fn(async () => ({ status: 'not_today' as const })),
      start: jest.fn(),
      active: jest.fn(() => null),
      retain: jest.fn(() => () => {}),
    } as unknown as ReturnType<typeof createDailyReportFeature>;
    const props = {
      feature,
      initialIdentity: identity,
      providerSelection: null,
      onBack: jest.fn(),
      onChat: jest.fn(),
    };
    const view = await render(<DailyReportRoute {...props} />);
    expect(await view.findByText('저장된 버전 1')).toBeTruthy();
    expect(lookup).toHaveBeenCalledTimes(2);
    current = false;
    await view.rerender(<DailyReportRoute {...props} />);
    expect(view.queryByText('저장된 버전 1')).toBeNull();
  } finally {
    f.close();
  }
});
