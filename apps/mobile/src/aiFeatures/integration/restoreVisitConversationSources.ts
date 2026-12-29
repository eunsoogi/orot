import type { EvidenceReference } from '@orot/agent-runtime';
import type { VisitQuestionConversationSource } from '@orot/domain';
import {
  conversationSourceItem,
  parseConversationLocator,
} from '../../agent/visitQuestions/conversationEvidence';
import {
  readConversationEvidenceSource,
  visitConversationSources,
} from '../../agent/visitQuestions/conversationSources';
import {
  isVisitConversationSource,
  type ConversationArtifactSource,
  type VisitConversationArtifactSource,
} from '../../conversationTools/conversationArtifactSources';
import type { VisitConversationToolSource } from '../../storage/conversationToolVisitSource';
import type { EvidenceSourceReadResult } from './evidenceSourceDocument';
import { referenceOnly } from '../../diseaseHypotheses/resultValidation';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { stableJson } from './evidenceUtils';

/**
 * Re-register and revalidate Visit Questions meal and sent-photo observation
 * sources when restoring a persisted Conversation artifact. Returns false if
 * any cited meal or photo changed, was deleted, or was hidden.
 */
export async function restoreVisitConversationSources(
  sources: readonly ConversationArtifactSource[],
  registry: LocalEvidenceReferenceRegistry,
  mapping: Map<string, EvidenceReference>,
  signal: AbortSignal,
): Promise<boolean> {
  const visitSources = sources.filter(isVisitConversationSource);
  for (const source of visitSources) {
    if (signal.aborted) return false;
    const parsed = parseConversationLocator(source.reference.locator);
    if (!parsed) return false;
    let valid: boolean;
    try {
      valid = await visitConversationSources.validate(parsed);
    } catch {
      return false;
    }
    if (!valid || signal.aborted) return false;
    const item = registry.add({
      reference: source.reference,
      content: conversationSourceItem(parsed).content,
      readSource: readSignal =>
        readConversationEvidenceSource(parsed, readSignal),
      validate: async validateSignal =>
        !validateSignal.aborted &&
        (await visitConversationSources.validate(parsed)),
    });
    mapping.set(stableJson(source.reference), referenceOnly(item));
  }
  return true;
}

/** Open an archived Visit Questions meal or sent-photo observation citation. */
export async function openArchivedVisitConversationSource(
  source: VisitConversationArtifactSource,
  linked: boolean,
  signal: AbortSignal,
): Promise<EvidenceSourceReadResult | undefined> {
  if (linked) return undefined;
  const parsed = parseConversationLocator(source.reference.locator);
  if (!parsed) return undefined;
  return readConversationEvidenceSource(parsed, signal);
}

/**
 * Re-register a persisted Visit period tool source (`visit_tool_meal` or
 * `visit_tool_photo`) as an opaque registry alias without exposing durable IDs.
 * SQLite snapshot reads already proved lineage freshness and tombstone fences;
 * opening the bound reference re-reads the current meal or sent-photo review.
 */
export function restoreVisitToolSource(
  source: VisitConversationToolSource,
  registry: LocalEvidenceReferenceRegistry,
): EvidenceReference {
  const visitSource: VisitQuestionConversationSource =
    source.kind === 'visit_tool_meal'
      ? {
          kind: 'meal_record',
          id: source.id,
          revision: source.revision,
          occurredAt: source.occurredAt,
          label: '',
        }
      : {
          kind: 'conversation_photo',
          id: `${source.replyId}#${source.position}`,
          revision: source.revision,
          occurredAt: source.occurredAt,
          label: '',
          observation: '',
        };
  return registry.add({
    reference: {
      ...source.reference,
      locator: null,
      effectiveTime: source.occurredAt,
      reviewState: 'unknown',
    },
    content: '',
    readSource: readSignal =>
      readConversationEvidenceSource(visitSource, readSignal),
    validate: async validateSignal =>
      !validateSignal.aborted &&
      (await visitConversationSources.validate(visitSource)),
  });
}
