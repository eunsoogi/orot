import '../testSupport/mockEmptyRecordings';
import { ownedConversationMaterialFixture } from '../../generatedReports/testSupport/ownedPossibilityFixture';
import { installReportProtection } from '../testSupport/reportProtection';
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { Alert, AppState } from 'react-native';
import {
  listGeneratedReports,
  listRecentMaterial,
} from '../../generatedReports/catalog';
import { generatedReportCopy } from '../../generatedReports/text';
import { createNavigationGeometrySnapshot } from '../../navigation/navigationGeometry';
import { openGeometry } from '../../navigation/testSupport/navigationOpenGeometry';
import { readProtectedRecentMaterialPage } from '../../generatedReports/certifiedRecentMaterialPage';
import { openGeneratedReportReader } from '../../generatedReports/readers';
import { loadRecentMaterial } from '../../generatedReports/recentMaterialReader';
import {
  historicalSummaryText,
  standaloneHealthSummaryFixture,
} from '../../generatedReports/testSupport/standaloneHealthSummaryFixture';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { recentTestExecution } from '../testSupport/recentRecordsRouteTestSupport';
import { renderRecordsRouteTest } from '../testSupport/renderRecordsRouteTest';
import { pairRows } from '../../../test-support/pairRows';

jest.mock('../../ragConversation/conversationExecutionNative', () =>
  require('../../../test-support/conversationExecutionNativeMock').conversationExecutionNativeMock(),
);
jest.mock('react-native-safe-area-context', () =>
  require('../../../test-support/safeAreaMock').safeAreaMock(),
);

let mockGeometry: ReturnType<typeof createNavigationGeometrySnapshot>;
jest.mock('../../navigation/NavigationGeometryProvider', () => ({
  ...jest.requireActual('../../navigation/NavigationGeometryProvider'),
  useNavigationGeometry: () => mockGeometry,
}));

jest.mock('../../generatedReports/readers', () => ({
  ...jest.requireActual('../../generatedReports/readers'),
  openGeneratedReportReader: jest.fn(),
}));
jest.mock('../../generatedReports/recentMaterialReader', () => ({
  loadRecentMaterial: jest.fn(),
}));

describe.each(['Summary', 'Possibility', 'Pattern'])('%s', kind => {
  const outcomes = ['commit', 'retire', 'lock', 'foreign', 'stale'];
  if (kind === 'Pattern') outcomes.push('append');
  test.each([
    // Every outcome once per kind; Possibility starts from the other list.
    ...pairRows(
      kind === 'Possibility'
        ? (['catalog', 'recent'] as const)
        : (['recent', 'catalog'] as const),
      outcomes,
    ),
    // The only report in the catalog is deleted, so its list becomes empty.
    ...(kind === 'Summary' ? ([['catalog', 'commit']] as const) : []),
    ...(kind === 'Possibility'
      ? ([
          ['recent', 'linked'],
          ['catalog', 'attachment'],
        ] as const)
      : []),
  ] as const)(
    'protected saved detail from %s behaves identically for %s',
    async (entry, outcome) => {
      const duo = entry === 'recent';
      mockGeometry = createNavigationGeometrySnapshot({
        ...openGeometry,
        reservedRegions: duo ? openGeometry.reservedRegions : [],
      });
      const phase = AppState.currentState;
      AppState.currentState = 'active';
      const f =
        kind === 'Summary'
          ? await standaloneHealthSummaryFixture()
          : await ownedConversationMaterialFixture(kind === 'Pattern');
      const { generation, restore } = installReportProtection();
      try {
        jest
          .mocked(conversationExecutionNative)
          .mockReturnValue(recentTestExecution);
        jest.mocked(openGeneratedReportReader).mockResolvedValue(f.reader);
        jest
          .mocked(loadRecentMaterial)
          .mockImplementation(async (before, options) =>
            readProtectedRecentMaterialPage(
              { database: f.protectedDatabase, isCurrent: () => true },
              before,
              options!,
            ),
          );
        const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
        if (outcome === 'linked')
          await f.database.execute(
            "INSERT INTO conversation_request_sources(request_id,source_id) VALUES('target','linked')",
          );
        if (outcome === 'attachment')
          await f.database.execute(
            "UPDATE conversation_requests SET input_json=json_object('ocr',json_object()) WHERE id='target'",
          );
        const nav = await renderRecordsRouteTest();
        if (entry === 'catalog')
          await fireEvent.press(
            screen.getByTestId('records-open-generated-reports'),
          );
        const prefix =
          entry === 'catalog' ? 'generated-report-' : 'records-recent-source-';
        await fireEvent.press(await screen.findByTestId(prefix + f.row.key));
        await waitFor(() =>
          expect(
            screen.getByText(
              'expectedText' in f ? f.expectedText : historicalSummaryText,
            ),
          ).toBeVisible(),
        );
        const action = 'generated-material-detail-delete';
        if (outcome === 'linked' || outcome === 'attachment') {
          expect(screen.queryByTestId(action)).toBeNull();
          expect(await f.body()).toBeDefined();
          return;
        }
        const dock = await screen.findByTestId(
          'navigation-page-action-surface',
        );
        expect(
          within(dock).getByRole('button', {
            name: generatedReportCopy.catalogRemove,
          }),
        ).toBe(screen.getByTestId(action));
        expect(
          within(
            screen.getByTestId(
              duo ? 'navigation-right-rail' : 'navigation-bottom-single-row',
            ),
          ).getByTestId('navigation-back'),
        ).toBeEnabled();
        const original = await f.body();
        expect(original).toBeDefined();
        await fireEvent.press(await screen.findByTestId(action));
        await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
        expect(alert.mock.calls[0]?.[2]?.[0]?.style).toBe('cancel');
        expect(alert.mock.calls[0]?.[2]?.[1]?.style).toBe('destructive');
        await act(async () => alert.mock.calls[0]?.[2]?.[0]?.onPress?.());
        expect(await f.body()).toEqual(original);
        expect(nav.getSnapshot().currentRoute.name).toBe(
          'generated-report-detail',
        );

        await fireEvent.press(await screen.findByTestId(action));
        await waitFor(() => expect(alert).toHaveBeenCalledTimes(2));
        const confirm = alert.mock.calls[1]?.[2]?.[1]?.onPress;
        expect(confirm).toEqual(expect.any(Function));
        const previousRoute =
          entry === 'catalog' ? 'generated-reports' : 'root';
        await act(async () => alert.mock.calls[0]?.[2]?.[1]?.onPress?.());
        expect(await f.body()).toEqual(original);
        if (outcome === 'foreign') {
          f.replaceOwner();
          await act(async () => confirm?.());
          expect(await f.body()).toEqual(original);
          expect(nav.getSnapshot().currentRoute.name).toBe(
            'generated-report-detail',
          );
          return;
        }
        if (outcome === 'lock' || outcome === 'stale' || outcome === 'append') {
          if (outcome === 'append') {
            if (!('save' in f)) throw Error('Expected a conversation');
            await f.save('added', { question: 'Another synthetic question' });
          } else if (outcome === 'stale')
            await f.database.execute(
              kind !== 'Summary'
                ? 'UPDATE conversation_artifact_sessions SET version=version+1 WHERE id=(SELECT session_id FROM conversation_artifacts WHERE id=?)'
                : "UPDATE symptom_summary_runs SET model_name='changed' WHERE id=?",
              [f.row.id],
            );
          else
            generation.mockResolvedValue(
              '00000000-0000-0000-0000-000000000002',
            );
          await act(async () => confirm?.());
          await waitFor(() => expect(alert).toHaveBeenCalledTimes(3));
          expect(alert.mock.calls[2]?.[0]).toBe(
            generatedReportCopy.catalogRemoveFailed,
          );
          expect(await f.body()).toEqual(original);
          expect(nav.getSnapshot().currentRoute.name).toBe(
            'generated-report-detail',
          );
          return;
        }
        if (outcome === 'retire') {
          await act(async () => {
            expect(await nav.requestBack()).toBe(true);
          });
          expect(nav.getSnapshot().currentRoute.name).toBe(previousRoute);
          await act(async () => confirm?.());
          expect(await f.body()).toEqual(original);
          expect(nav.getSnapshot().currentRoute.name).toBe(previousRoute);
          return;
        }
        await act(async () => confirm?.());
        await waitFor(() =>
          expect(nav.getSnapshot().currentRoute.name).toBe(previousRoute),
        );
        expect(await f.body()).toBeUndefined();
        if ('verifyDeletion' in f) await f.verifyDeletion();
        else
          for (const rows of [
            await listGeneratedReports(f.database),
            await listRecentMaterial(f.database),
          ])
            expect(rows.map(item => item.key)).not.toContain(f.row.key);
        await waitFor(() =>
          expect(screen.queryByTestId(prefix + f.row.key)).toBeNull(),
        );
        expect(
          (
            await f.database.execute(
              'SELECT id FROM health_observations WHERE id=?',
              [f.inside.id],
            )
          ).rows,
        ).toEqual([{ id: f.inside.id }]);
        expect(f.unexpectedSourceRead).not.toHaveBeenCalled();
      } finally {
        await cleanup();
        f.close();
        AppState.currentState = phase;
        restore();
        jest.restoreAllMocks();
      }
    },
  );
});
