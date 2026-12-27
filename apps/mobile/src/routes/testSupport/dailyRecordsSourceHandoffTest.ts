import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import type { SqlDatabase } from '@orot/storage';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import {
  createGeneratedReportReader,
  openGeneratedReportReader,
} from '../../generatedReports/readers';
import type { installReportAppState } from './generatedReportPublicSourceFixture';
import type { renderRecordsRouteTest } from './renderRecordsRouteTest';

/** Exercise the same mounted detail through real committed publication and exact native source handoff. */
export async function verifyDailyRecordsSourceHandoff({
  database,
  reader,
  ownerCurrent,
  sourceReadCount,
  move,
  nav,
  rotateProtection,
}: {
  database: SqlDatabase;
  reader: ReturnType<typeof createGeneratedReportReader>;
  ownerCurrent: () => boolean;
  sourceReadCount: () => number;
  move: ReturnType<typeof installReportAppState>;
  nav: Awaited<ReturnType<typeof renderRecordsRouteTest>>;
  rotateProtection: () => void;
}) {
  // A real unrelated conversation deletion commits and publishes the existing
  // material event. Keep the already rendered body while its read is held.
  const archive = createConversationArtifactStorage(
    database,
    candidate => ownerCurrent() && candidate === database,
  );
  await archive.createSession(
    'synthetic-unrelated',
    await archive.currentGeneration(),
  );
  const originalRead = reader.read.bind(reader);
  let started = 0;
  let completed = 0;
  let resume!: () => void;
  const readHold = new Promise<void>(resolve => {
    resume = resolve;
  });
  const readSpy = jest
    .spyOn(reader, 'read')
    .mockImplementation(async (...args) => {
      started++;
      await readHold;
      try {
        return await originalRead(...args);
      } finally {
        completed++;
      }
    });
  await act(async () => {
    await archive.deleteSession('synthetic-unrelated');
  });
  await waitFor(() => expect(started).toBeGreaterThan(0));
  await move('background');
  await move('active');
  expect(
    await within(
      await screen.findByTestId('generated-report-detail'),
    ).findByText('기록된 심박수 측정값은 72 회/분이에요.'),
  ).toBeVisible();
  expect(completed).toBe(0);
  const beforeReread = sourceReadCount();
  await fireEvent.press(
    screen.getByTestId('generated-report-source-individual-member-0'),
  );
  expect(sourceReadCount()).toBe(beforeReread);
  expect(nav.getSnapshot().currentRoute.name).toBe('generated-report-detail');
  resume();
  await waitFor(() => expect(completed).toBe(started));
  readSpy.mockRestore();

  // Hold the already accepted parent handoff before the actual native child reader.
  // A lock/unlock must not lend a fresh protection generation to this old gesture.
  let entered = false;
  let release!: () => void;
  const hold = new Promise<void>(resolve => {
    release = resolve;
  });
  jest.mocked(openGeneratedReportReader).mockImplementationOnce(async () => {
    entered = true;
    await hold;
    return reader;
  });
  await fireEvent.press(
    screen.getByTestId('generated-report-source-individual-member-0'),
  );
  await waitFor(() => expect(entered).toBe(true));
  expect(nav.getSnapshot().currentRoute.name).toBe('generated-report-source');
  const beforeChild = sourceReadCount();
  rotateProtection();
  release();
  await screen.findByTestId('generated-report-source-unavailable');
  expect(sourceReadCount()).toBe(beforeChild);
  await fireEvent.press(screen.getByTestId('navigation-back'));
  expect(nav.getSnapshot().currentRoute.name).toBe('generated-report-detail');
}
