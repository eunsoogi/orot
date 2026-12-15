import {
  liveConversationToolPolicy,
  searchGatedLiveConversationTools,
  type LiveConversationToolId,
} from '../../voiceConversation/liveConversationToolPolicy';
import { liveCommonCatalog } from '../../voiceConversation/liveConversationReadCatalog';

/** Purpose groups shown in Settings, in display order. */
export const conversationToolCatalogGroups = [
  'health',
  'records',
  'memory',
  'saved',
  'search',
  'save',
] as const;
export type ConversationToolCatalogGroup =
  (typeof conversationToolCatalogGroups)[number];

/** Whether a route can call a tool. These are registration facts, not a
 * permission check: consent, scope and confirmation still apply per request. */
export type ConversationToolRouteState =
  | 'available'
  | 'with-search-consent'
  /** Not registered on Live; it needs the typed composer or a text model. */
  | 'text-only'
  /** Not registered on Live until a finalized Live request owner exists. */
  | 'pending';

/** Display copy and purpose for each canonical tool. The key names only
 * localized copy; the tool set itself comes from the policy and registration
 * below, and `satisfies` makes a new canonical tool fail to compile here
 * until it has honest copy. */
const presentation = {
  'local-health-context': ['health', 'health'],
  'local-personal-records': ['records', 'records'],
  'local-reviewed-memory': ['memory', 'memory'],
  'local-medical-documents': ['records', 'documents'],
  'local-generated-artifacts': ['saved', 'summaries'],
  'local-conversation-artifacts': ['saved', 'conversations'],
  'local-research-artifacts': ['saved', 'research'],
  'artifact-personal-source': ['records', 'recordSource'],
  'artifact-reviewed-memory-source': ['memory', 'memorySource'],
  'local-saved-recording-transcript': ['records', 'recordingTranscript'],
  'local-typed-heart-rate': ['health', 'heartRate'],
  'public-web-search': ['search', 'web'],
  'europe-pmc-publication-search': ['search', 'literature'],
  'save-ordinary-conversation-memory': ['save', 'ordinaryMemory'],
  'save-past-health-history': ['save', 'statedMemory'],
  'remember-prior-user-statement': ['save', 'priorStatement'],
  'remember-current-user-statement': ['save', 'currentStatement'],
  'remember-conversation-answer': ['save', 'answer'],
  'remember-daily-report': ['save', 'dailyReport'],
  'remember-possibilities-report': ['save', 'possibilities'],
  'remember-health-summary': ['save', 'healthSummary'],
} as const satisfies Record<
  LiveConversationToolId,
  readonly [ConversationToolCatalogGroup, string]
>;

export type ConversationToolCopyKey =
  (typeof presentation)[LiveConversationToolId][1];

export interface ConversationToolCatalogEntry {
  /** Canonical ID for keys and tests only; the screen never renders it. */
  readonly id: LiveConversationToolId;
  readonly copyKey: ConversationToolCopyKey;
  readonly kind: 'read' | 'action';
  readonly text: ConversationToolRouteState;
  readonly live: ConversationToolRouteState;
}

export interface ConversationToolCatalog {
  readonly groups: readonly {
    readonly group: ConversationToolCatalogGroup;
    readonly tools: readonly ConversationToolCatalogEntry[];
  }[];
  /** Tools that Live does not register, counted from the rows above. */
  readonly liveUnavailable: number;
  /** The subset of `liveUnavailable` whose Live owner is still being built;
   * only these may be described as coming to Live. */
  readonly livePending: number;
}

const searchGated = new Set<string>(searchGatedLiveConversationTools);

/**
 * Projects the read-only Settings catalog from the canonical Conversation
 * tool policy (#1131), whose tests pin it to the text tool builders and to
 * the Live registration. Live availability is read from the widest catalog
 * the app can register (`common-tools-v5`), so a tool the Live manifest does
 * not carry is never shown as available there, whatever the policy says.
 * Internal IDs, schemas and provider details stay out of the result.
 */
export function conversationToolCatalog(
  liveRegistered: readonly string[] = liveCommonCatalog(
    'common-tools-v5',
  ).manifest.tools.map(tool => tool.name),
): ConversationToolCatalog {
  const live = new Set(liveRegistered);
  const entries = (
    Object.entries(liveConversationToolPolicy) as [
      LiveConversationToolId,
      (typeof liveConversationToolPolicy)[LiveConversationToolId],
    ][]
  ).map(([id, policy]) => {
    const [group, copyKey] = presentation[id];
    const gated = searchGated.has(id);
    const liveState: ConversationToolRouteState = !live.has(id)
      ? policy.live === 'write-action-pending'
        ? 'pending'
        : 'text-only'
      : gated
        ? 'with-search-consent'
        : 'available';
    return {
      group,
      entry: {
        id,
        copyKey,
        kind: policy.kind,
        // Text Conversation asks the same Conversation-tab consent first.
        text: gated ? 'with-search-consent' : 'available',
        live: liveState,
      } satisfies ConversationToolCatalogEntry,
    };
  });
  return {
    groups: conversationToolCatalogGroups
      .map(group => ({
        group,
        tools: entries
          .filter(item => item.group === group)
          .map(item => item.entry),
      }))
      .filter(item => item.tools.length > 0),
    liveUnavailable: entries.filter(
      ({ entry }) => entry.live === 'pending' || entry.live === 'text-only',
    ).length,
    livePending: entries.filter(({ entry }) => entry.live === 'pending').length,
  };
}
