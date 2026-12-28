import { idsOfSharedTools } from '../../../conversationTools/testSupport/sharedDescriptions';
import { conversationExternalEvidence } from '../../../conversationTools/conversationExternalEvidence';
import { createResearchInputTracker } from '../researchInputTracker';
import { publicEvidenceFixture } from './publicWebEvidenceTestSupport';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import type { RagConversationObserver } from '../../../ragConversation/conversationObserver';
import { bindOwnedLiveConversationInvocation } from '../../../voiceConversation/ownedLiveConversationInvocation';
import { canonicalLiveCommonRegistration } from '../../../voiceConversation/ownedLiveConversationDeclarations';
import {
  composer,
  noIO,
  textData,
  textRequests,
  yes,
} from './conversationToolOfferRequests';
import { prepareTextOffer } from './conversationPreparedOffer';

/** What each prepared workflow can act on, including any photo substitution. */
export async function textConversationOffers() {
  return Object.fromEntries(
    await Promise.all(
      Object.entries(textRequests).map(async ([name, request]) => {
        const { bound } = await prepareTextOffer(request);
        return [name, bound] as const;
      }),
    ),
  );
}

export const liveRequests = {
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
    'voice call bound reads with a composer-like observer': bound(composer()),
  };
}

/** Exercise the whole registration, including the same external read definitions
 * the text fixture exposes. The native permission check is still independent. */
export function voiceOfferSnapshot({
  policy,
  search,
}: (typeof liveRequests)[keyof typeof liveRequests]) {
  const registered = canonicalLiveCommonRegistration({ policy } as never, [
    ...search,
  ]).tools;
  const data = textData();
  const registry = new LocalEvidenceReferenceRegistry();
  const { selected, consent } = publicEvidenceFixture();
  const external = conversationExternalEvidence({
    selected,
    consent,
    observer: { inputOrigin: 'composer' },
    queryConsent: { authorize: noIO },
    externalEvidence: { search: noIO },
    loadLocalData: noIO,
    researchInputs: createResearchInputTracker(registry, data, 'synthetic'),
  });
  // Live snapshots are in registration order (web before literature),
  // whereas the text lookup fixture puts the medical lookup first.
  const tools = search.flatMap(id =>
    external.tools.filter(tool => tool.id === id),
  );
  const bound = bindOwnedLiveConversationInvocation({
    data,
    registry,
    current: yes,
    search: { tools, validates: external.validates },
    permits: tool => registered.some(item => item.name === tool.id),
    beforeRead: noIO,
  });
  return {
    registered: idsOfSharedTools(registered),
    bound: bound?.tools.map(tool => tool.id),
  };
}
