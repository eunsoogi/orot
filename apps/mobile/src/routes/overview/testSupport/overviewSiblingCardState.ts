import { screen, within } from '@testing-library/react-native';
import type { SqlDatabase } from '@orot/storage';
import { answer } from '../../../ragConversation/testSupport/structuredPossibilityReportFixture';

const summaryError = '저장한 건강 기록 요약을 불러오지 못했어요.';
const possibilityError = '저장한 질병 가능성 보고서를 불러오지 못했어요.';
export const possibilityAnswering =
  '대화에서 답변을 준비하고 있어요. 끝나면 만들 수 있어요.';
// The saved Summary and Possibility readers, told apart from other reads
// (such as a request's own) by their call stack.
const savedReportReader =
  /readOverviewPossibilitySelection|readLatestOwnedPossibility|readOverviewEarlierSessionPossibility|overviewHealthSummaryRead|overviewNewestSavedSummary|readSavedOverviewSummary/;

/** The Summary and Possibility cards' visible states, each scoped to its own
 * container: saved content, a read error, or anything else (loading, empty). */
export function siblingCards() {
  const summary = within(
    screen.getByTestId('overview-artifact-health-summary'),
  );
  const possibility = within(
    screen.getByTestId('overview-possibility-artifact'),
  );
  return {
    summary: summary.queryByTestId('health-summary-card')
      ? 'ready'
      : summary.queryByText(summaryError)
        ? 'error'
        : 'other',
    summaryReload: Boolean(
      summary.queryByTestId('overview-artifact-health-summary-retry'),
    ),
    possibility: possibility.queryByText(answer.observations)
      ? 'ready'
      : possibility.queryByText(possibilityError)
        ? 'error'
        : 'other',
    possibilityReload: Boolean(
      possibility.queryByTestId('overview-possibility-reload'),
    ),
  };
}

export const steadySiblingCards = {
  summary: 'ready',
  summaryReload: false,
  possibility: 'ready',
  possibilityReload: false,
};

/** Record the saved-report SELECTs on the raw synthetic database and, while
 * `busy`, fail them with SQLITE_BUSY as a shared connection can under
 * concurrent writes. Other reads and all writes are left alone. */
export function failSavedReportReads(raw: SqlDatabase, busy: boolean) {
  const control = { busy, reads: [] as string[] };
  const fail = (query: string) => {
    if (!/^\s*SELECT/i.test(query)) return false;
    if (!savedReportReader.test(new Error().stack ?? '')) return false;
    control.reads.push(query.trim().replace(/\s+/g, ' ').slice(0, 80));
    return control.busy;
  };
  const locked = () => Promise.reject(new Error('database is locked'));
  const execute = raw.execute;
  raw.execute = (query, args) =>
    fail(query) ? locked() : execute(query, args);
  const transaction = raw.transaction;
  raw.transaction = work =>
    transaction(tx =>
      work({
        ...tx,
        execute: (query, args) =>
          fail(query) ? locked() : tx.execute(query, args),
      }),
    );
  return control;
}
