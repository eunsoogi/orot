import { screen, within } from '@testing-library/react-native';

/** A cold launcher must reflect its stored result before the report is opened. */
export async function expectOverviewSavedReportDate(
  kind: 'health-summary' | 'possibilities',
  createdAt?: string,
) {
  expect(createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  const [, month, day] = createdAt!.slice(0, 10).split('-');
  const launcher = within(screen.getByTestId(`overview-open-analysis-${kind}`));
  const date = `${Number(month)}/${Number(day)}`;
  expect(await launcher.findByText(`${date}에 저장한 보고서`)).toBeVisible();
  expect(launcher.queryByText('분석 화면 열기')).toBeNull();
}
