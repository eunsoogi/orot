import type {
  ConversationToolEvent,
  ToolSourceReference,
} from '@orot/agent-runtime';
import type { SqlExecutor } from '@orot/storage';
import { visitConversationToolId } from '../agent/visitQuestions/conversationEvidenceTool';
import type { VisitConversationArtifactSource } from '../conversationTools/conversationArtifactSources';
import { assertConversationSourcesNotRemoved } from './conversationArtifactDependencies';
import { assertVisitConversationSourceCurrent } from './visitConversationArtifactFreshness';

const PHOTO_REPLY_ID = /^photo-reply:[0-9a-f]{32}$/u;

/** Durable identity for a Visit Questions meal or sent-photo tool event; never stores text, labels, or image bytes. */
export type VisitConversationToolSource =
  | {
      readonly kind: 'visit_tool_meal';
      readonly reference: ToolSourceReference;
      readonly id: string;
      readonly revision: string;
      readonly occurredAt: string;
    }
  | {
      readonly kind: 'visit_tool_photo';
      readonly reference: ToolSourceReference;
      readonly replyId: string;
      readonly position: 1 | 2 | 3;
      readonly revision: 'sent-jpeg-v1';
      readonly occurredAt: string;
    };

export function isVisitToolSource(
  value: unknown,
): value is VisitConversationToolSource {
  return Boolean(
    value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    ((value as { kind?: unknown }).kind === 'visit_tool_meal' ||
      (value as { kind?: unknown }).kind === 'visit_tool_photo'),
  );
}

function validReference(value: unknown): value is ToolSourceReference {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const ref = value as Record<string, unknown>;
  return (
    ref.sourceKind === 'personal_record' &&
    ['sourceId', 'sourceRevision', 'evidenceId', 'evidenceRevision'].every(
      key => typeof ref[key] === 'string' && (ref[key] as string).length > 0,
    )
  );
}

/** Decode and bound a Visit period tool source. Rejected for any tool other than `local-conversation-period`. */
export function decodeVisitToolSource(
  value: unknown,
  event: ConversationToolEvent,
): VisitConversationToolSource | null {
  if (event.toolName !== visitConversationToolId || !isVisitToolSource(value))
    return null;
  const item = value as unknown as Record<string, unknown>;
  if (!validReference(item.reference)) return null;
  const ref = item.reference;
  if (
    typeof item.occurredAt !== 'string' ||
    !Number.isFinite(Date.parse(item.occurredAt))
  )
    return null;
  if (item.kind === 'visit_tool_meal') {
    if (
      Object.keys(item).sort().join(',') !==
        'id,kind,occurredAt,reference,revision' ||
      typeof item.id !== 'string' ||
      !item.id ||
      typeof item.revision !== 'string' ||
      !item.revision ||
      ref.sourceId !== `meal_record:${item.id}` ||
      ref.evidenceId !== ref.sourceId ||
      ref.sourceRevision !== item.revision
    )
      return null;
    return {
      kind: 'visit_tool_meal',
      reference: {
        sourceKind: 'personal_record',
        sourceId: ref.sourceId,
        sourceRevision: ref.sourceRevision,
        evidenceId: ref.evidenceId,
        evidenceRevision: ref.evidenceRevision,
      },
      id: item.id,
      revision: item.revision,
      occurredAt: item.occurredAt,
    };
  }
  const position = item.position;
  if (
    Object.keys(item).sort().join(',') !==
      'kind,occurredAt,position,reference,replyId,revision' ||
    typeof item.replyId !== 'string' ||
    !PHOTO_REPLY_ID.test(item.replyId) ||
    (position !== 1 && position !== 2 && position !== 3) ||
    item.revision !== 'sent-jpeg-v1' ||
    ref.sourceId !== `conversation_photo:${item.replyId}#${position}` ||
    ref.evidenceId !== ref.sourceId ||
    ref.sourceRevision !== 'sent-jpeg-v1'
  )
    return null;
  return {
    kind: 'visit_tool_photo',
    reference: {
      sourceKind: 'personal_record',
      sourceId: ref.sourceId,
      sourceRevision: ref.sourceRevision,
      evidenceId: ref.evidenceId,
      evidenceRevision: ref.evidenceRevision,
    },
    replyId: item.replyId,
    position,
    revision: 'sent-jpeg-v1',
    occurredAt: item.occurredAt,
  };
}

/** Validate a Visit period tool source and its logical-deletion fence in the owning SQLite transaction. */
export async function assertVisitToolSourceCurrent(
  tx: SqlExecutor,
  source: VisitConversationToolSource,
): Promise<void> {
  const placeholder = {
    ...source.reference,
    locator: null,
    effectiveTime: null,
    reviewState: 'unknown' as const,
  };
  const visitSource: VisitConversationArtifactSource =
    source.kind === 'visit_tool_meal'
      ? {
          kind: 'visit_meal_record',
          reference: placeholder,
          id: source.id,
          revision: source.revision,
          occurredAt: source.occurredAt,
        }
      : {
          kind: 'visit_conversation_photo',
          reference: placeholder,
          replyId: source.replyId,
          position: source.position,
          revision: source.revision,
          occurredAt: source.occurredAt,
        };
  await assertConversationSourcesNotRemoved(tx, { sources: [visitSource] });
  await assertVisitConversationSourceCurrent(tx, visitSource);
}

/** Index keys for `conversation_tool_dependencies` matching Visit conversation source triggers. */
export function visitToolSourceRecords(
  source: VisitConversationToolSource,
): [string, string][] {
  return [
    ['identity', source.reference.sourceId],
    ['identity', source.reference.evidenceId],
    source.kind === 'visit_tool_meal'
      ? ['visit_meal_record', source.id]
      : ['visit_conversation_photo', source.replyId],
  ];
}
