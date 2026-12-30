import { installConversationExecution } from '../../../../test-support/installConversationExecution';
import '../../../../test-support/mocks/conversationExecution';
import '../../../../test-support/mocks/ownedMemoryDatabase';
import '../../../../test-support/mocks/safeArea';
import {
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { createRecordRepository } from '@orot/storage';
import { useOverviewOwnedTemplates } from '../../../routes/overview/OverviewOwnedArtifacts';
import { registerOverviewNativeSceneFixture } from '../../../routes/overview/testSupport/overviewNativeSceneFixture';
import { runRagConversationTurn } from '../../../ragConversation/service';
import { answer } from '../../../ragConversation/testSupport/structuredPossibilityReportFixture';
import { reportObservation } from '../testSupport/dailyReportFailureStageFixtures';
import { mountPossibilityReportFeature } from '../testSupport/possibilityFollowUpRoutingFixture';
import { syntheticPossibilityReportWorkflow } from '../testSupport/possibilityReportWorkflow';
import { outsideDiseaseScope } from '../testSupport/possibilityScopedMutation';
import { recordWritesDuringRun } from '../testSupport/recordWritesDuringRun';
import { stockConversationTemplateTransport } from '../testSupport/stockConversationTemplateTransport';

jest.setTimeout(60_000);
registerOverviewNativeSceneFixture();
function GlanceTemplates() {
  return <>{useOverviewOwnedTemplates().possibility}</>;
}
const open = () =>
  fireEvent.press(screen.getByTestId('overview-open-analysis-possibilities'));
const shownReport = async () =>
  within(screen.getByTestId('overview-possibility-artifact')).findByText(
    answer.observations,
    {},
    { timeout: 20_000 },
  );

test.each(
  (['apple', 'pcc'] as const).flatMap(adapter =>
    [150, 300, 600].map(every => [adapter, every] as const),
  ),
)(
  'a Disease Possibility report is shown and saved while records are written: %s, every %s statements',
  async (adapter, every) => {
    jest.clearAllMocks();
    const restoreNative = installConversationExecution();
    const model = syntheticPossibilityReportWorkflow();
    stockConversationTemplateTransport(
      adapter,
      () => 'possibilities',
      model.workflow,
    );
    let result: string | undefined;
    const runner: typeof runRagConversationTurn = async (...args) => {
      const outcome = await runRagConversationTurn(...args);
      result =
        outcome.status === 'failure'
          ? `failure:${outcome.kind}`
          : outcome.status;
      return outcome;
    };
    const feature = await mountPossibilityReportFeature(runner, {
      protectedMemoryOwner: true,
      mount: { home: () => <GlanceTemplates />, dedicatedReportAnalysis: true },
    });
    try {
      await feature.mount();
      const database = feature.database();
      const records = createRecordRepository(database);
      const cited = (await records.get(
        'health_observation',
        reportObservation.id,
      ))!;
      await open();
      await waitFor(() =>
        expect(screen.getByTestId('overview-create-possibility')).toBeEnabled(),
      );
      const writes = recordWritesDuringRun(database, every, count =>
        records.put('health_observation', {
          // The record that the report cites, then one outside its period.
          ...(count % 2 ? outsideDiseaseScope : cited),
          value: {
            kind: 'quantity',
            amount: 61 + (count % 30),
            unit: 'count/min',
          },
        }),
      );
      await fireEvent.press(screen.getByTestId('overview-create-possibility'));
      await waitFor(() => expect(result).toBeDefined(), { timeout: 20_000 });
      expect(await writes.stop()).toBeGreaterThan(0);
      expect(result).toBe('answer');
      expect(await shownReport()).toBeVisible();
      await waitFor(async () =>
        expect(await feature.storage().listCompletionIdentities()).toHaveLength(
          1,
        ),
      );
      await feature.reopen();
      await open();
      expect(await shownReport()).toBeVisible();
      expect(model.finals()).toBe(1);
    } finally {
      await feature.close();
      restoreNative();
      jest.restoreAllMocks();
    }
  },
);
