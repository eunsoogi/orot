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
      expect(f.authorization).not.toHaveBeenCalled();
      expect(f.input.observer.onTaskStreamEvent).toHaveBeenCalledTimes(
        verdict === 'ALLOW' ? 1 : 0,
      );
    } finally {
      opening.dispose();
    }
  },
);

test.each([true, false])(
  'native review rechecks the prepared owner before dispatch (retired: %s)',
  async retired => {
    const f = fixture(
      choice({
        intent: 'ordinary',
        opening: '함께 살펴볼게요.',
        openingLayout: 'plain',
      }),
      true,
      true,
    );
    const proposal = await proposeConversationTemplate(f.input);
    const selected = await f.input.select();
    if (selected.status !== 'ready')
      throw new Error('Expected synthetic selected option.');
    const observer = bindPreparedTemplateOpening(
      f.input.observer,
      question,
      proposal,
    );
    let startAuth!: () => void;
    let releaseAuth!: () => void;
    const started = new Promise<void>(resolve => {
      startAuth = resolve;
    });
    const release = new Promise<void>(resolve => {
      releaseAuth = resolve;
    });
    let proofs = 0;
    f.isDurablyCurrent.mockImplementation(async () => {
      // The fourth call follows canonical local authorization immediately before dispatch.
      if (++proofs === 4) {
        startAuth();
        await release;
      }
      return f.current();
    });
    f.generate.mockImplementationOnce(async () =>
      providerSuccess({
        text: 'ALLOW',
        finishReason: 'complete',
        toolCalls: [],
      }),
    );
    const opening = startRagConversationOpening(
      selected,
      question,
      observer,
      f.input.consent,
      f.input.signal,
    );
    try {
      expect(
        await Promise.race([
          started.then(() => true),
          opening.done.then(() => false),
        ]),
      ).toBe(true);
      if (retired) f.current.mockReturnValue(false);
      // The production owner uses a durable check distinct from the generic
      // opening currentness; make that exact source check retire too.

      releaseAuth();
      await opening.done;
      expect(f.generate).toHaveBeenCalledTimes(retired ? 1 : 2);
      expect(f.input.observer.onTaskStreamEvent).toHaveBeenCalledTimes(
        retired ? 0 : 1,
      );
    } finally {
      releaseAuth();
      opening.dispose();
    }
  },
);
