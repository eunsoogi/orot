import * as AppAi from '../../AppConversationScene';
import { conversationSavedHistoryDisplayOption } from '../../../aiFeatures/integration/conversationSavedHistoryDisplayOption';
import { createAiFeatureServices } from '../../../aiFeatures/integration/featureServices';
import { consent } from '../../../aiFeatures/integration/testSupport/featureServiceFixtures';
import * as possibility from '../../../generatedReports/readLatestOwnedPossibility';
import type { ConversationScreenProps } from '../../../ragConversation/ConversationScreenProps';
import {
  isCurrentLocalAgentMemoryDatabase,
  openLocalAgentMemoryDatabase,
} from '../../../storage/secureDatabase';
import type { openFixture } from './overviewPossibilityFixture';

// The caller restores both spies after unmount, including failed renders.
export function installPossibilityServices(
  data: Awaited<ReturnType<typeof openFixture>>,
  send: ConversationScreenProps['onSend'],
) {
  const actual = AppAi.useAppAiServices;
  const services = {
    ...createAiFeatureServices(consent, {}),
    sendRagMessage: send,
    conversationSessionOptions: () => ({
      ...data.sessionOptions(true),
      readSavedHistoryDisplay: conversationSavedHistoryDisplayOption(
        async () => data.storage,
      ),
    }),
  };
  const supplied = jest
    .spyOn(AppAi, 'useAppAiServices')
    .mockImplementation(dependencies => ({
      ...actual(dependencies),
      services,
    }));
  jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(data.database);
  jest
    .mocked(isCurrentLocalAgentMemoryDatabase)
    .mockImplementation(candidate => candidate === data.database);
  const read = jest.spyOn(possibility, 'readLatestOwnedPossibility');
  return { supplied, read };
}
