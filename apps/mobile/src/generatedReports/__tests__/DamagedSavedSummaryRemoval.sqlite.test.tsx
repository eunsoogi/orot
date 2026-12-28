import '../../../test-support/mocks/conversationExecution';
import { fireEvent, waitFor, within } from '@testing-library/react-native';
import { createSummaryArtifactDiscovery } from '../../aiFeatures/integration/summaryArtifactDiscovery';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { localData } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import {
  listGeneratedReports,
  listRecentMaterial,
  readProtectedOrdinaryCatalog,
} from '../catalog';
import { canRemoveCatalogRow } from '../otherCatalogExclusions';
import { withRecordsScreen } from '../testSupport/recordsScreen';
import {
  damageCases,
  marker,
  seedDamagedSummary,
  unreadable,
} from '../testSupport/damagedSavedSummaryFixture';
import { t } from '../../i18n';

test.each(damageCases(unreadable))(
  'a previously committed $kind with $name remains unavailable and deletable without model use',
  async ({ kind, damage }) => {
    const f = await seedDamagedSummary(kind, damage, 'saved');
    const rows = () =>
      f.db
        .execute('SELECT * FROM symptom_summary_runs ORDER BY id')
        .then(result => result.rows);
    try {
      const before = await rows();
      expect(before).toHaveLength(2);
      expect(before[0]).toMatchObject({
        id: 'damaged',
        created_at: f.body.createdAt,
        result_json: f.stored,
      });
      expect(before[1]).toMatchObject({ id: 'intact' });
      const signal = new AbortController().signal;
      const registry = new LocalEvidenceReferenceRegistry();
      const discovery = createSummaryArtifactDiscovery({
        database: f.db,
        storage: f.summaryStorage,
        registry,
        data: { ...localData([]).data, readHealthContext: f.read },
      });
      expect(
        (await discovery.search({ query: '', limit: 20, signal })).items.map(
          item => item.id,
        ),
      ).toEqual(['intact']);
      expect(await discovery.readForModel('damaged', signal)).toBeNull();
      expect(await discovery.readForModel('intact', signal)).not.toBeNull();
      expect((await listRecentMaterial(f.db)).map(row => row.id)).toEqual([
        'intact',
      ]);
      let indexed: Awaited<ReturnType<typeof readProtectedOrdinaryCatalog>> =
        [];
      await f.db.transaction(async tx => {
        indexed = await readProtectedOrdinaryCatalog(tx, undefined, signal);
      });
      expect(indexed.map(row => row.id)).toEqual(['intact']);
      await withRecordsScreen(f.db, async (ui, confirm) => {
        const row = await ui.findByTestId('generated-report-summary:damaged');
        expect(
          within(row).getByText(t('settings.aiTools.group.saved')),
        ).toBeVisible();
        expect(
          within(row).getByText(/현재 열 수 없는 자료예요\./u),
        ).toBeVisible();
        const catalog = await listGeneratedReports(f.db, undefined, true);
        const metadata = catalog.find(item => item.key === 'summary:damaged')!;
        expect(metadata).toMatchObject({
          id: 'damaged',
          origin: 'summary',
          unavailable: true,
          createdAt: f.body.createdAt,
        });
        expect(metadata.removalVersion).toBeTruthy();
        expect(canRemoveCatalogRow(metadata)).toBe(true);
        expect(catalog.find(item => item.id === 'intact')).toMatchObject({
          kind,
          unavailable: false,
        });
        await fireEvent.press(row);
        expect(await ui.findByText('현재 열 수 없는 자료예요.')).toBeVisible();
        expect(ui.queryByText(marker)).toBeNull();
        expect(ui.queryByRole('link')).toBeNull();
        expect(await rows()).toEqual(before);
        await fireEvent.press(ui.getByTestId('generated-report-back'));
        await confirm('summary:damaged');
        await waitFor(() =>
          expect(
            ui.queryByTestId('generated-report-summary:damaged'),
          ).toBeNull(),
        );
        expect(ui.getByTestId('generated-report-summary:intact')).toBeVisible();
        expect(await rows()).toEqual([before[1]]);
      });
      expect((await listGeneratedReports(f.db)).map(row => row.id)).toEqual([
        'intact',
      ]);
      expect((await listRecentMaterial(f.db)).map(row => row.id)).toEqual([
        'intact',
      ]);
      expect(await discovery.readForModel('damaged', signal)).toBeNull();
    } finally {
      f.close();
    }
  },
);
