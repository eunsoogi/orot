import type { EvidenceReference } from '@orot/agent-runtime';
import type { LocalEvidenceReferenceRegistry } from '../aiFeatures/integration/evidenceRegistry';
import type { ConversationAttachedFile } from './conversationAttachedFile';
import type { RagConversationObserver } from './conversationObserver';

type Attachment = NonNullable<RagConversationObserver['selectedLocalFile']>;
type Citation = {
  readonly isPdf: boolean;
  readonly name?: string;
  readonly current: () => boolean;
  readonly subscribe: Attachment['route']['subscribe'];
  /** Resolves empty when the file has no text that can be shown. */
  readonly open: (
    signal: AbortSignal,
    viewCurrent: () => boolean,
  ) => Promise<Attachment['sections'] | undefined>;
};

// No attachment sections, IDs or opener are enumerable in outcomes or messages.
const pending = new WeakMap<object, Citation>();
const visible = new WeakMap<object, Citation>();
const saved = new WeakMap<ConversationAttachedFile, Citation>();

type Reply = {
  readonly role?: string;
  readonly attachedFile?: ConversationAttachedFile;
};

/** Every reference must be this exact attachment in the turn's own registry. */
export function citesOnlyLocalFile(
  references: readonly EvidenceReference[],
  registry: Pick<LocalEvidenceReferenceRegistry, 'resolve'>,
  file: Pick<Attachment, 'sourceId' | 'contentHash'>,
) {
  return (
    references.length > 0 &&
    references.every(reference => {
      const original = registry.resolve(reference);
      return (
        original?.sourceKind === 'personal_record' &&
        original.sourceId === file.sourceId &&
        original.evidenceId === file.sourceId &&
        original.sourceRevision === file.contentHash &&
        original.evidenceRevision === file.contentHash &&
        original.reviewState === 'unreviewed' &&
        original.effectiveTime === null &&
        (original.locator as { kind?: unknown } | null)?.kind ===
          'attached-local-document'
      );
    })
  );
}

/** Admit only references cited by the validated answer and resolved by this
 * turn's actual registry. A single document citation does not claim the model
 * attributed any individual statement to one of its pages. */
export function attachLocalFileCitation(input: {
  readonly outcome: object;
  readonly references: readonly EvidenceReference[];
  readonly registry: Pick<LocalEvidenceReferenceRegistry, 'resolve'>;
  readonly file: Attachment;
}) {
  const { outcome, references, registry, file } = input;
  const { route } = file;
  const protectedCurrent = file.citationProtection;
  if (
    !protectedCurrent ||
    !route.current() ||
    !citesOnlyLocalFile(references, registry, file)
  )
    return;
  const sections = file.sections;
  pending.set(outcome, {
    isPdf: file.mediaType === 'application/pdf',
    current: route.current,
    subscribe: route.subscribe,
    async open(signal, viewCurrent) {
      const current = () => !signal.aborted && viewCurrent() && route.current();
      return current() && (await protectedCurrent(current)) && current()
        ? sections
        : undefined;
    },
  });
}

/** Transfer exactly once to the current reply, never to a copy of it. A saved
 * reply is known by its own file metadata, which later row updates carry on. */
export function moveLocalFileCitation(outcome: object, reply: Reply) {
  const citation = pending.get(outcome);
  if (!citation) return;
  pending.delete(outcome);
  const file = reply.attachedFile;
  visible.set(
    file ?? reply,
    file ? { ...citation, name: file.name } : citation,
  );
}

/** Whether the text of this exact file is still in memory. */
export function opensLocalFileText(file: ConversationAttachedFile) {
  return visible.has(file);
}

/** A saved reply keeps its source after the file's text is gone. It opens with
 * nothing to show, for every model. */
function savedFileCitation(file: ConversationAttachedFile) {
  let citation = saved.get(file);
  if (!citation) {
    citation = {
      isPdf: file.mediaType === 'application/pdf',
      name: file.name,
      current: () => true,
      subscribe: () => () => {},
      open: async () => [],
    };
    saved.set(file, citation);
  }
  return citation;
}

export function localFileCitationFor(reply: Reply) {
  const file = reply.attachedFile;
  if (!file) return visible.get(reply);
  if (reply.role !== 'assistant' || !file.cited) return undefined;
  return visible.get(file) ?? savedFileCitation(file);
}
