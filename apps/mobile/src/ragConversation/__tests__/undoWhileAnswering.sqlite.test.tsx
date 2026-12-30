import '../../aiFeatures/integration/testSupport/remoteConversationKeychain';
import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/memoryDatabase';
import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { waitFor } from '@testing-library/react-native';
import {
  modelReply,
  savedWords,
} from '../../aiFeatures/integration/testSupport/rememberingModel';
import { tellInApp } from '../testSupport/tellInApp';

const medicine = '저는 아침마다 혈압약 5mg을 먹어요.';

test.each([APPLE_PROVIDER_ID, 'anthropic-api'])(
  'taking a change back does not stop the answer under way: %s',
  async provider => {
    let answer = () => {};
    const open = new Promise<void>(resolve => {
      answer = resolve;
    });
    let held = false;
    let waiting = false;
    const f = await tellInApp(provider, {
      model: {
        changes: () => (held ? [] : [savedWords(medicine)]),
        async onAsk() {
          if (!held) return;
          waiting = true;
          await open;
        },
      },
    });
    try {
      await f.tell(medicine);
      held = true;
      const next = f.tell('오늘은 어떤 이야기를 할까?');
      await waitFor(() => expect(waiting).toBe(true));
      await f.press('실행 취소');
      expect(await f.savedNotes()).toEqual([]);
      expect(f.session().busy).toBe(true);
      expect(f.session().messages[0]!.content).toBe(medicine);
      answer();
      await next;
      expect(f.session().messages.at(-1)!.content).toContain(modelReply);
      expect(f.session().error).toBeFalsy();
    } finally {
      answer();
      await f.close();
    }
  },
);
