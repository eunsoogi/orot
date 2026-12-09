// Saved Daily Summary source links show a cited document's name, exam date
// and page; other links keep their numbered copy. Synthetic data only.
import { createDailyReportIdentity } from '@orot/domain';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { reference } from '../../../diseaseHypotheses/taskTestSupport';
import { DailyReportSourceLinks } from '../DailyReportSourceLinks';

test('document links carry the document label and open the same source', async () => {
  const sources = Array.from({ length: 3 }, (_, index) => ({
    ...reference,
    evidenceId: `synthetic-${index}`,
  }));
  const onOpen = jest.fn();
  const resolve = jest
    .fn()
    .mockResolvedValueOnce({
      status: 'current',
      sources,
      presentation: {
        statistics: [],
        directSources: [0, 1, 2],
        otherSources: [],
        documentLabels: [
          'synthetic-daily-checkup.pdf · 검사일 미확인',
          'synthetic-daily-checkup.pdf · 검사일 미확인 · 1쪽',
          undefined,
        ],
      },
    })
    .mockResolvedValueOnce({ status: 'current', sources });
  await render(
    <DailyReportSourceLinks
      identity={createDailyReportIdentity('2035-01-01', 'UTC')}
      revision={1}
      runId="synthetic-report"
      resolve={resolve}
      onOpen={onOpen}
      onStale={jest.fn()}
      testIDPrefix="report"
    />,
  );
  await fireEvent.press(screen.getByTestId('report-sources'));
  expect(
    screen.getByRole('button', {
      name: 'synthetic-daily-checkup.pdf · 검사일 미확인',
    }),
  ).toBeTruthy();
  expect(
    screen.getByRole('button', {
      name: 'synthetic-daily-checkup.pdf · 검사일 미확인 · 1쪽',
    }),
  ).toBeTruthy();
  expect(screen.getByRole('button', { name: '기록 출처 3 열기' })).toBeTruthy();
  await fireEvent.press(screen.getByTestId('report-individual-member-1'));
  expect(onOpen).toHaveBeenCalledWith(sources[1]);
});
