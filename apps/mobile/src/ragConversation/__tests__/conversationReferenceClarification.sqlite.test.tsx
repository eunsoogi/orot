import '../../aiFeatures/integration/testSupport/remoteConversationKeychain';
import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/memoryDatabase';
import { screen } from '@testing-library/react-native';
import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { savedWords } from '../../aiFeatures/integration/testSupport/rememberingModel';
import type { ProposedChangeFields } from '../../conversationTools/changeDeclaration';
import { earlierConversationNote } from '../../storage/testSupport/earlierConversationNote';
import { tellInApp } from '../testSupport/tellInApp';

const before = '저는 혈압약을 먹어요.';
const said = '이제 그 약은 안 먹어요.';
const asks = '어떤 약을 말씀하시는 건가요?';

test.each([
  [APPLE_PROVIDER_ID, false],
  ['anthropic-api', true],
] as const)(
  '%s carries the clarification in ordinary answer text',
  async (provider, hasOldMemory) => {
    let changes: readonly ProposedChangeFields[] = [];
    let reply = '알겠어요.';
    const f = await tellInApp(provider, {
      model: { changes: () => changes, reply: () => reply },
    });
    try {
      if (hasOldMemory)
        await earlierConversationNote(f.database, {
          sessionId: 'elsewhere',
          requestId: 'old-medicine',
          text: before,
        });
      changes = [savedWords(said, '아스피린을 더 먹어요.')];
      reply = asks;
      await f.tell(said);
      expect(await screen.findByText(asks, { exact: false })).toBeTruthy();
      expect(await f.savedNotes()).toEqual(hasOldMemory ? [before] : []);
      expect(f.lines()).toEqual([]);
      expect(f.alert).not.toHaveBeenCalled();

      changes = [];
      reply = '말씀하신 약은 혈압약이군요.';
      await f.tell('혈압약이요.');
      expect(await f.savedNotes()).toEqual(['이제 혈압약은 안 먹어요.']);
      expect(f.lines().at(-1)).toContain(
        hasOldMemory ? '기억을 수정했어요' : '기억에 저장했어요',
      );
    } finally {
      await f.close();
    }
  },
);
