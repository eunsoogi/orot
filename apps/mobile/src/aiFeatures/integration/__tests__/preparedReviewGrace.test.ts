import { deferred } from '../../../../test-support/deferred';
import { providerSuccess } from '@orot/model-runtime';
import { proposeConversationTemplate } from '../../../ragConversation/conversationTemplateProposal';
import { bindPreparedTemplateOpening } from '../bindPreparedTemplateOpening';
import {
  PREPARED_REVIEW_GRACE_MS,
  startPreparedRagOpening,
} from '../preparedOpeningConsent';
import {
  choice,
  fixture,
  question,
} from '../testSupport/conversationTemplateProposalFixture';

const adapters = ['chatgpt', 'claude', 'gemini', 'apple', 'pcc'] as const;

async function heldReview(route: (typeof adapters)[number], fakeClock = false) {
  const f = fixture(
    choice({ intent: 'ordinary', opening: '함께 살펴볼게요.' }),
    true,
    route,
  );
  const proposed = await proposeConversationTemplate(f.input);
  const selected = await f.input.select();
  if (selected.status !== 'ready')
    throw new Error('Expected a synthetic selection.');
  const review = deferred();
  const started = deferred();
  let reviewSignal: AbortSignal | undefined;
  f.generate.mockImplementationOnce(async (_request, options) => {
    reviewSignal = options?.signal;
    started.resolve();
    await review.promise;
    return providerSuccess({
      text: 'ALLOW',
      finishReason: 'complete',
      toolCalls: [],
    });
  });
  const opening = startPreparedRagOpening(
    selected,
    question,
    bindPreparedTemplateOpening(f.input.observer, question, proposed),
    f.input.consent,
    f.input.signal,
    {},
  );
  opening.ready();
  await started.promise;
  if (fakeClock) jest.useFakeTimers();
  let answerMayStart = false;
  const waiting = opening.settledOrLate!().then(() => {
    answerMayStart = true;
  });
  return {
    f,
    opening,
    review,
    waiting,
    answerMayStart: () => answerMayStart,
    reviewCancelled: () => reviewSignal?.aborted,
  };
}

test.each(adapters)(
  '%s: the answer request waits for a prompt review, and the opening is shown first',
  async route => {
    const h = await heldReview(route);
    try {
      expect(h.answerMayStart()).toBe(false);
      h.review.resolve();
      await h.waiting;
      expect(h.f.input.observer.onTaskStreamEvent).toHaveBeenCalledTimes(1);
    } finally {
      h.review.resolve();
      h.opening.dispose();
    }
  },
);

test.each(adapters)(
  '%s: a review past the short grace is cancelled, and its later ALLOW shows nothing',
  async route => {
    const h = await heldReview(route, true);
    try {
      await jest.advanceTimersByTimeAsync(PREPARED_REVIEW_GRACE_MS - 1);
      expect(h.answerMayStart()).toBe(false);
      expect(h.reviewCancelled()).toBe(false);
      await jest.advanceTimersByTimeAsync(1);
      expect(h.answerMayStart()).toBe(true);
      expect(h.reviewCancelled()).toBe(true);
      // No answer text has retired the opening: the limit alone must do it.
      h.review.resolve();
      await h.opening.done;
      await jest.advanceTimersByTimeAsync(0);
      expect(h.f.input.observer.onTaskStreamEvent).not.toHaveBeenCalled();
    } finally {
      h.review.resolve();
      h.opening.dispose();
      jest.useRealTimers();
    }
  },
);

test('a review that ends just inside the grace still shows the opening', async () => {
  const h = await heldReview('apple', true);
  try {
    await jest.advanceTimersByTimeAsync(PREPARED_REVIEW_GRACE_MS - 1);
    h.review.resolve();
    await h.waiting;
    expect(h.f.input.observer.onTaskStreamEvent).toHaveBeenCalledTimes(1);
    expect(h.reviewCancelled()).toBe(false);
  } finally {
    h.opening.dispose();
    jest.useRealTimers();
  }
});

test('stopping the turn ends the wait at once', async () => {
  const h = await heldReview('apple');
  try {
    h.f.controller.abort();
    await h.waiting;
    expect(h.f.input.observer.onTaskStreamEvent).not.toHaveBeenCalled();
  } finally {
    h.review.resolve();
    h.opening.dispose();
  }
});
