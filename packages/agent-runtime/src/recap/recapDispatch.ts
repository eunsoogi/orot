import { isExecutionConsentCurrent } from '../multiAgent/consentCurrentness';
import type { LanguageModelRequest } from '@orot/model-runtime';
import { callModel, type ModelCallOutcome } from '../multiAgent/modelCall';
import { isRepeatableCutReply, recognizeReplyEnding } from '../multiAgent/replyEnding';
import type { RecapExtractionOptions } from './extract';

type DispatchOutcome = ModelCallOutcome | { status: 'reframe' } | { status: 'stale_source' };

/** One existing chunk transport, preserving its available model-call budget.
 * Only the exact request proven unsent after a question change may be reframed. */
export function recapDispatch(input: {
  options: RecapExtractionOptions;
  current(): Promise<boolean>;
  sameQuestions(): boolean;
  remainingChunks: number;
  counter: { modelCalls: number };
}) {
  const { options, current, sameQuestions, remainingChunks, counter } = input;
  const { provider, execution, signal } = options;
  const dispatch = async (
    wire: LanguageModelRequest,
    repeated?: true,
  ): Promise<DispatchOutcome> => {
    if (options.readCurrentInput && !(await current())) return { status: 'stale_source' };
    if (options.readCurrentInput && !sameQuestions()) return { status: 'reframe' };
    if (
      execution.budget.executionLimits !== 'unbounded' &&
      counter.modelCalls + remainingChunks >= execution.budget.maxModelCalls
    )
      return { status: 'budget_exceeded' };
    let notSent: 'reframe' | 'stale_source' | undefined;
    counter.modelCalls += 1;
    const outcome = await callModel(
      // A recap is a report. Only the request that is sent again carries the mark.
      recognizeReplyEnding(provider, { repeated }),
      wire,
      execution,
      {
        subscribeAuthorizationInvalidation: (outbound, listener) =>
          options.consent.subscribeAuthorizationInvalidation?.(outbound, listener) ?? (() => {}),
        isAuthorizationCurrent: (outbound) => isExecutionConsentCurrent(options.consent, outbound),
        authorize: async (outbound) => {
          const authorized = await options.consent.authorize(outbound);
          // A long consent interaction must not send a deleted/corrected source after approval.
          if (authorized !== 'authorized') return authorized;
          if (!(await current())) notSent = 'stale_source';
          else if (!sameQuestions()) notSent = 'reframe';
          return notSent ? 'renewal_required' : 'authorized';
        },
      },
      signal,
    );
    // A changed request that never reached the provider is not a model call.
    if (options.readCurrentInput && notSent && outcome.status === 'consent_required') {
      counter.modelCalls -= 1;
      return { status: notSent };
    }
    const { executionLimits, maxModelCalls } = execution.budget;
    const fits =
      executionLimits === 'unbounded' || counter.modelCalls + remainingChunks < maxModelCalls;
    const again = isRepeatableCutReply(outcome) && !repeated && fits && !signal.aborted;
    return again ? dispatch(wire, true) : outcome;
  };
  return dispatch;
}
