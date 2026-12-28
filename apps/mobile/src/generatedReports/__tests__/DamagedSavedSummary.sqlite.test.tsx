import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import type { AiFeatureLocalData } from '../../aiFeatures/integration/localData';
import { GeneratedReportBrowser } from '../GeneratedReportBrowser';
import { createGeneratedReportReader } from '../readers';
import {
  damageCases,
  incomplete,
  marker,
  seedDamagedSummary,
  unreadable,
  type SummaryKind,
} from '../testSupport/damagedSavedSummaryFixture';
import { t } from '../../i18n';

type Damage = Parameters<typeof seedDamagedSummary>[1];

/** Store the damaged row beside an intact one and open the real Records list. */
async function openRecords(
  kind: SummaryKind,
  damage: Damage,
  check: () => Promise<void>,
) {
  const f = await seedDamagedSummary(kind, damage, 'raw');
  try {
    const reader = createGeneratedReportReader(f.db, {
      data: async () => ({ readHealthContext: f.read }) as AiFeatureLocalData,
      records: async () => f.repository,
    });
    const view = await render(
      <GeneratedReportBrowser open={async () => reader} />,
    );
    try {
      await fireEvent.press(screen.getByTestId('generated-report-open'));
      expect(
        await screen.findByTestId('generated-report-summary:intact'),
      ).toBeTruthy();
      await check();
    } finally {
      await view.unmount();
    }
    // Reading never repairs, rewrites or removes the damaged row.
    expect(
      (
        await f.db.execute(
          'SELECT result_json FROM symptom_summary_runs WHERE id = ?',
          [f.body.id],
        )
      ).rows,
    ).toEqual([{ result_json: f.stored }]);
  } finally {
    f.close();
  }
}

/** Body damage does not let the catalog guess a report type or expose its text. */
test.each(damageCases(unreadable))(
  'Records lists a saved $kind row with $name as unavailable',
  ({ kind, damage }) =>
    openRecords(kind, damage, async () => {
      const row = await screen.findByTestId('generated-report-summary:damaged');
      expect(
        within(row).getByText(t('settings.aiTools.group.saved')),
      ).toBeVisible();
      expect(
        within(row).getByText(/현재 열 수 없는 자료예요\./u),
      ).toBeVisible();
      await fireEvent.press(row);
      expect(
        await screen.findByText('현재 열 수 없는 자료예요.'),
      ).toBeVisible();
      expect(screen.queryByText(marker)).toBeNull();
    }),
);

/** The row stays listed, and opening it shows the unavailable notice, no text. */
test.each(damageCases(incomplete))(
  'Records lists a saved $kind row with $name but no text',
  ({ kind, damage }) =>
    openRecords(kind, damage, async () => {
      await fireEvent.press(
        screen.getByTestId('generated-report-summary:damaged'),
      );
      expect(
        await screen.findByText(/현재 열람할 수 없는 저장 결과예요/u),
      ).toBeTruthy();
      expect(screen.queryByText(marker)).toBeNull();
    }),
);
