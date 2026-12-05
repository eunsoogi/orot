import { screen, within } from '@testing-library/react-native';
import { createDailyReportIdentity } from '@orot/domain';
import type { createDailyReportFeature } from '../../aiFeatures/integration/dailyReportFeature';

export type Saved = Extract<
  Awaited<ReturnType<ReturnType<typeof createDailyReportFeature>['lookup']>>,
  { status: 'saved' }
>;
export const ref = (recordId: string) => ({
  source: 'health_observation',
  recordId,
});
/** Synthetic saved Daily Summary with #3133 roles and two distinct sources. */
export const daily = {
  status: 'saved',
  runId: 'synthetic-run',
  revision: 1,
  context: {
    identity: createDailyReportIdentity('2035-01-01', 'UTC'),
    generationCutoff: '2035-01-01T12:00:00Z',
  },
  report: {
    generatedAt: '2035-01-01T12:01:00Z',
    focusedPresentation: true,
    observations: [],
    supportedContext: [
      {
        text: '합성 핵심 판단',
        sourceReferences: [ref('a'), ref('b')],
        focus: 'takeaway',
      },
      { text: '합성 평소와 비슷한 점', sourceReferences: [], focus: 'similar' },
      { text: '합성 판단 한계', sourceReferences: [], focus: 'gap' },
      { text: '합성 내일 할 일', sourceReferences: [], focus: 'follow_up' },
    ],
    followUpQuestions: [],
    coverage: [],
  },
} as unknown as Saved;

export const inside = (kind: string, text: string | RegExp) =>
  screen
    .queryAllByTestId(`conversation-a2ui-${kind}`)
    .some(node => within(node).queryByText(text) !== null);

/** Synthetic legacy Daily Summary: no claims, only observations with two sources. */
export const legacyDaily = {
  ...daily,
  report: {
    ...daily.report,
    focusedPresentation: undefined,
    supportedContext: [],
    observations: [
      { text: '합성 관측 기록', sourceReferences: [ref('a'), ref('b')] },
    ],
  },
} as unknown as Saved;

/** The Records UI test finds each body by `generated-report-paragraph-*` on a selectable Text. */
export const expectBodyText = (id: string, text: string) => {
  const body = screen.getByTestId(id);
  expect(body.type).toBe('Text');
  expect(body).toHaveTextContent(text);
  expect(body.props.selectable).toBe(true);
};

/** A saved Health Record Summary status: only this counts as success. */
export const savedHealthSummary = {
  status: 'saved' as const,
  id: 'synthetic-saved',
  createdAt: '2026-10-08T00:00:00Z',
  modelName: 'synthetic',
};
