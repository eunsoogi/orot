import { providerFailure, providerSuccess } from '@orot/model-runtime';
import type { LanguageModelProvider } from '@orot/model-runtime';
import type {
  ExecutionConsentPort,
  OutboundProcessingRequest,
} from '@orot/agent-runtime';
import { calendarConsentScope } from '../../agent/execution/inferenceConsentScopes';
import { consentSnapshot } from '../../agent/execution/consentSnapshot';
import { isSettingsOnlyExecutionConsent } from '../../agent/execution/settingsOnlyExecutionConsent';
import { calendarCandidatesFromRequest } from '../calendarDecisions/calendarDecisionsRequest';
import { subscribeGeminiDecisionCatalog } from './geminiDecisionCatalog';
import { classifyGeminiCalendar } from './geminiClosedDecisionPorts';
import {
  geminiDecisionsModel,
  geminiDecisionsProvider,
} from './geminiDecisionsIdentity';
import {
  calendarDecisionsFailure,
  geminiCalendarInvocationOwner,
} from './geminiCalendarOption';

export function bindGeminiCalendarBatch(
  provider: LanguageModelProvider,
  consent: ExecutionConsentPort,
  operationRunId: string,
  recipient: string,
) {
  const owner = geminiCalendarInvocationOwner(provider);
  if (
    !owner ||
    owner.recipient !== recipient ||
    !isSettingsOnlyExecutionConsent(consent)
  )
    return;
  let approved: OutboundProcessingRequest | undefined;
  let snapshot: string | undefined;
  let claimed = false;
  let authorizing = false;
  const selectionCurrent = async () => {
    const current = await owner.selection();
    return (
      current?.providerId === geminiDecisionsProvider &&
      current.modelId === geminiDecisionsModel &&
      owner.catalogCurrent()
    );
  };
  const current = (request: OutboundProcessingRequest) =>
    approved === request &&
    !request.signal.aborted &&
    owner.catalogCurrent() &&
    consent.isAuthorizationCurrent?.(request) === true &&
    consentSnapshot(request) === snapshot;
  const boundConsent: ExecutionConsentPort = {
    async authorize(request) {
      if (
        authorizing ||
        !request.remoteProcessing ||
        request.operationRunId !== operationRunId ||
        request.providerId !== geminiDecisionsProvider ||
        request.modelId !== geminiDecisionsModel ||
        request.recipient !== owner.recipient ||
        request.consentScope?.purpose !== calendarConsentScope.purpose ||
        request.consentScope.policyVersion !==
          calendarConsentScope.policyVersion ||
        request.consentScope.dataCategories.length !== 1 ||
        request.consentScope.dataCategories[0] !==
          calendarConsentScope.dataCategories[0] ||
        request.signal.aborted
      )
        return 'renewal_required';
      authorizing = true;
      try {
        const exact = consentSnapshot(request);
        if (
          !exact ||
          !(await selectionCurrent()) ||
          (await consent.authorize(request)) !== 'authorized' ||
          !(await selectionCurrent())
        )
          return 'renewal_required';
        approved = request;
        snapshot = exact;
        return current(request) ? 'authorized' : 'renewal_required';
      } catch {
        return 'renewal_required';
      }
    },
    isAuthorizationCurrent: current,
    subscribeAuthorizationInvalidation: (request, listener) => {
      const a = consent.subscribeAuthorizationInvalidation?.(request, listener);
      const b = owner.credential.subscribe(listener);
      const c = subscribeGeminiDecisionCatalog(() => {
        if (!current(request)) listener();
      });
      return () => {
        a?.();
        b();
        c();
      };
    },
  };
  const boundProvider: LanguageModelProvider = {
    ...provider,
    async generate(request, execution) {
      const receipt = approved;
      const signal = execution?.signal;
      if (
        !receipt ||
        !signal ||
        claimed ||
        !current(receipt) ||
        consentSnapshot({ ...receipt, payload: request }) !== snapshot
      )
        return calendarDecisionsFailure();
      claimed = true;
      try {
        if (!(await selectionCurrent()) || signal.aborted || !current(receipt))
          return calendarDecisionsFailure();
        const active = () => !signal.aborted && current(receipt);
        let dispatched = false;
        const selected = {
          providerId: receipt.providerId,
          modelId: receipt.modelId,
        };
        const outcome = await classifyGeminiCalendar(request, {
          selected,
          approvedCredentialEpoch: owner.credential.epoch,
          signal,
          current: active,
          beforeNativeStart: () => {
            if (dispatched || !active()) return false;
            dispatched = true;
            return true;
          },
        });
        if (!active() || !(await selectionCurrent()) || !active())
          return calendarDecisionsFailure();
        if (outcome?.status === 'refused')
          return providerFailure({
            code: 'safety_refusal',
            message: 'Calendar classification refused.',
            retryable: false,
          });
        if (outcome?.status !== 'complete') return calendarDecisionsFailure();
        return providerSuccess({
          text: '',
          toolCalls: [],
          finishReason: 'complete',
          structuredOutput: {
            type: 'result',
            value: { classifications: outcome.classifications },
            citations: calendarCandidatesFromRequest(request).map(
              item => item.candidateId,
            ),
          },
        });
      } catch {
        return calendarDecisionsFailure();
      }
    },
  };
  return { provider: boundProvider, consent: boundConsent };
}
