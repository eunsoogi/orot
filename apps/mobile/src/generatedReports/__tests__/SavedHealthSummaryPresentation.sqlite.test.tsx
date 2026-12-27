import '../testSupport/mockReportReader';
import { act, render, screen, within } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { GeneratedReportDetailDestination } from '../GeneratedReportDetailDestination';
import {
  createGeneratedReportReader,
  openGeneratedReportReader,
} from '../readers';
import { quarantinedHistoryFixture } from '../../aiFeatures/integration/testSupport/quarantinedHistoryFixture';
import { notifyLocalSourceDeleted } from '../../storage/localDataClearEvents';

test('a validated saved Health Summary opens through Records with shared section headings, without live source actions', async () => {
  const f = await quarantinedHistoryFixture();
  const phase = AppState.currentState;
  AppState.currentState = 'active';
  try {
    const reader = createGeneratedReportReader(f.database, {
      data: f.input.loadLocalData,
      records: async () => f.repository,
    });
    jest.mocked(openGeneratedReportReader).mockResolvedValue(reader);
    const row = (await reader.list()).find(item => item.id === f.saved.id)!;
    expect(row.kind).toBe('health_summary');
    const openCitation = jest.fn();
    const view = await render(
      <GeneratedReportDetailDestination
        active
        row={row}
        openReportSource={openCitation}
      />,
    );
    try {
      const detail = within(
        await screen.findByTestId('generated-material-detail'),
      );
      expect(
        detail.getByRole('header', { name: '건강 기록 요약' }),
      ).toBeVisible();
      // Same contract as GeneratedRecordsRoutesUITestConditions.assertHealthSummaryText:
      // the title belongs to the material detail, the section heading and body to the report
      // content, and the body keeps its section text without paragraph identifiers.
      const content = within(
        await detail.findByTestId('generated-report-detail'),
      );
      expect(
        content.queryByRole('header', { name: '건강 기록 요약' }),
      ).toBeNull();
      expect(content.getByRole('header', { name: '심박 기록' })).toBeVisible();
      expect(
        content.getByText('심박수 128 count/min 기록이 있어요.', {
          exact: true,
        }),
      ).toBeVisible();
      expect(content.queryByTestId(/^generated-report-paragraph-/)).toBeNull();
      expect(screen.queryByRole('link')).toBeNull();
      expect(screen.queryByTestId('health-summary-period')).toBeNull();
      expect(openCitation).not.toHaveBeenCalled();
      // Summary creation was retired: a saved summary offers no regenerate
      // control, and opening it leaves the stored row unchanged.
      expect(screen.queryByTestId('regenerate-summary')).toBeNull();
      expect(
        (await reader.list()).find(item => item.id === f.saved.id),
      ).toEqual(row);
      await act(async () => {
        await f.quarantine();
        notifyLocalSourceDeleted();
      });
      // An unverified period stops new use and leaves the saved text open.
      expect(await screen.findByText('심박 기록')).toBeVisible();
      expect(screen.queryByText('현재 열 수 없는 자료예요.')).toBeNull();
      expect(openCitation).not.toHaveBeenCalled();
    } finally {
      await view.unmount();
    }
  } finally {
    AppState.currentState = phase;
    f.close();
  }
});
