import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { OverviewReportDetail } from './OverviewReportNavigation';
import { appSpacing } from '../../layout/appSpacing';
import { appRadii } from '../../layout/appRadii';
import { Dimensions } from 'react-native';
import { NavigationOcclusionContext } from '../../navigation/useNavigationContentInset';
import { ConversationComposer } from '../../ragConversation/ConversationComposer';
import type { ConversationSession } from '../../ragConversation/conversationSessionTypes';
import type { HealthSummaryResult } from '../../ragConversation/healthSummary';
import { reference } from '../../diseaseHypotheses/testSupport/taskTestSupport';
import { savedHealthSummary } from '../../ragConversation/testSupport/reportA2UIFixtures';
import { OverviewArtifactWidget } from './OverviewArtifactWidget';
import { OverviewConversationSurface } from './OverviewConversationSurface';

/** A rendered host element, as returned by the screen queries. */
type ReactTestInstance = ReturnType<typeof screen.getByTestId>;

/** Synthetic records only. */
const session: ConversationSession = {
  id: 1,
  title: 'Overview',
  createdAt: '2026-01-01T00:00:00Z',
  draft: '',
  pendingMessage: null,
  busy: false,
  error: '',
  messages: [],
};
const summary: HealthSummaryResult = {
  reference: {
    summaryId: 'synthetic',
    window: {
      fromInclusive: '2026-10-01',
      toExclusive: '2026-10-08',
      timeZone: 'UTC',
    },
  },
  analysis: {
    hypotheses: [
      {
        title: '합성 수면',
        summary: '합성 수면 요약',
        uncertainty: '',
        missingData: [],
        supportingEvidence: [reference],
        contraryEvidence: [],
      },
    ],
    savedSummary: savedHealthSummary,
  },
};

/** Host elements in render order, so "before" means "scrolls above". */
function order(root: ReactTestInstance): ReactTestInstance[] {
  const found: ReactTestInstance[] = [];
  const walk = (node: ReactTestInstance) => {
    for (const child of node.children)
      if (typeof child !== 'string') {
        found.push(child);
        walk(child);
      }
  };
  walk(root);
  return found;
}

function overview(widget: React.ReactNode, rail = 0) {
  return (
    <NavigationOcclusionContext.Provider
      value={{
        placement: rail ? 'right' : 'bottom',
        systemInsets: { top: 0, right: 0, bottom: 34, left: 0 },
        viewportInsets: { top: 0, right: rail, bottom: 0, left: 0 },
        scrollContentInsets: {
          top: 0,
          right: 0,
          bottom: rail ? 0 : 52,
          left: 0,
        },
      }}
    >
      <OverviewConversationSurface
        session={session}
        composer={
          <ConversationComposer
            value=""
            busy={false}
            onChangeText={jest.fn()}
            onSend={jest.fn()}
            onCancel={jest.fn()}
          />
        }
      >
        {widget}
      </OverviewConversationSurface>
    </NavigationOcclusionContext.Provider>
  );
}

const original = Dimensions.get('window');
afterEach(() => Dimensions.set({ window: original }));

test('the last summary source scrolls clear of the measured input bar, reserved once', async () => {
  Dimensions.set({ window: { ...original, fontScale: 1 } });
  const onOpenSource = jest.fn();
  const app = await render(
    overview(
      <OverviewArtifactWidget
        intent="health-summary"
        onCreate={jest.fn()}
        state={{
          status: 'settled',
          artifact: {
            summary: {
              result: summary,
              onOpenSource,
              onLinkError: jest.fn(),
            },
          },
        }}
      />,
    ),
  );
  const scroll = screen.getByTestId('navigation-route-scroll');
  const dock = screen.getByTestId('conversation-floating-composer-overlay');
  await fireEvent(dock, 'layout', { nativeEvent: { layout: { height: 88 } } });
  const source = within(scroll).getByTestId(
    'overview-artifact-health-summary-section-0-citation-0',
  );
  const clearance = within(scroll).getByTestId(
    'overview-composer-end-clearance',
  );
  // The scroll owner adds the overlay's measured height once, after the
  // report, so the last source can scroll above the input bar.
  expect(clearance).toHaveStyle({ height: 88 });
  const hosts = order(scroll);
  expect(hosts.indexOf(source)).toBeGreaterThan(-1);
  expect(hosts.indexOf(source)).toBeLessThan(hosts.indexOf(clearance));
  expect(
    within(scroll).getAllByTestId('overview-composer-end-clearance'),
  ).toHaveLength(1);
  // The input bar is not part of the scroll content.
  expect(within(scroll).queryByTestId('rag-conversation-input')).toBeNull();
  await fireEvent.press(source);
  expect(onOpenSource).toHaveBeenCalledWith(reference);

  // Large text docks the input bar as a real sibling; the scroll owner then
  // reserves no second clearance for it.
  await act(async () =>
    Dimensions.set({ window: { ...original, fontScale: 3.12 } }),
  );
  expect(dock).not.toHaveStyle({ position: 'absolute' });
  expect(
    within(screen.getByTestId('navigation-route-scroll')).getByTestId(
      'overview-composer-end-clearance',
    ),
  ).toHaveStyle({ height: 0 });
  expect(
    within(screen.getByTestId('navigation-route-scroll')).getByTestId(
      'overview-artifact-health-summary-section-0-citation-0',
    ),
  ).toBeVisible();
  await app.unmount();
});

test.each([
  [320, 1, 0],
  [1024, 1, 88],
  [507, 3.12, 64],
])(
  'error actions clear the composer at width %i scale %f rail %i',
  async (width, fontScale, rail) => {
    Dimensions.set({ window: { ...original, width, fontScale } });
    const onRetry = jest.fn();
    const onCreate = jest.fn();
    await render(
      overview(
        <OverviewReportDetail kind="health-summary" onBack={jest.fn()}>
          <OverviewArtifactWidget
            intent="health-summary"
            onCreate={onCreate}
            onRetry={onRetry}
            state={{ status: 'error' }}
          />
        </OverviewReportDetail>,
        rail,
      ),
    );
    const scroll = screen.getByTestId('navigation-route-scroll');
    await fireEvent(
      screen.getByTestId('conversation-floating-composer-overlay'),
      'layout',
      { nativeEvent: { layout: { height: 88 } } },
    );
    const retry = within(scroll).getByRole('button', { name: '다시 불러오기' });
    const create = within(scroll).getByTestId(
      'overview-artifact-health-summary-create',
    );
    const clearance = within(scroll).getByTestId(
      'overview-composer-end-clearance',
    );
    expect(clearance).toHaveStyle({ height: fontScale > 1 ? 0 : 88 });
    expect(
      within(scroll).getByTestId('overview-artifact-health-summary'),
    ).toHaveStyle({ minWidth: 0, gap: appSpacing.md });
    expect(within(scroll).getByRole('alert')).toBeVisible();
    expect(within(scroll).getByRole('button', { name: '분석하기' })).toBe(
      create,
    );
    for (const button of [retry, create]) {
      expect(button).toHaveStyle({
        alignSelf: 'flex-start',
        minHeight: 44,
        maxWidth: '100%',
      });
      const label = button === retry ? '다시 불러오기' : '분석하기';
      const capsule = within(button).getByText(label).parent;
      expect(capsule).toHaveStyle({
        minWidth: 132,
        borderRadius: appRadii.full,
      });
      expect(capsule).not.toHaveStyle({ borderWidth: 1 });
    }
    const hosts = order(scroll);
    expect(hosts.indexOf(retry)).toBeLessThan(hosts.indexOf(clearance));
    expect(hosts.indexOf(create)).toBeLessThan(hosts.indexOf(clearance));
    expect(within(scroll).queryAllByTestId('report-a2ui-surface')).toHaveLength(
      0,
    );
    await fireEvent.press(retry);
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(onCreate).not.toHaveBeenCalled();
  },
);
