import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import { GeneratedReportDetailDestination } from '../GeneratedReportDetailDestination';
import { NavigationMotionContext } from '../../navigation/NavigationMotionContext';
import { GeneratedReportContent } from '../GeneratedReportContent';
import { quarantinedHistoryFixture } from '../../aiFeatures/integration/testSupport/quarantinedHistoryFixture';
import {
  createGeneratedReportReader,
  openGeneratedReportReader,
} from '../readers';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { generatedReportCopy as copy } from '../text';
import { listRecentMaterial } from '../catalog';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { renderRecordsRouteTest } from '../../routes/testSupport/renderRecordsRouteTest';

jest.mock('../readers', () => ({
  ...jest.requireActual('../readers'),
  openGeneratedReportReader: jest.fn(),
}));
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));
jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);
const original = '심박수 128 count/min 기록이 있어요.';

async function fixture() {
  const f = await quarantinedHistoryFixture();
  const unexpectedSourceRead = jest.fn(async () => {
    throw new Error('Historical display cannot open source readers.');
  });
  const protectedDatabase = guardedNativeDatabase(f.database);
  const reader = createGeneratedReportReader(
    protectedDatabase,
    {
      data: unexpectedSourceRead,
      records: async () => f.repository,
    },
    owner => owner === protectedDatabase,
  );
  const row = (await reader.list()).find(item => item.id === f.saved.id)!;
  const revise = (value: number | string) => {
    const path = typeof value === 'number' ? '$.value.amount' : '$.value.unit';
    return f.database.execute(
      'UPDATE health_observations SET payload_json=json_set(payload_json,?,?) WHERE id=?',
      [path, value, f.inside.id],
    );
  };
  const body = async () =>
    (
      await f.database.execute(
        'SELECT result_json FROM symptom_summary_runs WHERE id=?',
        [row.id],
      )
    ).rows[0]?.result_json;
  const read = (signal = new AbortController().signal, onLost = jest.fn()) =>
    reader.read(row, signal, onLost);
  return { ...f, row, revise, read, body, reader, unexpectedSourceRead };
}

async function recent({ database, row }: Awaited<ReturnType<typeof fixture>>) {
  return (await listRecentMaterial(database)).find(
    item => item.key === row.key,
  );
}

type Native = NonNullable<ReturnType<typeof conversationExecutionNative>>;
type Event = Parameters<Parameters<Native['subscribe']>[0]>[0];
function nativeProtection() {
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
    currentPhase: () => 'active',
    protectedDataAvailable: verify,
    subscribe: subscribed,
  } as unknown as Native);
  return {
    verify,
    subscribed,
    lock: () =>
      listeners.forEach(listener =>
        listener({ kind: 'protectedData', available: false } as Event),
      ),
  };
}
beforeEach(() => {
  nativeProtection();
});
test.each([83, 'beats/min'])(
  'same-record correction to %s keeps the exact body',
  async value => {
    const f = await fixture();
    try {
      const bytes = await f.body();
      await f.revise(value);
      expect(await f.body()).toBe(bytes);
      const { removalVersion: _, ...recentRow } = f.row;
      expect(await recent(f)).toEqual({ ...recentRow, unavailable: false });
      const detail = await f.read();
      expect(detail?.paragraphs).toContain(original);
      expect(detail?.warning).toBe(copy.historicalHealthSummary);
      const sources = detail?.conversationSources;
      expect(sources?.citations).toHaveLength(1);
      if (!sources || !('standaloneSummaryRevision' in sources.target))
        throw new Error('Missing standalone source target.');
      const { target, citations } = sources;
      const openSource = () =>
        f.reader.standaloneSummarySources?.(
          target,
          citations[0]!.ordinal,
          new AbortController().signal,
        );
      const verify = jest.mocked(
        conversationExecutionNative()!.protectedDataAvailable,
      );
      verify.mockResolvedValueOnce(false);
      expect(await openSource()).toBeUndefined();
      const selected = await openSource();
      expect(selected).toBeDefined();
      const source = await selected?.read(new AbortController().signal);
      expect(source).toMatchObject({
        status: 'available',
        document: {
          sourceKind: 'health_context_period',
          report: {
            quantities: [
              expect.objectContaining({
                unit: typeof value === 'string' ? value : 'count/min',
                days: [
                  expect.objectContaining({
                    latest: typeof value === 'number' ? value : 72,
                  }),
                ],
              }),
            ],
          },
        },
      });
      expect(f.unexpectedSourceRead).not.toHaveBeenCalled();
      const onOpenCitation = jest.fn();
      const ui = await render(
        <NavigationMotionContext.Provider value>
          <GeneratedReportContent
            detail={detail!}
            onOpenCitation={onOpenCitation}
          />
        </NavigationMotionContext.Provider>,
      );
      expect(ui.getByText(original)).toBeVisible();
      const sourceButton = ui.getByRole('button', { name: '건강 기록' });
      expect(sourceButton).toBeVisible();
      await fireEvent.press(sourceButton);
      expect(onOpenCitation).toHaveBeenCalledWith(
        { target: sources.target, ordinal: sources.citations[0]!.ordinal },
        sources.citations[0],
      );
      verify.mockResolvedValueOnce(false);
      expect(await selected?.read(new AbortController().signal)).toEqual({
        status: 'unavailable',
      });
      await ui.unmount();
      await f.quarantine();
      expect(await recent(f)).toBeUndefined();
      expect(await f.read()).toBeNull();
      expect(await selected?.read(new AbortController().signal)).toEqual({
        status: 'unavailable',
      });
    } finally {
      f.close();
    }
  },
);

test.each(['Back', 'native lock'] as const)(
  'the visible Records source handles %s after loading the edited period',
  async action => {
    AppState.currentState = 'active';
    const protection = nativeProtection();
    const f = await fixture();
    try {
      await f.revise(83);
      jest.mocked(openGeneratedReportReader).mockResolvedValue(f.reader);
      const navigation = await renderRecordsRouteTest();
      await fireEvent.press(
        screen.getByTestId('records-open-generated-reports'),
      );
      await fireEvent.press(
        await screen.findByTestId(`generated-report-${f.row.key}`),
      );
      await waitFor(() => expect(screen.getByText(original)).toBeVisible());
      await fireEvent.press(
        await screen.findByTestId('generated-report-source-citation-0'),
      );
      expect(navigation.getSnapshot().currentRoute.name).toBe(
        'generated-report-source',
      );
      expect(
        await screen.findByTestId('ai-feature-source-content'),
      ).toBeVisible();
      if (action === 'native lock') {
        await act(async () => protection.lock());
        expect(AppState.currentState).toBe('active');
        expect(
          screen.getByTestId('generated-report-source-unavailable'),
        ).toBeVisible();
        expect(screen.queryByTestId('ai-feature-source-content')).toBeNull();
      } else {
        await fireEvent.press(screen.getByTestId('navigation-back'));
        await waitFor(() => expect(screen.getByText(original)).toBeVisible());
      }
    } finally {
      f.close();
    }
  },
);

test('a source deleted after selection cannot be opened from the saved binding', async () => {
  const f = await fixture();
  try {
    await f.revise(83);
    const sources = (await f.read())?.conversationSources;
    if (!sources || !('standaloneSummaryRevision' in sources.target))
      throw new Error('Missing standalone source target.');
    const signal = new AbortController().signal;
    const selected = await f.reader.standaloneSummarySources?.(
      sources.target,
      sources.citations[0]!.ordinal,
      signal,
    );
    expect(selected).toBeDefined();
    await f.repository.delete('health_observation', f.inside.id);
    expect(await selected?.read(signal)).toEqual({ status: 'unavailable' });
    expect(
      await f.reader.standaloneSummarySources?.(sources.target, 0, signal),
    ).toBeUndefined();
  } finally {
    f.close();
  }
});

test.each([
  'rewrite-and-restore',
  'replace',
  'delete',
  'source-delete',
  'unclassified-first',
  'clean-replace',
  'later-unknown-origin',
  'source-reinsert',
  'unattested-legacy',
] as const)('body trust never survives %s', async mode => {
  const f = await fixture();
  try {
    const bytes = await f.body();
    if (mode === 'unclassified-first') {
      await f.database.execute(
        'INSERT INTO conversation_invalid_summaries VALUES (?)',
        [f.row.id],
      );
      await f.revise(83);
    } else if (mode === 'clean-replace') {
      await f.database.execute(
        'INSERT OR REPLACE INTO symptom_summary_runs SELECT * FROM symptom_summary_runs WHERE id=?',
        [f.row.id],
      );
    } else if (mode === 'unattested-legacy') {
      await f.database.execute(
        'DELETE FROM standalone_summary_body_receipts WHERE summary_id=?',
        [f.row.id],
      );
      await f.revise(86);
    } else {
      await f.revise(86);
      expect(await f.read()).not.toBeNull();
      if (mode === 'rewrite-and-restore') {
        await f.database.execute(
          "UPDATE symptom_summary_runs SET result_json=json_set(result_json,'$.analysis.hypotheses[0].summary','changed') WHERE id=?",
          [f.row.id],
        );
        await f.database.execute(
          'UPDATE symptom_summary_runs SET result_json=? WHERE id=?',
          [bytes!, f.row.id],
        );
      }
      if (mode === 'replace')
        await f.database.execute(
          'INSERT OR REPLACE INTO symptom_summary_runs SELECT * FROM symptom_summary_runs WHERE id=?',
          [f.row.id],
        );
      if (mode === 'delete')
        await f.database.execute(
          'DELETE FROM symptom_summary_runs WHERE id=?',
          [f.row.id],
        );
      if (mode === 'source-delete')
        await f.repository.delete('health_observation', f.inside.id);
      if (mode === 'later-unknown-origin')
        await f.database.execute(
          "UPDATE health_observations SET payload_json=json_set(payload_json,'$.provenance.source.sourceIdentifier','updated-source') WHERE id=?",
          [f.inside.id],
        );
      if (mode === 'source-reinsert')
        await f.database.execute(
          'INSERT OR REPLACE INTO health_observations SELECT * FROM health_observations WHERE id=?',
          [f.inside.id],
        );
    }
    expect(await recent(f)).toBeUndefined();
    expect(await f.read()).toBeNull();
    expect(f.unexpectedSourceRead).not.toHaveBeenCalled();
  } finally {
    f.close();
  }
});

test('while native protection is held, locking retires the selected historical read permanently', async () => {
  const f = await fixture();
  const native = nativeProtection();
  try {
    await f.revise(84);
    let release!: (allowed: boolean) => void;
    let entered!: () => void;
    const pending = new Promise<void>(resolve => {
      entered = resolve;
    });
    native.verify.mockImplementationOnce(
      () =>
        new Promise<boolean>(resolve => {
          release = resolve;
          entered();
        }),
    );
    const controller = new AbortController();
    const lost = jest.fn(() => controller.abort());
    const reading = f.read(controller.signal, lost);
    await pending;
    await act(() => native.lock());
    expect(lost).toHaveBeenCalledTimes(1);
    release(true);
    expect(await reading).toBeNull();
    expect(native.verify).toHaveBeenCalledTimes(1);
    expect(f.unexpectedSourceRead).not.toHaveBeenCalled();
  } finally {
    f.close();
  }
});

test('the mounted Records destination erases a historical result when its native view lease is revoked', async () => {
  const f = await fixture();
  const native = nativeProtection();
  const previous = AppState.currentState;
  AppState.currentState = 'active';
  try {
    await f.revise(85);
    jest.mocked(openGeneratedReportReader).mockResolvedValue(f.reader);
    const ui = await render(
      <NavigationMotionContext.Provider value>
        <GeneratedReportDetailDestination active row={f.row} />
      </NavigationMotionContext.Provider>,
    );
    try {
      expect(await ui.findByText(original)).toBeVisible();
      await act(() => native.lock());
      expect(ui.queryByText(original)).toBeNull();
      expect(ui.getByText(copy.unavailable)).toBeVisible();
      expect(f.unexpectedSourceRead).not.toHaveBeenCalled();
    } finally {
      await ui.unmount();
    }
  } finally {
    AppState.currentState = previous;
    f.close();
  }
});
