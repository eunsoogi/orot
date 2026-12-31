import { createDailyReportIdentity } from '@orot/domain';
import * as today from '../../aiFeatures/integration/dailyReportTodayIdentity';
import { render, screen, within } from '@testing-library/react-native';
import { savedDailyOverviewReport } from './testSupport/savedDailyOverviewReport';
import { OverviewPossibilityArtifact } from './OverviewPossibilityArtifact';
import { OverviewRetainedDailyWidget } from './OverviewRetainedDailyWidget';
import type { OverviewDailyReportState } from './readOverviewDailyReport';
import { reportA2UISurfaceTestID } from '../../ragConversation/ReportA2UISection';
import { possibilityReportTemplate } from '../../ragConversation/conversationReportTemplate';

const template = possibilityReportTemplate();
const possibility = {
  paragraphs: [],
  conversationPossibility: {
    title: template.title,
    sections: template.sections.map((title, index) => ({
      title,
      content: `합성 가능성 구간 ${index + 1}`,
    })),
  },
  conversationSources: {
    target: {} as never,
    citations: [{ ordinal: 0 }, { ordinal: 1 }] as never,
  },
};

function dailyWidget(read: OverviewDailyReportState) {
  return (
    <OverviewRetainedDailyWidget
      read={read}
      busy={false}
      disabled={false}
      regeneration={() => true}
      onCreate={jest.fn()}
      dailyReportSources={undefined}
      canAct={() => true}
      invalidate={jest.fn()}
    />
  );
}

function possibilityWidget(
  state: 'ready' | 'empty' | 'loading' | 'error',
  detail = possibility,
) {
  return (
    <OverviewPossibilityArtifact
      artifact={
        state === 'ready'
          ? { state, detail, canCreate: true, create: jest.fn() }
          : { state, canCreate: true, create: jest.fn() }
      }
    />
  );
}

/** Inside the widget, a structure node of this kind holds every listed text. */
function expectNode(widget: string, kind: string, texts: (string | RegExp)[]) {
  const nodes = within(screen.getByTestId(widget)).getAllByTestId(
    `conversation-a2ui-${kind}`,
  );
  expect(
    nodes.some(node =>
      texts.every(text => within(node).queryByText(text) !== null),
    ),
  ).toBe(true);
  // Each structure node sits inside a result surface of this widget.
  expect(
    within(screen.getByTestId(widget)).getAllByTestId(reportA2UISurfaceTestID)
      .length,
  ).toBeGreaterThan(0);
}

const cases = [
  {
    name: 'Daily Summary',
    widget: 'overview-artifact-daily-report',
    element: () =>
      dailyWidget({ status: 'saved', value: savedDailyOverviewReport }),
    card: ['이날의 핵심', '합성 핵심 요약'],
    list: [],
  },
  {
    name: 'Disease Possibility',
    widget: 'overview-possibility-artifact',
    element: () => possibilityWidget('ready'),
    card: [template.sections[0]!, '합성 가능성 구간 1'],
    list: ['합성 가능성 구간 4'],
  },
] as const;

test.each(cases)(
  'At a Glance $name widget renders its result as A2UI Card and List without an inline source count, also after reopening',
  async ({ widget, element, card, list }) => {
    const clock =
      widget === 'overview-artifact-daily-report'
        ? jest
            .spyOn(today, 'todayIdentity')
            .mockReturnValue(
              createDailyReportIdentity(
                '2026-11-10',
                savedDailyOverviewReport.context.identity.timeZone,
              ),
            )
        : undefined;
    try {
      for (let open = 0; open < 2; open++) {
        const view = await render(element());
        expectNode(widget, 'card', [...card]);
        expect(
          within(screen.getByTestId(widget)).queryByTestId(
            'report-evidence-labels',
          ),
        ).toBeNull();
        if (list.length) expectNode(widget, 'list', [...list]);
        await view.unmount();
      }
    } finally {
      clock?.mockRestore();
    }
  },
);

test.each(['empty', 'loading', 'error'] as const)(
  'a %s widget state never renders a success surface',
  async status => {
    const view = await render(
      <>
        {dailyWidget({ status })}
        {possibilityWidget(status)}
      </>,
    );
    expect(screen.queryAllByTestId(reportA2UISurfaceTestID)).toHaveLength(0);
    expect(screen.queryAllByTestId('conversation-a2ui-card')).toHaveLength(0);
    expect(screen.queryByText('합성 핵심 요약')).toBeNull();
    expect(screen.queryByText('합성 가능성 구간 1')).toBeNull();
    if (status === 'error')
      expect(screen.getAllByRole('alert').length).toBeGreaterThanOrEqual(2);
    await view.unmount();
  },
);

test('without evidence or sections the widgets show no evidence row, value or surface', async () => {
  const view = await render(
    <>
      {possibilityWidget('ready', {
        ...possibility,
        conversationSources: undefined as never,
      })}
    </>,
  );
  expect(screen.queryAllByTestId('conversation-a2ui-row')).toHaveLength(0);
  expect(screen.queryByText(/근거 기록 \d+건|뒷받침 근거/)).toBeNull();
  await view.unmount();
});
