// A failed or stale imported-document source is named as an imported document
// in the saved conversation answer, not as other material. Synthetic data only.
import type { DailyReportSourceCoverage } from '@orot/domain';
import { dailyReportVisibleSourceErrors } from '../conversationDailyReportText';

type Saved = Parameters<typeof dailyReportVisibleSourceErrors>[0];

function saved(coverage: DailyReportSourceCoverage[]) {
  return {
    status: 'saved',
    context: {},
    report: { focusedPresentation: true, coverage },
  } as unknown as Saved;
}

test.each([
  ['failed', 'source_query_failed'],
  ['stale', 'source_data_stale'],
] as const)(
  'a %s document source is named as an imported document',
  (status, code) => {
    const [line] = dailyReportVisibleSourceErrors(
      saved([
        {
          source: 'medical_document',
          status,
          syncStatus: 'complete',
          limitationCodes: [code],
        },
      ]),
    );
    expect(line).toMatch(/^가져온 문서: /);
    expect(line).not.toContain('기타 자료');
  },
);
