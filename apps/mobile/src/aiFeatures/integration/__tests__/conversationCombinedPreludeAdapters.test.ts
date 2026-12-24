import { proposeConversationTemplate } from '../../../ragConversation/conversationTemplateProposal';
import { bindPreparedTemplateOpening } from '../bindPreparedTemplateOpening';
import { startRagConversationOpening } from '../contextualConversationOpening';
import { combinedPreludeApiFixture } from '../testSupport/combinedPreludeApiFixture';
import {
  choice,
  fixture,
} from '../testSupport/conversationTemplateProposalFixture';
import { syntheticTemplateTransport } from '../testSupport/conversationTemplateTransportFixture';

const openingText = '함께 살펴볼게요.';
const question = '최근 합성 측정 기록을 알려줘.';
const adapters = ['chatgpt', 'claude', 'gemini', 'apple', 'pcc'] as const;

test.each(
  adapters.flatMap(route =>
    (
      [
        'ALLOW',
        'DENY',
        ...(route === 'apple' ? [] : ['consent-denied' as const]),
      ] as const
    ).map(verdict => [route, verdict] as const),
  ),
)(
  '%s adapter combines routing and opening, then separately reviews it (%s)',
  async (route, outcome) => {
    const review = outcome === 'DENY' ? 'DENY' : 'ALLOW';
    const transport =
      route === 'claude' || route === 'gemini'
        ? combinedPreludeApiFixture(route, openingText, review)
        : syntheticTemplateTransport(route, 'ordinary', () => {}, undefined, {
            opening: openingText,
            review,
          });
    const f = fixture(choice({ intent: 'ordinary' }), true, route);
    if (outcome === 'consent-denied')
      f.authorization
        .mockResolvedValueOnce('authorized')
        .mockResolvedValueOnce('renewal_required');
    const original = await f.input.select();
    if (original.status !== 'ready') throw Error('Synthetic selection failed.');
    const { provider } = transport;
    const selected = {
      ...original,
      provider,
      selection: {
        ...original.selection,
        providerId: provider.id,
        modelId: 'selected-model',
      },
      modelId: 'selected-model',
      option: { ...original.option, provider, modelId: 'selected-model' },
    };
    const observer = {
      ...f.input.observer,
      templateProposalOwner: {
        ...f.input.observer.templateProposalOwner!,
        providerId: provider.id,
        modelId: 'selected-model',
      },
    };
    const result = await proposeConversationTemplate({
      ...f.input,
      question,
      observer,
      select: async () => selected,
    });
    expect(result).toMatchObject({
      intent: 'ordinary',
      combinedOpening: true,
      unreviewedOpening: { text: openingText },
    });
    expect(transport.calls()).toBe(1);
    transport.assertRequest(question);
    expect(observer.onTaskStreamEvent).not.toHaveBeenCalled();
    const wired = bindPreparedTemplateOpening(observer, question, result);
    const pending = startRagConversationOpening(
      selected,
      question,
      wired,
      f.input.consent,
      f.input.signal,
    );
    try {
      await pending.done;
      expect(transport.calls()).toBe(1);
      expect(transport.reviews()).toBe(outcome === 'consent-denied' ? 0 : 1);
      expect(f.authorization).toHaveBeenCalledTimes(route === 'apple' ? 0 : 2);
      if (outcome === 'ALLOW') {
        expect(observer.onTaskStreamEvent).toHaveBeenCalledWith(
          expect.objectContaining({
            type: 'initial_response',
            text: openingText,
          }),
        );
      } else {
        expect(observer.onTaskStreamEvent).not.toHaveBeenCalled();
      }
    } finally {
      pending.dispose();
    }
  },
);
