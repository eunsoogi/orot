import { installConversationMessageTimestampFixture } from '../src/ragConversation/conversationMessageTimestamp';

/** Give a single synthetic composer turn deterministic message times across a real app restart. */
export function conversationRetentionTimestampClock(phase: unknown) {
  if (phase !== 'send' && phase !== 'restore') return undefined;

  // These original instants straddle local midnight in the Simulator's time zone.
  const submission = new Date(2035, 0, 2, 23, 59);
  const completion = new Date(2035, 0, 3, 0, 1);
  const submittedAt = submission.toISOString();
  const completedAt = completion.toISOString();
  const day = 24 * 60 * 60 * 1000;
  let now =
    phase === 'restore' ? completion.getTime() + day : submission.getTime();
  let captureSubmission = phase === 'send';
  let captureAnswer = false;
  installConversationMessageTimestampFixture({
    capture(kind, turn) {
      if (
        kind === 'submission' &&
        captureSubmission &&
        turn === 'Synthetic retention question'
      ) {
        captureSubmission = false;
        return submittedAt;
      }
      if (kind === 'receipt' && turn === submittedAt && phase === 'send') {
        return submittedAt;
      }
      if (kind === 'answer' && turn === submittedAt && captureAnswer) {
        captureAnswer = false;
        return completedAt;
      }
      return undefined;
    },
    displayNow: timestamp =>
      timestamp === submittedAt || timestamp === completedAt ? now : undefined,
  });

  return {
    complete: () => {
      if (phase === 'send') captureAnswer = true;
    },
    ageSubmission: () => {
      if (phase === 'send') now = submission.getTime() + day;
    },
  };
}
