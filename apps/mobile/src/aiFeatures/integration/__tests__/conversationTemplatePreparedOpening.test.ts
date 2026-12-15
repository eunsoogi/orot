import { providerSuccess } from '@orot/model-runtime';
import { proposeConversationTemplate } from '../../../ragConversation/conversationTemplateProposal';
import { bindPreparedTemplateOpening } from '../bindPreparedTemplateOpening';
import { startRagConversationOpening } from '../contextualConversationOpening';
import {
  choice,
  fixture,
  question,
} from '../testSupport/conversationTemplateProposalFixture';

test.each(['ALLOW', 'DENY'] as const)(
  'one owned on-device proposal feeds a separately reviewed opening: %s',
  async verdict => {
    const f = fixture(
      choice({
        intent: 'ordinary',
        opening: '함께 살펴볼게요.',
        openingLayout: 'plain',
      }),
      true,
      true,
    );
    f.generate.mockImplementationOnce(async () =>
      providerSuccess(
        choice({
          intent: 'ordinary',
          opening: '함께 살펴볼게요.',
          openingLayout: 'plain',
        }),
      ),
    );
    f.generate.mockImplementationOnce(async () =>
      providerSuccess({
        text: verdict,
        finishReason: 'complete',
        toolCalls: [],
      }),
    );
    const proposed = await proposeConversationTemplate(f.input);
    expect(proposed).toMatchObject({
      intent: 'ordinary',
      combinedOpening: true,
    });
    const selected = await f.input.select();
    if (selected.status !== 'ready')
      throw new Error('Expected synthetic selected option.');
    const observer = bindPreparedTemplateOpening(
      f.input.observer,
      question,
      proposed,
    );
    const opening = startRagConversationOpening(
      selected,
      question,
      observer,
      f.input.consent,
      f.input.signal,
    );
    try {
      await opening.done;
      expect(f.generate).toHaveBeenCalledTimes(2);
      expect(f.authorization).toHaveBeenCalledTimes(2);
      expect(f.input.observer.onTaskStreamEvent).toHaveBeenCalledTimes(
        verdict === 'ALLOW' ? 1 : 0,
      );
    } finally {
      opening.dispose();
    }
  },
);
