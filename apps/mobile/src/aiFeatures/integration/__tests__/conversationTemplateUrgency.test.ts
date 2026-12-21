import { proposeConversationTemplate } from '../../../ragConversation/conversationTemplateProposal';
import {
  choice,
  fixture,
} from '../testSupport/conversationTemplateProposalFixture';

test('router urgency=urgent always forces ordinary, even with a template intent or clear floor', async () => {
  const urgentContradiction = fixture(
    choice({ intent: 'visit-questions', urgency: 'urgent' }),
  );
  await expect(
    proposeConversationTemplate({
      ...urgentContradiction.input,
      question: '지금 가슴 통증이 심해요. 진료 질문 만들어 줘',
    }),
  ).resolves.toEqual({ intent: 'ordinary', spent: true });

  // Layer 2 can add urgent blocking even when Layer 1 did not match.
  const addedUrgent = fixture(
    choice({ intent: 'daily-report', urgency: 'urgent' }),
  );
  await expect(
    proposeConversationTemplate({
      ...addedUrgent.input,
      question: '오늘 일일 요약 만들어 줘',
    }),
  ).resolves.toEqual({ intent: 'ordinary', spent: true });
});

test('router explicit not-urgent allows contextual questions, past records, idioms and numeric 119', async () => {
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
    ).resolves.toEqual({ intent: 'possibilities', spent: true });
    const [sent] = f.generate.mock.calls[0]!;
    const schema = sent.tools?.[0]?.inputSchema as { required?: string[] };
    expect(schema.required).toEqual(['intent', 'urgency']);
  }
});

test('router denial or invalid urgency fails closed on deterministic urgent wording', async () => {
  const denied = fixture(
    choice({ intent: 'possibilities', urgency: 'not-urgent' }),
    false,
  );
  await expect(
    proposeConversationTemplate({
      ...denied.input,
      question: '지금 가슴 통증이 심해요. 진료 질문 만들어 줘',
    }),
  ).resolves.toEqual({ intent: undefined, spent: false });

  const invalidUrgency = fixture(
    choice({ intent: 'possibilities', urgency: 'low' }),
  );
  await expect(
    proposeConversationTemplate({
      ...invalidUrgency.input,
      question: '흉통이 뭐야?',
    }),
  ).resolves.toEqual({ intent: undefined, spent: true });
});
