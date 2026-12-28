import '../testSupport/mockReportReader';
import '../../../test-support/mocks/conversationExecution';
import { act, render, waitFor, within } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import {
  installReportAppState,
  reportNativeWitness,
} from '../../routes/testSupport/generatedReportPublicSourceFixture';
import { GeneratedReportBrowser } from '../GeneratedReportBrowser';
import { NavigationMotionContext } from '../../navigation/NavigationMotionContext';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { window } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { GeneratedReportDetailDestination } from '../GeneratedReportDetailDestination';
import { listGeneratedReports } from '../catalog';
import {
  createGeneratedReportReader,
  openGeneratedReportReader,
} from '../readers';
import { prepareOtherCatalogRemoval } from '../otherCatalogExclusions';
import { withRecordsScreen } from '../testSupport/recordsScreen';
import {
  marker,
  seedDamagedSummary,
  unreadable,
} from '../testSupport/damagedSavedSummaryFixture';
import { formatDateTime, t } from '../../i18n';
import { generatedMaterialDate } from '../generatedMaterialDate';

const damage = unreadable['text cut off'];

test('an unavailable standalone has its own exact linked copies and no stale delete authority', async () => {
  const f = await seedDamagedSummary(
    'health_summary',
    damage,
    'saved',
    async fixture => {
      for (const summaryId of ['damaged', 'intact'])
        await fixture.save(`card-${summaryId}`, {
          healthSummary: { summaryId, window },
        });
      await fixture.save('unrelated', {});
    },
  );
  const copies = async () =>
    (await f.db.execute('SELECT * FROM conversation_artifacts ORDER BY id'))
      .rows;
  const summaries = async () =>
    (await f.db.execute('SELECT * FROM symptom_summary_runs ORDER BY id')).rows;
  const select = async () => {
    const row = (await listGeneratedReports(f.db, undefined, true)).find(
      item => item.key === 'summary:damaged',
    );
    if (!row) throw new Error('Missing exact unavailable row');
    return row;
  };
  try {
    const original = await copies();
    expect(original.map(row => row.id)).toEqual([
      'card-damaged',
      'card-intact',
      'unrelated',
    ]);
    const raw = await summaries();
    const row = await select();
    expect(row).toMatchObject({
      unavailable: true,
      kind: 'unavailable_summary',
    });
    const authority = {
      current: () => true,
      confirmProtected: async () => true,
    };
    const stale = await prepareOtherCatalogRemoval(f.db, row, authority);
    expect(stale).toBeDefined();
    await f.db.execute(
      "UPDATE symptom_summary_runs SET result_json=? WHERE id='damaged'",
      [f.stored + ' '],
    );
    await f.db.execute(
      "UPDATE symptom_summary_runs SET result_json=? WHERE id='damaged'",
      [f.stored],
    );
    expect(await summaries()).toEqual(raw);
    expect(await stale?.()).toBe(false);
    expect(await copies()).toEqual(original);
    const revised = await select();
    expect(revised.removalVersion).not.toEqual(row.removalVersion);
    await withRecordsScreen(f.db, async (ui, confirm) => {
      await confirm(row.key);
      await waitFor(() =>
        expect(ui.queryByTestId('generated-report-summary:damaged')).toBeNull(),
      );
      expect(ui.getByTestId('generated-report-summary:intact')).toBeVisible();
    });
    expect(await summaries()).toEqual([raw[1]]);
    expect(await copies()).toEqual(original.slice(1));
  } finally {
    f.close();
  }
});

test.each([
  ['list', 'possibilities'],
  ['list', 'health_summary'],
  ['detail', 'possibilities'],
  ['detail', 'health_summary'],
] as const)(
  'the damaged %s (%s) keeps exact neutral metadata through leaving, lock and return',
  async (surface, kind) => {
    const f = await seedDamagedSummary(kind, damage, 'saved');
    const database = guardedNativeDatabase(f.db);
    const previous = AppState.currentState;
    AppState.currentState = 'active';
    const move = installReportAppState();
    const witness = reportNativeWitness();
    jest.mocked(conversationExecutionNative).mockReturnValue(witness.adapter);
    try {
      const reader = createGeneratedReportReader(
        database,
        undefined,
        owner => owner === database,
      );
      jest.mocked(openGeneratedReportReader).mockResolvedValue(reader);
      const before = (
        await f.db.execute('SELECT * FROM symptom_summary_runs ORDER BY id')
      ).rows;
      const row = (await reader.list()).find(
        item => item.key === 'summary:damaged',
      );
      if (!row) throw new Error('Missing exact unavailable row');
      expect(row).toMatchObject({
        id: 'damaged',
        createdAt: f.body.createdAt,
        kind: 'unavailable_summary',
        unavailable: true,
      });
      const list = jest.spyOn(reader, 'list');
      const read = jest.spyOn(reader, 'read');
      const ownership = { isCurrent: () => true, subscribe: () => () => {} };
      const ui = await render(
        <NavigationMotionContext.Provider value>
          {surface === 'list' ? (
            <GeneratedReportBrowser
              destination
              ownership={ownership}
              open={async () => reader}
            />
          ) : (
            <GeneratedReportDetailDestination row={row} active />
          )}
        </NavigationMotionContext.Provider>,
      );
      const check = () => {
        if (surface === 'list') {
          const item = ui.getByTestId('generated-report-summary:damaged');
          expect(
            within(item).getByText(t('settings.aiTools.group.saved')),
          ).toBeVisible();
          expect(
            within(item).getByText(
              `${formatDateTime(new Date(row.createdAt))} 현재 열 수 없는 자료예요.`,
              { exact: true },
            ),
          ).toBeVisible();
          expect(
            ui.getByTestId('generated-report-summary:intact'),
          ).toBeVisible();
        } else {
          expect(
            ui.getByTestId('generated-material-detail-title'),
          ).toHaveTextContent(t('settings.aiTools.group.saved'));
          expect(ui.getByText('현재 열 수 없는 자료예요.')).toBeVisible();
          const metadata = ui.getByTestId('generated-material-detail-metadata');
          expect(
            within(metadata).getByText(
              `기록 시각: ${generatedMaterialDate(row.createdAt)}`,
              { exact: true },
            ),
          ).toBeVisible();
          expect(
            within(metadata).getByText('보관 위치: 저장된 분석', {
              exact: true,
            }),
          ).toBeVisible();
        }
        expect(ui.queryByText(marker)).toBeNull();
        expect(ui.queryByText(/이전 버전이거나 출처의 변경/u)).toBeNull();
        expect(ui.queryByRole('link')).toBeNull();
        expect(list).toHaveBeenCalledTimes(surface === 'list' ? 1 : 0);
        expect(read).toHaveBeenCalledTimes(surface === 'list' ? 0 : 1);
      };
      try {
        await waitFor(check);
        await move('inactive');
        check();
        await move('background');
        check();
        await act(() => witness.set(false, true));
        expect(await witness.protectedDataAvailable()).toBe(false);
        check();
        await act(() => witness.set(true, true));
        expect(await witness.protectedDataAvailable()).toBe(true);
        check();
        await move('active');
        check();
        expect(
          (await f.db.execute('SELECT * FROM symptom_summary_runs ORDER BY id'))
            .rows,
        ).toEqual(before);
      } finally {
        await ui.unmount();
      }
    } finally {
      jest.mocked(openGeneratedReportReader).mockReset();
      jest.restoreAllMocks();
      AppState.currentState = previous;
      f.close();
    }
  },
);
