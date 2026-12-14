import { formatDateTime } from '../../../i18n';
import { screen, within } from '@testing-library/react-native';

/** A cold launcher must reflect its stored result before the report is opened. */
export async function expectOverviewSavedReportDate(
  kind: 'health-summary' | 'possibilities',
  createdAt?: string,
) {
  expect(createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  const launcher = within(screen.getByTestId(`overview-open-analysis-${kind}`));
  const date = formatDateTime(new Date(createdAt!));
  expect(
    await launcher.findAllByText(`기록 시각: ${date}`, { exact: false }),
  ).toHaveLength(1);
  expect(launcher.queryByText('분석 화면 열기')).toBeNull();
}
