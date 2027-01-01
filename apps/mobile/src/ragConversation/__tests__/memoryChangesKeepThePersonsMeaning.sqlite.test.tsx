import '../../aiFeatures/integration/testSupport/remoteConversationKeychain';
import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/memoryDatabase';
import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { savedWords } from '../../aiFeatures/integration/testSupport/rememberingModel';
import type { ProposedChangeFields } from '../../conversationTools/changeDeclaration';
import { tellInApp } from '../testSupport/tellInApp';

const forget = (target: string): ProposedChangeFields => ({
  action: 'forget',
  item: 'memory',
  target,
  from: '',
  text: '',
});
const change = (
  target: string,
  from: string,
  text: string,
): ProposedChangeFields => ({
  ...forget(target),
  action: 'change',
  from,
  text,
});

test.each([
  [APPLE_PROVIDER_ID, 'typed', false],
  [APPLE_PROVIDER_ID, 'dictated', true],
  ['anthropic-api', 'typed', false],
  ['anthropic-api', 'dictated', true],
] as const)(
  '%s %s checks names, independent facts, attributions, and corrections',
  async (provider, _, spoken) => {
    let proposals: readonly ProposedChangeFields[] = [];
    const f = await tellInApp(provider, {
      spoken,
      model: { changes: () => proposals },
    });
    const tell = (words: string, ...next: readonly ProposedChangeFields[]) => {
      proposals = next;
      return f.tell(words);
    };
    const notes = () => f.savedNotes();
    try {
      // C1 and C2: missing particles and the complete name before a longer one.
      const ear = '저 중이염 있어요.';
      await tell(ear, savedWords(ear));
      await tell('중이염증 기억 지워 줘.', forget('중이염'));
      expect(await notes()).not.toContain(ear);
      const asthma = '천식 있어요.';
      const child = '소아 천식이 있어요.';
      await tell(asthma, savedWords(asthma));
      await tell(child, savedWords(child));
      await tell('천식 기억 지워 줘.', forget(asthma));
      expect(await notes()).toContain(child);
      expect(await notes()).not.toContain(asthma);

      // C3: both proposals cover independent clauses of the same message.
      const condition = '갑상선저하증이 있어요.';
      const medicine = '레보티록신을 복용 중이에요.';
      await tell(
        '갑상선저하증이 있는데 레보티록신을 복용 중이에요.',
        savedWords('갑상선저하증이 있는데', condition),
        savedWords(medicine),
      );
      expect(await notes()).toEqual(
        expect.arrayContaining([condition, medicine]),
      );

      // C4: an omitted subject still belongs to the person the message named.
      const attributed = '담당 요양보호사가 라텍스 알레르기가 있어요.';
      await tell(
        '담당 요양보호사가 입원했어요. 라텍스 알레르기가 있어요. 기억해 줘.',
        savedWords('라텍스 알레르기가 있어요', attributed),
      );
      expect(await notes()).toContain(attributed);

      // C5: a model can neither change the dose nor reverse the actual update.
      const oldMedicine = '저는 이뇨제를 먹어요.';
      const stopped = '이제 그 약은 안 먹어.';
      await tell(oldMedicine, savedWords(oldMedicine));
      await tell(stopped, change('이뇨제', stopped, '이뇨제 90mg을 먹어요.'));
      expect(await notes()).toContain('이제 이뇨제는 안 먹어.');
      expect(await notes()).not.toContain(oldMedicine);

      // C6 and C7: correct the named fact, then use its reference in a reply.
      const wrong = '저는 키위 알레르기가 있어요.';
      const right = '키위가 아니라 복숭아 알레르기예요.';
      await tell(wrong, savedWords(wrong));
      await tell(
        right,
        change('키위 알레르기', right, '복숭아 알레르기가 있어요.'),
      );
      expect(await notes()).not.toContain(wrong);
      expect(await notes()).toContain(right);
      await tell('응, 그걸로 지워 줘.', forget(right));
      expect(await notes()).not.toContain(right);

      // C8: the leading syllable is part of the amount.
      const amount = '네 숟가락 먹어요.';
      await tell(amount, savedWords(amount, '숟가락 먹어요.'));
      expect(await notes()).toContain(amount);
      const diabetes = '당뇨가 있어요.';
      const noLonger = '당뇨병은 다 나았어요.';
      await tell(diabetes, savedWords(diabetes));
      await tell(noLonger, forget(diabetes));
      expect(await notes()).toEqual(
        expect.arrayContaining([diabetes, noLonger]),
      );
      expect(f.lines().at(-1)).toContain('기억에 저장했어요');
      expect(f.lines().at(-1)).not.toContain('어느 것인지');
      expect(f.alert).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  },
  45000,
);
