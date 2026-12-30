import { tickDisclosureItems } from '../../agent/execution/testSupport/consentSheet';
import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/safeArea';
import type { ComponentProps } from 'react';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import { withReopenableDatabase } from '../../../test-support/withMigratedDatabase';
import { setupDailyReportScopeUpgradeFixture } from '../../agent/execution/testSupport/dailyReportScopeUpgradeFixture';
import * as today from '../../aiFeatures/integration/dailyReportTodayIdentity';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { OverviewDailyReportNativeBody } from './OverviewDailyReportNativeBody';
import {
  useOverviewDailyReportArtifact,
  type OverviewDailyReportOwner,
} from './useOverviewDailyReportArtifact';
import {
  dailyArtifactFixture,
  identity,
} from './testSupport/overviewDailyArtifactTestFixture';
import { captureOverviewAppState } from './testSupport/overviewHeartForegroundFixture';

function MountedOverview(props: OverviewDailyReportOwner) {
  return useOverviewDailyReportArtifact(props) ?? null;
}

const mockNativeActive = () => {
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () => 'active',
    protectedDataAvailable: async () => true,
    begin: async () => true,
    isActive: async () => true,
    end: jest.fn(),
    subscribe: () => () => undefined,
  });
};

const nativeReport = (summary: string) => ({
  status: 'saved' as const,
  context: { identity, generationCutoff: '2035-01-01T00:00:00.000Z' },
  report: {
    generatedAt: '2035-01-01T00:00:00.000Z',
    supportedContext: [],
    observations: [
      {
        text: summary,
        sourceReferences: [{ source: 'health_observation', recordId: 'syn' }],
      },
    ],
    followUpQuestions: [],
    coverage: [],
  },
  runId: 'synthetic-run',
  revision: 1,
});

async function expectUpgraded(
  storage: {
    read: (
      slot: 'conversation',
      domain: 'model',
    ) => Promise<{ permissions: readonly unknown[] } | null>;
  },
  initialLen: number,
) {
  expect(
    (await storage.read('conversation', 'model'))?.permissions.length,
  ).toBeGreaterThan(initialLen);
}

test.each(['allow', 'cancel'] as const)(
  'Overview Daily card prompts once before analyze, survives real AppState (%s), and starts report',
  async choice => {
    const fixture = await dailyArtifactFixture();
    const originalPhase = AppState.currentState;
    AppState.currentState = 'active';
    const app = captureOverviewAppState();
    const clock = jest.spyOn(today, 'todayIdentity').mockReturnValue(identity);
    mockNativeActive();
    try {
      await withReopenableDatabase(async ({ database }) => {
        const upgrade = await setupDailyReportScopeUpgradeFixture(false);
        const { storage, services, initial } = await upgrade.build(database);
        const view = await render(
          <MountedOverview
            active
            store={fixture.store}
            services={{
              ...fixture.services,
              dailyReportScopeUpgrade: services,
            }}
          />,
        );
        fireEvent.press(
          await view.findByTestId('overview-artifact-daily-report-create'),
        );
        await waitFor(() =>
          expect(
            view.getByTestId(`inference-disclosure-${choice}`),
          ).toBeTruthy(),
        );
        expect(fixture.services.sendRagMessage).not.toHaveBeenCalled();
        // Real AppState transitions via app.move must keep the sheet open and
        // still allow starting the report upon return.
        for (const phase of ['inactive', 'background', 'active'] as const)
          await act(async () => app.move(phase));
        expect(view.getByTestId(`inference-disclosure-${choice}`)).toBeTruthy();

        if (choice === 'allow') await tickDisclosureItems();
        fireEvent.press(view.getByTestId(`inference-disclosure-${choice}`));
        expect(
          await view.findByTestId('overview-artifact-daily-report-body'),
        ).toBeVisible();
        expect(fixture.services.sendRagMessage).toHaveBeenCalledTimes(1);
        if (choice === 'allow')
          await expectUpgraded(storage, initial.permissions.length);
        else
          expect(await storage.read('conversation', 'model')).toEqual(initial);
        await view.unmount();
      });
    } finally {
      app.restore();
      clock.mockRestore();
      AppState.currentState = originalPhase;
      fixture.close();
    }
  },
);

test.each(['allow', 'cancel'] as const)(
  'OverviewDailyReportNativeBody prompts once before regenerate, survives real AppState (%s), and starts turn',
  async choice => {
    const restorePhase = AppState.currentState;
    AppState.currentState = 'active';
    const app = captureOverviewAppState();
    const clock = jest.spyOn(today, 'todayIdentity').mockReturnValue(identity);
    try {
      await withReopenableDatabase(async ({ database }) => {
        const upgrade = await setupDailyReportScopeUpgradeFixture(false);
        const { storage, services, initial } = await upgrade.build(database);
        const summary = '합성 일일 요약 본문';
        const value = nativeReport(summary);
        type Props = ComponentProps<typeof OverviewDailyReportNativeBody>;
        const noop = () => () => {};
        const beginUpdate = jest.fn(() => ({
          previous: { value },
          current: () => true,
          adopt: jest.fn(),
          finish: jest.fn(),
        }));
        const sendOwnedPrompt = jest.fn(() => Promise.resolve());
        const props: Props = {
          lease: {
            current: () => ({ value }),
            captureActions: () => () => true,
            subscribe: noop,
            retire: jest.fn(),
            openCitation: jest.fn(),
            beginUpdate,
          } as unknown as Props['lease'],
          sharedPublication: {
            subscribeScene: noop,
            subscribe: noop,
            epoch: () => 1,
            readSequence: () => 1,
          } as unknown as Props['sharedPublication'],
          store: {
            getSnapshot: () => ({
              activeId: 1,
              sessions: [{ id: 1, messages: [], sending: false }],
            }),
            sendOwnedPrompt,
          } as unknown as Props['store'],
          sessionId: 1,
          sessionCurrent: () => true,
          isCurrent: () => true,
          confirmProtection: async () => true,
          onOpenSource: jest.fn(() => null),
          services: {
            dailyReportSources: jest.fn(),
            overviewDailyEligibility: jest.fn(async () => 'today' as const),
            sendRagMessage:
              jest.fn() as unknown as Props['services']['sendRagMessage'],
            dailyReportScopeUpgrade: services,
          },
        };

        const view = await render(<OverviewDailyReportNativeBody {...props} />);
        fireEvent.press(await screen.findByText('다시 분석하기'));
        await waitFor(() =>
          expect(
            view.getByTestId(`inference-disclosure-${choice}`),
          ).toBeTruthy(),
        );
        // Dismissing without a choice keeps the body and does not start regeneration.
        fireEvent(
          view.getByTestId('inference-disclosure-modal'),
          'requestClose',
        );
        await waitFor(() =>
          expect(
            view.queryByTestId(`inference-disclosure-${choice}`),
          ).toBeNull(),
        );
        expect(beginUpdate).not.toHaveBeenCalled();
        expect(view.getByText(summary)).toBeTruthy();

        // Re-open, cycle real AppState, then decide: must still start regeneration.
        fireEvent.press(screen.getByText('다시 분석하기'));
        await waitFor(() =>
          expect(
            view.getByTestId(`inference-disclosure-${choice}`),
          ).toBeTruthy(),
        );
        for (const phase of ['inactive', 'background', 'active'] as const)
          await act(async () => app.move(phase));
        expect(view.getByTestId(`inference-disclosure-${choice}`)).toBeTruthy();
        if (choice === 'allow') await tickDisclosureItems();
        fireEvent.press(view.getByTestId(`inference-disclosure-${choice}`));
        await waitFor(() => expect(beginUpdate).toHaveBeenCalledTimes(1));
        await waitFor(() => expect(sendOwnedPrompt).toHaveBeenCalledTimes(1));
        if (choice === 'allow')
          await expectUpgraded(storage, initial.permissions.length);
        else
          expect(await storage.read('conversation', 'model')).toEqual(initial);
      });
    } finally {
      app.restore();
      clock.mockRestore();
      AppState.currentState = restorePhase;
    }
  },
);
