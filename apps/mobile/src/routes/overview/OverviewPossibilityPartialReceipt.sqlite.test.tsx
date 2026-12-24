import '../../../test-support/mocks/conversationExecution';
import { registerOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import * as runtime from '@orot/agent-runtime';
import { webReference } from '../../aiFeatures/integration/testSupport/publicWebEvidenceTestSupport';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { answer } from '../../ragConversation/testSupport/structuredPossibilityReportFixture';
import {
  installProtection,
  now,
  openFixture,
  stockSender,
} from './testSupport/overviewPossibilityFixture';

registerOverviewNativeSceneFixture();
jest.mock('@orot/agent-runtime', () => ({
  ...jest.requireActual('@orot/agent-runtime'),
  runMultiAgentWorkflow: jest.fn(),
}));

test.each(['personal only', 'additional lineage'] as const)(
  'a non-full validator seal is confined to historical strict behavior: %s',
  async scope => {
    const f = await healthContextFixture();
    const previous = AppState.currentState;
    AppState.currentState = 'active';
    installProtection();
    const actual = jest.requireActual<typeof runtime>('@orot/agent-runtime');
    jest
      .mocked(runtime.runMultiAgentWorkflow)
      .mockImplementation(async (...args) => {
        const result = await actual.runMultiAgentWorkflow(...args);
        // Simulate only the graph's coverage verdict, preserving its real validator
        // symbol, answer, citations, accepted evidence, and workflow checkpoint.
        return result.status === 'result'
          ? { ...result, partialEvidence: true as const }
          : result;
      });
    const { newStore, Screen, storage } = await openFixture(f);
    const store = newStore();
    let unmount: (() => Promise<void>) | undefined;
    try {
      const id = await store.attachExisting('selected', 0, now);
      const { send, generate } = stockSender(
        f,
        false,
        scope === 'additional lineage' ? [webReference] : [],
      );
      ({ unmount } = await render(<Screen store={store} send={send} />));
      await fireEvent.press(
        await screen.findByTestId('overview-create-possibility'),
      );
      await waitFor(() => expect(generate).toHaveBeenCalledTimes(1));
      await waitFor(() =>
        expect(
          store.getSnapshot().sessions.find(row => row.id === id)?.busy,
        ).toBe(false),
      );
      const {
        items: [row],
      } = await storage.list('selected');
      const artifact = row && (await storage.read(row.id));
      expect(artifact?.answer).toContain(answer.observations);
      expect(artifact?.possibilityOverviewOriginal).toBeUndefined();
      if (scope === 'personal only') {
        expect(artifact?.possibilityOriginal).toBeDefined();
        await screen.findByText(answer.observations);
      } else {
        expect(artifact?.possibilityOriginal).toBeUndefined();
        expect(
          artifact?.sources.map(value => value.reference.sourceKind),
        ).toContain('external_medical');
        // Without a receipt it is a report for display only, shown at once as
        // it is after a restart.
        expect(artifact?.possibilityConversationOnly).toBeUndefined();
        expect(await screen.findByText(answer.observations)).toBeVisible();
      }
    } finally {
      jest.mocked(runtime.runMultiAgentWorkflow).mockReset();
      await unmount?.();
      store.dispose();
      AppState.currentState = previous;
      f.close();
    }
  },
);
