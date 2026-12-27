import '../../../test-support/mocks/memoryDatabase';
import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { currentModelOwner } from '../../aiFeatures/integration/testSupport/currentModelOwner';
import { rememberingModel } from '../../aiFeatures/integration/testSupport/rememberingModel';
import { appDataReads } from '../../conversationTools/appDataReads';
import { conversationToolIds as ids } from '../../conversationTools/conversationToolDeclarations';
import * as secureDatabase from '../../storage/secureDatabase';
import type { RagConversationObserver } from '../conversationObserver';
import {
  savedConversationNotes,
  type SavedConversationNotes,
} from '../testSupport/savedConversationNotes';

const earlier = '저는 매일 책을 읽어요.';
const statement = '저는 주말마다 책을 읽어요.';
const question = `${statement} 이 내용을 기억해 줘.`;
const session = { id: 'later', version: 0 };

let store: SavedConversationNotes;
beforeEach(async () => {
  store = await savedConversationNotes();
  await store.automatic('authored-routine', 'earlier', 'one', earlier);
  await store.index();
  jest
    .mocked(secureDatabase.openLocalAgentMemoryDatabase)
    .mockResolvedValue(store.database());
});
afterEach(() => store.close());

describe.each([APPLE_PROVIDER_ID, 'synthetic-tools'])('%s', providerId => {
  test.each([
    ['confirmed', true, [statement]],
    ['declined', false, [earlier]],
  ])(
    'a turn that read a note and then replaces it still ends as asked: %s',
    async (_name, confirmed, expected) => {
      const storage = store.conversations();
      await storage.createSession(
        session.id,
        await storage.currentGeneration(),
      );
      await storage.startRequest({
        id: 'request',
        sessionId: session.id,
        sessionVersion: session.version,
        createdAt: '2035-01-01T00:00:00.000Z',
        question,
      });
      const { sendRagMessage, generate, model } = rememberingModel({
        providerId,
        database: store.database(),
        storage,
        data: store.memoryPorts() as never,
        calls: [
          { name: appDataReads.memory, arguments: { query: '책' } },
          { name: ids.currentStatement, arguments: { statement } },
        ],
      });
      const observer: RagConversationObserver = {
        inputOrigin: 'composer',
        suppressContextualOpening: true,
        retentionSession: session,
        retentionRequestId: 'request',
        expectedConversationModel: { ...model, isCurrent: () => true },
        templateProposalOwner: currentModelOwner(model),
        confirmHistorySave: async () => confirmed,
      };
      const outcome = await sendRagMessage(
        question,
        [],
        new AbortController().signal,
        observer,
      );
      expect(JSON.stringify(generate.mock.calls[1])).toContain(earlier);
      expect((await store.notes()).map(note => note.details)).toEqual(expected);
      expect(outcome).toMatchObject({
        status: confirmed ? 'answer' : 'failure',
      });
    },
  );
});
