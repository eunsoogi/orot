import { render, screen, within } from '@testing-library/react-native';
import { createRecordRepository, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createDailyReportStorage } from '../../../storage/dailyReportStorage';
import type { DailyReportLookup } from '../../../storage/dailyReportStorageTypes';
import { GeneratedReportContent } from '../../../generatedReports/GeneratedReportContent';
import { OverviewRetainedDailyWidget } from '../../../routes/overview/OverviewRetainedDailyWidget';
import { DailyReportSavedSection } from '../DailyReportSavedSection';
import { dailyReportPresentation } from '../conversationDailyReportText';
import { dailyReportMainClaims } from '../dailyReportFocus';
import {
  calendarFixture,
  calendarReportService,
  calendarTestRequest,
} from '../testSupport/dailyReportCalendarTestFixture';
import { dailyReportGuidanceDays } from '../testSupport/dailyReportGuidanceDays';

type Saved = Extract<DailyReportLookup, { status: 'saved' }>;

const views = {
  route: (saved: Saved) => (
    <DailyReportSavedSection
      saved={saved}
      feature={{ lookup: jest.fn() } as never}
      onChat={jest.fn()}
      onStale={jest.fn()}
    />
  ),
  widget: (saved: Saved) => (
    <OverviewRetainedDailyWidget
      read={{ status: 'saved', value: saved }}
      busy={false}
      disabled={false}
      onCreate={jest.fn()}
      dailyReportSources={undefined}
      canAct={() => true}
      invalidate={jest.fn()}
    />
  ),
  records: (saved: Saved) => (
    <GeneratedReportContent
      detail={{ paragraphs: [], dailyReport: dailyReportPresentation(saved) }}
      savedReader
    />
  ),
};

const inside = (kind: string, text: string) =>
  screen
    .queryAllByTestId(`conversation-a2ui-${kind}`)
    .some(node => within(node).queryByText(text) !== null);

/** The #3133 guidance survives each Daily Summary surface: priority order,
 * key card, gap list, evidence row and the bounded next-day step. */
async function expectGuidance(day: string, saved: Saved) {
  const claims = dailyReportMainClaims(saved.report.supportedContext, true);
  const texts = claims.map(item => item.text);
  for (const view of Object.values(views)) {
    const ui = await render(view(saved));
    try {
      const shown = screen
        .getAllByText(/./)
        .map(node => [node.props.children].flat().join(''));
      const order = texts.map(text => shown.indexOf(text));
      expect(order.every(index => index >= 0)).toBe(true);
      expect([...order].sort((a, b) => a - b)).toEqual(order);
      for (const text of texts) expect(inside('column', text)).toBe(true);
      expect(inside('card', texts[0]!)).toBe(true);
      if (claims.some(item => item.sourceReferences.length))
        expect(
          within(screen.getAllByTestId('conversation-a2ui-row')[0]!).getByText(
            /근거 기록 \d+건/,
          ),
        ).toBeVisible();
      for (const claim of claims.filter(item => item.focus === 'gap'))
        expect(inside('list', claim.text)).toBe(true);
      if (day === 'sleepOnly') {
        expect(texts[0]).toContain('평소와 비교할 수 있는 측정이 없어');
        expect(claims.filter(item => item.focus === 'follow_up')).toHaveLength(
          1,
        );
      }
      if (day.startsWith('uncompared:'))
        expect(texts[0]).toContain('평소 기록과 비교하지 않아');
    } finally {
      await ui.unmount();
    }
  }
}

test.each([
  'mixed',
  'uncompared:heart_rate',
  'comparableWithoutHistory',
  'sleepOnly',
])(
  'Daily Summary guidance renders as A2UI on first display and after reopening (%s)',
  async day => {
    const connection = openSqliteTestDatabase(':memory:');
    const native = calendarFixture();
    native.revoke();
    try {
      await runMigrations(connection.database);
      const repository = createRecordRepository(connection.database);
      for (const record of dailyReportGuidanceDays[day]!)
        if ('eventKind' in record) await repository.put('dose_event', record);
        else await repository.put('health_observation', record);
      const { run } = calendarReportService(connection.database, native);
      const completed = await run(calendarTestRequest());
      if (completed.status !== 'completed')
        throw new Error(JSON.stringify(completed));
      for (let open = 0; open < 2; open++) {
        // Each open reads the saved report back through a new storage owner.
        const saved = await createDailyReportStorage(
          connection.database,
          native.read,
        ).lookup(completed.context.identity);
        if (saved.status !== 'saved') throw new Error(saved.status);
        await expectGuidance(day, saved);
      }
      if (day === 'comparableWithoutHistory')
        expect(
          (
            (await createDailyReportStorage(
              connection.database,
              native.read,
            ).lookup(completed.context.identity)) as Saved
          ).report.supportedContext.some(item => item.focus === 'gap'),
        ).toBe(true);
    } finally {
      connection.close();
    }
  },
);
