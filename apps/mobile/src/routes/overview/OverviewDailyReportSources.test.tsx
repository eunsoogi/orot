import type { DailyReportSourceRecord } from '@orot/domain';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { formatDate } from '../../i18n';
import { SavedDailyReportSources } from '../../generatedReports/SavedDailyReportSources';

const timeZone = 'Asia/Seoul';
const options = { timeZone, day: 'numeric', month: 'numeric' } as const;
const date = (value: string) => formatDate(new Date(value), options);
const record = (
  source: string,
  startInclusive: string,
  endExclusive?: string,
): DailyReportSourceRecord => ({
  source,
  recordId: startInclusive,
  revision: 'synthetic-revision',
  ingestedAt: startInclusive,
  occurrence: { startInclusive, endExclusive },
});

test('shows true saved source dates per category, in the stored timezone', async () => {
  const first = '2026-11-05T15:00:00Z'; // November 6 in Seoul
  const end = '2026-11-10T15:00:00Z'; // November 11 midnight, excluded
  const symptom = '2026-11-08T16:00:00Z';
  await render(
    <SavedDailyReportSources
      timeZone={timeZone}
      records={[
        record('health_observation', '2026-11-10T10:00:00Z', end),
        record('health_observation', first),
        record('symptom_entry', symptom),
      ]}
    />,
  );
  expect(screen.getByText('건강 측정')).toBeTruthy();
  const lastIncluded = new Date(Date.parse(end) - 1).toISOString();
  expect(
    screen.getByText(`${date(first)} – ${date(lastIncluded)}`),
  ).toBeTruthy();
  expect(screen.queryByText(`${date(first)} – ${date(end)}`)).toBeNull();
  expect(screen.getByText(date(symptom))).toBeTruthy();
});

test('no saved records or timezone does not invent a source period', async () => {
  const when = '2026-11-08T16:00:00Z';
  const view = await render(<SavedDailyReportSources timeZone={timeZone} />);
  expect(screen.queryByText('기록 출처')).toBeNull();
  await view.rerender(
    <SavedDailyReportSources records={[record('health_observation', when)]} />,
  );
  expect(screen.getByText('건강 측정')).toBeTruthy();
  expect(screen.queryByText(date(when))).toBeNull();
});

test('legacy malformed intervals keep category labels without fabricating dates', async () => {
  await render(
    <SavedDailyReportSources
      timeZone={timeZone}
      records={[
        { source: 'health_observation' },
        { source: 'symptom_entry', occurrence: null },
        { source: 'dose_event', occurrence: { startInclusive: '12/1/2044' } },
        {
          source: 'calendar',
          occurrence: {
            startInclusive: '2044-12-01T08:00:00Z',
            endExclusive: '2044-12-01T07:00:00Z',
          },
        },
        record('medical_document', '2044-12-02T10:00:00Z'),
      ]}
    />,
  );
  expect(screen.getByText('건강 측정')).toBeVisible();
  expect(screen.queryByText(date('2044-12-02T10:00:00Z'))).toBeNull();
  await fireEvent.press(
    screen.getByRole('button', { name: '근거 3개 더 보기' }),
  );
  expect(screen.getByText(date('2044-12-02T10:00:00Z'))).toBeVisible();
  expect(screen.queryAllByRole('button')).toHaveLength(0);
  expect(screen.queryByText(date('2044-12-01T08:00:00Z'))).toBeNull();
});
