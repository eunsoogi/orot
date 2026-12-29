import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { createDailyReportIdentity } from '@orot/domain';
import { withReopenableDatabase } from '../../../../test-support/withMigratedDatabase';
import { setupDailyReportScopeUpgradeFixture } from '../../../agent/execution/testSupport/dailyReportScopeUpgradeFixture';
import * as reminderContext from '../../../appointmentReminders/AppointmentReminderContext';
import { t } from '../../../i18n';
import { ConversationReportTask } from '../ConversationReportTask';
import { DailyReportFlowScreen } from '../DailyReportFlowScreen';
import type { AiFeatureServices } from '../featureServices';
import * as today from '../dailyReportTodayIdentity';

const identity = createDailyReportIdentity('2035-01-01', 'UTC');

function makeFeature(saved: boolean) {
  const start = jest.fn(() => ({
    status: 'started' as const,
    result: new Promise<never>(() => {}),
    cancel: jest.fn(),
  }));
  const feature = {
    active: jest.fn(() => null),
    lookup: jest.fn(async () =>
      saved
        ? {
            status: 'saved' as const,
            runId: 'run-1',
            revision: 1,
            context: {
              identity,
              generationCutoff: '2035-01-01T00:00:00.000Z',
            },
            report: {
              generatedAt: '2035-01-01T09:00:00.000Z',
              supportedContext: [],
              observations: [],
              followUpQuestions: [],
              coverage: [],
            },
          }
        : { status: 'empty' as const },
    ),
    preview: jest.fn(async () => ({ status: 'empty' as const })),
    retain: jest.fn(() => () => {}),
    start,
    pendingRecovery: jest.fn(async () => []),
    resumeRecovery: jest.fn(),
    retainResult: jest.fn(),
  } as unknown as NonNullable<AiFeatureServices['dailyReport']>;
  return { feature, start };
}

test('ConversationReportTask reminder card does not open the one-time upgrade sheet on regenerate', async () => {
  const clock = jest.spyOn(today, 'todayIdentity').mockReturnValue(identity);
  try {
    await withReopenableDatabase(async ({ database }) => {
      const upgrade = await setupDailyReportScopeUpgradeFixture(false);
      const { services: upgradeServices } = await upgrade.build(database);
      const { feature, start } = makeFeature(true);
      const view = await render(
        <ConversationReportTask
          card={{
            id: 'daily-reminder:2035-01-01',
            createdAt: '2035-01-01T09:00:00.000Z',
            revision: 1,
            task: {
              kind: 'daily_report',
              identity,
              reminder: true,
              report: { identity, runId: 'run-1', revision: 1 },
            },
          }}
          services={
            {
              dailyReport: feature,
              dailyReportScopeUpgrade: upgradeServices,
            } as unknown as AiFeatureServices
          }
          onBack={jest.fn()}
          onChat={jest.fn()}
          onOpenSource={jest.fn()}
        />,
      );
      fireEvent.press(await view.findByText(t('dailyReport.regenerate')));
      await waitFor(() => expect(start).toHaveBeenCalledTimes(1));
      expect(view.queryByTestId('inference-disclosure-allow')).toBeNull();
    });
  } finally {
    clock.mockRestore();
  }
});

test('DailyReportFlowScreen skips the upgrade sheet for dailyConversationTargets but prompts for non-conversation daily-report', async () => {
  const clock = jest.spyOn(today, 'todayIdentity').mockReturnValue(identity);
  try {
    await withReopenableDatabase(async ({ database }) => {
      const upgrade = await setupDailyReportScopeUpgradeFixture(false);
      const { services: upgradeServices } = await upgrade.build(database);
      const conv = makeFeature(false);
      const runtime = {
        dailyReportTargets: new Map(),
        dailyConversationTargets: new Map([
          [
            'conv-route',
            {
              intent: {
                entryKey: 'conv-entry',
                request: { localDate: '2035-01-01', timeZone: 'UTC' },
              },
            },
          ],
        ]),
        dailyReportSelection: {},
      } as unknown as ReturnType<
        typeof reminderContext.useAppointmentReminderRuntime
      >;
      const runtimeSpy = jest
        .spyOn(reminderContext, 'useAppointmentReminderRuntime')
        .mockReturnValue(runtime);
      try {
        const convView = await render(
          <DailyReportFlowScreen
            services={
              {
                dailyReport: conv.feature,
                dailyReportScopeUpgrade: upgradeServices,
              } as unknown as AiFeatureServices
            }
            routeKey="conv-route"
            providerSelection={null}
            onBack={jest.fn()}
            onChat={jest.fn()}
            onOpenSource={jest.fn()}
            fallback={null}
            inline
          />,
        );
        fireEvent.press(await convView.findByText(t('dailyReport.generate')));
        await waitFor(() => expect(conv.start).toHaveBeenCalledTimes(1));
        expect(convView.queryByTestId('inference-disclosure-allow')).toBeNull();
        await convView.unmount();

        const direct = makeFeature(false);
        const directView = await render(
          <DailyReportFlowScreen
            services={
              {
                dailyReport: direct.feature,
                dailyReportScopeUpgrade: upgradeServices,
              } as unknown as AiFeatureServices
            }
            routeKey="direct-route"
            providerSelection={null}
            onBack={jest.fn()}
            onChat={jest.fn()}
            onOpenSource={jest.fn()}
            fallback={null}
            inline
          />,
        );
        fireEvent.press(await directView.findByText(t('dailyReport.generate')));
        await waitFor(() =>
          expect(
            directView.getByTestId('inference-disclosure-allow'),
          ).toBeTruthy(),
        );
        expect(direct.start).not.toHaveBeenCalled();
      } finally {
        runtimeSpy.mockRestore();
      }
    });
  } finally {
    clock.mockRestore();
  }
});
