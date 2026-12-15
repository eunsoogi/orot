import { conversationMutationExecution } from '../../aiFeatures/integration/conversationMutationExecution';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { executionOptions } from '../../aiFeatures/integration/featureServiceExecution';
import { createResearchInputTracker } from '../../aiFeatures/integration/researchInputTracker';
import { publicEvidenceFixture } from '../../aiFeatures/integration/testSupport/publicWebEvidenceTestSupport';
import type { RagConversationObserver } from '../../ragConversation/conversationObserver';
import { bindOwnedLiveConversationInvocation } from '../../voiceConversation/ownedLiveConversationInvocation';
import { canonicalLiveCommonRegistration } from '../../voiceConversation/ownedLiveConversationDeclarations';
import { conversationExternalEvidence } from '../conversationExternalEvidence';
import { createConversationToolBundle } from '../conversationToolBundle';
import {
  composer,
  noIO,
  onDevice,
  prior,
  remote,
  textData,
  textRequests,
  yes,
} from './conversationToolOfferRequests';

/**
 * Synthetic requests for the text Conversation and voice call tool lists.
 * Each probe runs the real route builders with synthetic owners that open
 * their gates; nothing is authorized, read, saved or sent. The result maps a
 * request name to the tool IDs that route offers, so the same requests can
 * be compared before and after a change in where the decision is made.
 */

/** The tools and actions the text Conversation builders offer per request. */
export function textConversationOffers() {
  return Object.fromEntries(
    Object.entries(textRequests).map(([name, request]) => {
      const data = textData();
      const registry = new LocalEvidenceReferenceRegistry();
      const selected = request.remote ? remote() : onDevice;
      const researchInputs = createResearchInputTracker(
        registry,
        data,
        'synthetic',
      );
      const { consent } = publicEvidenceFixture();
      const external = request.search
        ? conversationExternalEvidence({
            selected: remote(),
            consent,
            observer: { inputOrigin: 'composer' },
            queryConsent: { authorize: noIO },
            externalEvidence: { search: noIO },
            loadLocalData: noIO,
            researchInputs,
          } as never).tools
        : [];
      const bundle = createConversationToolBundle({
        data,
        registry,
        observer: request.observer,
        researchInputs,
        externalTools: external,
        publicSearchSucceeded: true,
        literatureOnly: request.literatureOnly,
      });
      const baseExecution = executionOptions({
        selected: selected as never,
        operationRunId: 'synthetic-run',
        registry,
        consent,
        consentPurpose: 'record_conversation',
        tools: bundle.tools,
      });
      const mutation = conversationMutationExecution({
        baseExecution,
        photo: undefined,
        photoEvidence: undefined,
        selected: selected as never,
        data,
        registry,
        observer: request.observer,
        question: request.question ?? '오늘 걸음 수 알려 줘.',
        history: {
          priorTurns: [],
          references: [],
          historicalDialogueParents: request.priorAnswer
            ? [{ id: 'answer' }]
            : [],
          protectedAuthoredSources: request.priorStatement
            ? [
                {
                  id: 'prior',
                  createdAt: '2026-01-01T00:00:00Z',
                  question: prior,
                },
              ]
            : [],
        } as never,
        ...(request.visitAdmission
          ? {
              visitQuestionsLinkAdmission: {
                scope: 'visit-questions-link',
                isCurrent: yes,
              } as never,
            }
          : {}),
      });
      const actions =
        'actions' in mutation.execution
          ? (mutation.execution.actions ?? [])
          : [];
      return [
        name,
        [
          ...bundle.tools.map(tool => tool.id),
          ...actions.map(action => action.id),
        ],
      ];
    }),
  ) as Record<string, string[]>;
}

const liveRequests = {
  'voice v3 call': { policy: 'common-tools-v3', search: [] },
  'voice v4 call': { policy: 'common-tools-v4', search: [] },
  'voice v5 call without search consent': {
    policy: 'common-tools-v5',
    search: [],
  },
  'voice v5 call with web search consent': {
    policy: 'common-tools-v5',
    search: ['public-web-search'],
  },
  'voice v5 call with both search consents': {
    policy: 'common-tools-v5',
    search: ['public-web-search', 'europe-pmc-publication-search'],
  },
} as const;

/** The tools a voice call registers on the wire, and the stock reads the
 * app binds behind them, per consent version and search consent. */
export function voiceCallOffers() {
  const registered = Object.fromEntries(
    Object.entries(liveRequests).map(([name, { policy, search }]) => [
      name,
      canonicalLiveCommonRegistration({ policy } as never, [
        ...search,
      ]).tools.map(tool => tool.name),
    ]),
  ) as Record<string, string[]>;
  const data = textData();
  const registry = new LocalEvidenceReferenceRegistry();
  const widest = new Set(registered['voice v5 call with both search consents']);
  const bound = (observer?: RagConversationObserver) =>
    bindOwnedLiveConversationInvocation({
      data,
      registry,
      observer,
      current: yes,
      // The host permits only what the call registered.
      permits: tool => widest.has(tool.id),
      beforeRead: async () => true,
    })?.tools.map(tool => tool.id) ?? [];
  return {
    ...registered,
    'voice call bound reads': bound(),
    'voice call bound reads with a composer-like observer': bound(
      composer({ recordingClarification: { stage: noIO } } as never),
    ),
  };
}
