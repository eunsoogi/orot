import { render, screen } from '@testing-library/react-native';
import {
  type Appointment,
  type DoseEvent,
  type HealthObservation,
  DailyReportOutputSchema,
} from '@orot/domain';
import { createRecordRepository, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createDailyReportStorage } from '../../../storage/dailyReportStorage';
import { DailyReportSavedSection } from '../DailyReportSavedSection';
import { conversationDailyReportText } from '../conversationDailyReportText';
import { dailyReportMainClaims } from '../dailyReportFocus';
import {
  calendarFixture,
  calendarReportService,
  calendarTestRequest,
} from './dailyReportCalendarTestFixture';

type Record = Appointment | DoseEvent | HealthObservation;

/** Generate a Daily Summary from synthetic records with the fake provider,
 * save and reopen it, and check that the generated and reopened primary
 * claims match and render in the same order in the transcript and the saved
 * card. Returns the primary claims for case-specific assertions. */
export async function reopenedDailySummary(records: readonly Record[]) {
  const connection = openSqliteTestDatabase(':memory:');
  const native = calendarFixture();
  native.revoke();
  try {
    await runMigrations(connection.database);
    const repository = createRecordRepository(connection.database);
    for (const record of records)
      if ('eventKind' in record) await repository.put('dose_event', record);
      else if ('concept' in record)
        await repository.put('health_observation', record);
      else await repository.put('appointment', record);
    const { run } = calendarReportService(connection.database, native);
    const completed = await run(calendarTestRequest());
    if (completed.status !== 'completed')
      throw new Error(JSON.stringify(completed));
    const reopened = await createDailyReportStorage(
      connection.database,
      native.read,
    ).lookup(completed.context.identity);
    if (reopened.status !== 'saved') throw new Error(reopened.status);
    const generated = dailyReportMainClaims(
      DailyReportOutputSchema.parse(completed.report).supportedContext,
      true,
    );
    expect(
      dailyReportMainClaims(reopened.report.supportedContext, true),
    ).toEqual(generated);
    const texts = generated.map(item => item.text);
    const transcript = conversationDailyReportText(reopened);
    const positions = texts.map(text => transcript.indexOf(text));
    expect(positions.every(position => position >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    const view = await render(
      <DailyReportSavedSection
        saved={reopened}
        feature={{ lookup: jest.fn() } as never}
        onChat={jest.fn()}
        onStale={jest.fn()}
      />,
    );
    try {
      const shown = screen
        .getAllByText(/./)
        .map(node => [node.props.children].flat().join(''));
      const order = texts.map(text => shown.indexOf(text));
      expect(order.every(index => index >= 0)).toBe(true);
      expect([...order].sort((a, b) => a - b)).toEqual(order);
    } finally {
      await view.unmount();
    }
    return generated;
  } finally {
    connection.close();
  }
}
