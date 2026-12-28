import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/localAndMemoryStorage';
import { render, screen, waitFor } from '@testing-library/react-native';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { closedAnswerData } from '../../aiFeatures/integration/testSupport/closedAnswerRoutes';
import { t } from '../../i18n';
import { setup } from '../../storage/testSupport/conversationHistoryDisplayFixture';
import {
  saveVisitAnswer,
  visitAnswerStates,
  visitId,
} from '../../storage/testSupport/visitAnswerWithFiveQuestions';
import { RetainedManualVisitTargets } from '../RetainedManualVisitTargets';

jest.mock('../ManualVisitRecords', () => ({
  ManualVisitRecords: ({ appointmentId }: { appointmentId: string }) => {
    const { Text } = require('react-native');
    return <Text>{appointmentId}</Text>;
  },
}));
jest.mock('../ConversationSavedRecaps', () => ({
  ConversationSavedRecaps: () => null,
}));

test.each(visitAnswerStates)(
  'the conversation screen offers the visit of $name: $readable',
  async ({ change, readable }) => {
    const f = await setup();
    try {
      await saveVisitAnswer(f);
      await change(f.db);
      const data = closedAnswerData(f as never);
      const discovery = await data.conversationArtifactDiscovery!(
        new LocalEvidenceReferenceRegistry(),
      );
      const settled = jest.spyOn(discovery, 'revalidateSession');
      await render(
        <RetainedManualVisitTargets
          sessionId="selected"
          discover={async () => discovery as never}
          excluded="[]"
        />,
      );
      await waitFor(() => expect(settled).toHaveBeenCalledTimes(1));
      await expect(settled.mock.results[0]?.value).resolves.toBe(true);
      await waitFor(() =>
        expect(screen.queryAllByText(visitId)).toHaveLength(readable ? 1 : 0),
      );
      expect(
        screen.queryByText(t('visitQuestions.retained.loadError')),
      ).toBeNull();
    } finally {
      f.close();
    }
  },
);
