import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { createRecordRepository, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createDailyReportStorage } from '../../../storage/dailyReportStorage';
import type { DailyReportLookup } from '../../../storage/dailyReportStorageTypes';
import { GeneratedReportContent } from '../../../generatedReports/GeneratedReportContent';
import { OverviewRetainedDailyWidget } from '../../../routes/overview/OverviewRetainedDailyWidget';
import { DailyReportSavedSection } from '../DailyReportSavedSection';
import {
  conversationDailyReportText,
  dailyReportPresentation,
} from '../conversationDailyReportText';
import { ConversationMessage } from '../../../ragConversation/ConversationMessage';
import { dailyReportSectionDisplay } from '../../../ragConversation/dailyReportSectionDisplay';
import { SavedGeneratedReportBody } from '../../../memory/SavedGeneratedReportBody';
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
  // The bookmark reader receives the same structure SavedGeneratedReportDetail loads.
  bookmark: (saved: Saved) => (
    <SavedGeneratedReportBody
      result={{ paragraphs: [], dailyReport: dailyReportPresentation(saved) }}
    />
  ),
  // Chat shows the section layout saved with the answer, with no read.
  chat: (saved: Saved) => (
    <ConversationMessage
      message={{
        id: 1,
        role: 'assistant',
        restoredHistory: true,
        content: conversationDailyReportText(saved),
        dailyReport: {
          identity: saved.context.identity,
          runId: saved.runId,
          revision: saved.revision,
        },
        dailyReportSections: dailyReportSectionDisplay(saved),
      }}
      showCitations={false}
      onOpenSource={jest.fn()}
      onLinkError={jest.fn()}
    />
  ),
};

const inside = (
  kind: string,
  text: string,
  shownScreen: Pick<typeof screen, 'queryAllByTestId'> = screen,
) =>
  shownScreen
    .queryAllByTestId(`conversation-a2ui-${kind}`)
    .some(node => within(node).queryByText(text) !== null);

/** The #3133 guidance survives each Daily Summary surface: priority order,
 * key card, gap list, evidence row and the bounded next-day step. */
async function expectGuidance(
  day: string,
  saved: Saved,
  database: { execute: (...args: never[]) => unknown },
) {
  const claims = dailyReportMainClaims(saved.report.supportedContext, true);
  const texts = claims.map(item => item.text);
  const counts = dailyReportPresentation(saved).sections.flatMap(section =>
    section.evidenceCount ? [section.evidenceCount] : [],
  );
  for (const [name, view] of Object.entries(views)) {
    // Showing a saved chat answer runs no SQL at all (only the save verifies).
    const reads = jest.spyOn(database, 'execute');
    const ui = await render(view(saved));
    if (name === 'chat') expect(reads).not.toHaveBeenCalled();
    reads.mockRestore();
    try {
      const shownScreen =
        name === 'widget'
          ? await (async () => {
              await fireEvent.press(
                screen.getByTestId('overview-artifact-daily-report-details'),
              );
              return within(
                await screen.findByTestId('overview-daily-report-detail'),
              );
            })()
          : screen;
      // Every per-section count (e.g. five behind a mixed day's similar point).
      await waitFor(() => {
        for (const n of counts)
          expect(inside('row', `근거 기록 ${n}건`, shownScreen)).toBe(true);
      });
      if (day === 'mixed') expect(counts.length).toBeGreaterThan(1);
      const shown = shownScreen
        .getAllByText(/./)
        .map(node => [node.props.children].flat().join(''));
      const order = texts.map(text => shown.indexOf(text));
      expect(order.every(index => index >= 0)).toBe(true);
      expect([...order].sort((a, b) => a - b)).toEqual(order);
      for (const text of texts)
        expect(inside('column', text, shownScreen)).toBe(true);
      expect(inside('card', texts[0]!, shownScreen)).toBe(true);
      if (claims.some(item => item.sourceReferences.length))
        expect(
          within(
            shownScreen.getAllByTestId('conversation-a2ui-row')[0]!,
          ).getByText(/근거 기록 \d+건/),
        ).toBeVisible();
      for (const claim of claims.filter(item => item.focus === 'gap'))
        expect(inside('list', claim.text, shownScreen)).toBe(true);
      if (day === 'sleepOnly') {
        expect(texts[0]).toContain('기록된 수면 시간은 4시간 12분');
        expect(claims.map(item => item.focus)).toEqual(['takeaway']);
      }
      if (day === 'uncompared:heart_rate') {
        expect(texts).toEqual(['기록된 심박수 측정값은 72 회/분이에요.']);
        expect(claims.map(item => item.focus)).toEqual(['takeaway']);
      }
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
        await expectGuidance(day, saved, connection.database as never);
      }
      if (day === 'comparableWithoutHistory')
        expect(
          (
            (await createDailyReportStorage(
              connection.database,
              native.read,
            ).lookup(completed.context.identity)) as Saved
          ).report.supportedContext.some(
            item =>
              item.focus === 'takeaway' &&
              item.text.includes('체중') &&
              !item.text.includes('기록이 부족'),
          ),
        ).toBe(true);
    } finally {
      connection.close();
    }
  },
);

jest.mock(
  'react-native-safe-area-context',
  () => jest.requireActual('react-native-safe-area-context/jest/mock').default,
);
