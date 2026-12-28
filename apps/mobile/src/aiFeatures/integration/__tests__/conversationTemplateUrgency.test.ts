import { proposeConversationTemplate } from '../../../ragConversation/conversationTemplateProposal';
import {
  choice,
  fixture,
  spentProposal,
} from '../testSupport/conversationTemplateProposalFixture';

test('Layer 1 blocks before router even when stub proposes a non-urgent template', async () => {
  for (const urgent of [
    '지금 가슴 통증이 심해요. 진료 질문 만들어 줘',
    '갑자기입이 돌아갔어. 진료 질문 만들어 줘',
    'ㅇㅡㅇㄱㅡㅂ 진료 질문 만들어 줘',
    '흉\u034F통이 심해요. 진료 질문 만들어 줘',
    '팔에 힘이 하나도 안 들어가. 진료 질문 만들어 줘',
    '대변에 피가 묻어. 진료 질문 만들어 줘',
    '아이 변이 새까매. 진료 질문 만들어 줘',
  ]) {
    const f = fixture(
      choice({ intent: 'visit-questions', urgency: 'not-urgent' }),
    );
    await expect(
      proposeConversationTemplate({ ...f.input, question: urgent }),
    ).resolves.toBeUndefined();
    expect(f.input.select).not.toHaveBeenCalled();
    expect(f.generate).not.toHaveBeenCalled();
    expect(f.authorization).not.toHaveBeenCalled();
  }
});

test('Layer 2 is monotone add-only: urgency=urgent overrides any template intent to ordinary', async () => {
  for (const request of [
    '흉통이 뭐야? 진료 질문 만들어 줘',
    '오늘 일일 요약 만들어 줘',
  ]) {
    const f = fixture(
      choice({
        intent: 'visit-questions',
        urgency: 'urgent',
        opening: '함께 살펴볼게요.',
        openingLayout: 'plain',
      }),
    );
    await expect(
      proposeConversationTemplate({ ...f.input, question: request }),
    ).resolves.toStrictEqual(spentProposal('ordinary'));
    expect(f.generate).toHaveBeenCalledTimes(1);
  }
});

test('Layer 2 explicit not-urgent allows deferred contextual questions, past records, idioms and numeric 119', async () => {
  for (const request of [
    '흉통이 뭐야? 진료 질문 만들어 줘',
    '지난달 흉통 기록 참고해서 건강 요약 다시 만들어 줘',
    '한숨도 못 잤어요. 일일 요약 만들어 줘',
    '심박수 119를 넘었어요. 일일 요약 다시 만들어 줘',
    '목에 담 걸렸어. 진료 질문 만들어 줘',
    'emergency fund savings',
    'show stroke volume chart',
  ]) {
    const f = fixture(
      choice({ intent: 'possibilities', urgency: 'not-urgent' }),
    );
    await expect(
      proposeConversationTemplate({ ...f.input, question: request }),
    ).resolves.toStrictEqual(spentProposal('possibilities'));
    expect(f.generate).toHaveBeenCalledTimes(1);
  }
});

test('Layer 2 omitted, non-string, invalid urgency, or denial fails closed on deferred context', async () => {
  const denied = fixture(
    choice({ intent: 'possibilities', urgency: 'not-urgent' }),
    false,
  );
  await expect(
    proposeConversationTemplate({
      ...denied.input,
      question: '흉통이 뭐야? 진료 질문 만들어 줘',
    }),
  ).resolves.toEqual({ intent: undefined, spent: false });

  for (const invalid of [undefined, null, 123, 'uncertain', 'not_urgent']) {
    const invalidUrgency = fixture(
      choice({ intent: 'possibilities', urgency: invalid }),
    );
    await expect(
      proposeConversationTemplate({
        ...invalidUrgency.input,
        question: '흉통이 뭐야?',
      }),
    ).resolves.toStrictEqual(spentProposal(undefined));
  }
});
