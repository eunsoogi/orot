import { renderHook, waitFor } from '@testing-library/react-native';
import type {
  RecordRepository,
  HealthObservationMonthChartLoader,
} from '@orot/storage';
import { useHealthRecordsMonthRead } from '../useHealthRecordsMonthRead';
import { listLocalHealthObservationPage } from '../healthObservationLibrary';
import type { HealthMonthChartLoader } from '../ownedHealthMonthChart';
import {
  observationCategories,
  useHealthRecordCategoryPages,
} from '../useHealthRecordCategoryPages';

/** Use independent canonical queries as the oracle for both actually mounted readers. */
export async function mountRecordsObservationViews(
  repo: RecordRepository,
  category: Parameters<HealthObservationMonthChartLoader>[0],
) {
  const readChart = repo.listHealthObservationMonthChart.bind(repo);
  const readPage = repo.listHealthObservationPage.bind(repo);
  const chartReads = jest.spyOn(repo, 'listHealthObservationMonthChart');
  const pageReads = jest.spyOn(repo, 'listHealthObservationPage');
  const summary = await renderHook(() =>
    useHealthRecordCategoryPages(listLocalHealthObservationPage),
  );
  await waitFor(() =>
    expect(
      observationCategories.map(
        item => summary.result.current.read(item).loadState,
      ),
    ).toEqual(observationCategories.map(() => 'ready')),
  );
  const window = summary.result.current.monthWindow;
  const view = await renderHook(() =>
    useHealthRecordsMonthRead(
      category,
      listLocalHealthObservationPage.readMonthChart! as HealthMonthChartLoader,
      window,
      0,
    ),
  );
  const chart = () => {
    const value = view.result.current;
    return value?.status === 'ready' ? value.value : undefined;
  };
  const records = () => summary.result.current.read(category).records;
  const count = () =>
    pageReads.mock.calls.filter(call => call[2]?.category === category).length;
  const canonical = async () => ({
    chart: await readChart(category, window),
    records: (await readPage(null, 100, { category, ...window })).records,
  });
  const assertCurrent = async (reads: number, expectedPageReads = reads) => {
    const expected = await canonical();
    await waitFor(() => {
      expect(chart()).toEqual(expected.chart);
      expect(records()).toEqual(expected.records);
    });
    expect(chartReads).toHaveBeenCalledTimes(reads);
    expect(count()).toBe(expectedPageReads);
    expect(summary.result.current.monthWindow).toEqual(window);
  };
  return {
    chartReads,
    pageReads,
    summary,
    window,
    view,
    chart,
    records,
    count,
    canonical,
    assertCurrent,
    readPage,
  };
}
