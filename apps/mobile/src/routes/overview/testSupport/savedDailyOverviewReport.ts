import { createDailyReportIdentity } from '@orot/domain';
import type { OverviewDailyReportState } from '../readOverviewDailyReport';

const ref = (recordId: string) => ({ source: 'health_observation', recordId });
/** Synthetic saved Daily Summary: key point with two sources, a follow-up and
 * one failed source, which is the report's own gap. */
export const savedDailyOverviewReport = {
  status: 'saved',
  runId: 'synthetic-run',
  revision: 1,
  context: {
    identity: createDailyReportIdentity('2026-11-09', 'Asia/Seoul'),
    generationCutoff: '2026-11-09T03:00:00Z',
  },
  report: {
    generatedAt: '2026-11-09T03:01:00Z',
    focusedPresentation: true,
    observations: [],
    supportedContext: [
      {
        text: '합성 핵심 요약',
        sourceReferences: [ref('a'), ref('b')],
        focus: 'takeaway',
      },
      {
        text: '합성 내일 할 일',
        sourceReferences: [ref('a')],
        focus: 'follow_up',
      },
    ],
    followUpQuestions: [],
    coverage: [
      { source: 'health_observation', status: 'failed', limitationCodes: [] },
    ],
  },
} as unknown as Extract<OverviewDailyReportState, { status: 'saved' }>['value'];
