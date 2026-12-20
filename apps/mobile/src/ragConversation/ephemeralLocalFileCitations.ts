import type { EvidenceReference } from '@orot/agent-runtime';
import type { LocalEvidenceReferenceRegistry } from '../aiFeatures/integration/evidenceRegistry';
import type { RagConversationObserver } from './conversationObserver';

type Attachment = NonNullable<RagConversationObserver['selectedLocalFile']>;
type ModelWitness = {
  isCurrent(): boolean;
  subscribe(listener: () => void): () => void;
};
type Citation = {
  readonly isPdf: boolean;
  readonly current: () => boolean;
  readonly subscribe: ModelWitness['subscribe'];
  readonly open: (
    signal: AbortSignal,
    viewCurrent: () => boolean,
  ) => Promise<Attachment['sections'] | undefined>;
};

// No attachment sections, IDs or opener are enumerable in outcomes or messages.
const pending = new WeakMap<object, Citation>();
const visible = new WeakMap<object, Citation>();

/** Admit only references cited by the validated answer and resolved by this
 * turn's actual registry. A single document citation does not claim the model
 * attributed any individual statement to one of its pages. */
export function attachLocalFileCitation(input: {
  readonly outcome: object;
  readonly references: readonly EvidenceReference[];
  readonly registry: Pick<LocalEvidenceReferenceRegistry, 'resolve'>;
  readonly file: Attachment;
  readonly model?: ModelWitness;
}) {
  const { outcome, references, registry, file, model } = input;
  const protectedCurrent = file.citationProtection;
  if (!protectedCurrent || !model?.isCurrent() || references.length === 0)
    return;
  const exact = references.every(reference => {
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
  });
  if (!exact) return;
  const sections = file.sections;
  pending.set(outcome, {
    isPdf: sections.some(section => section.pageNumber !== undefined),
    current: model.isCurrent,
    subscribe: model.subscribe,
    async open(signal, viewCurrent) {
      const current = () =>
        !signal.aborted && viewCurrent() && model.isCurrent();
      return current() && (await protectedCurrent(current)) && current()
        ? sections
        : undefined;
    },
  });
}

/** Transfer exactly once to the current display-only message, never a copy. */
export function moveLocalFileCitation(outcome: object, reply: object) {
  const citation = pending.get(outcome);
  if (!citation) return;
  pending.delete(outcome);
  visible.set(reply, citation);
}

export function localFileCitationFor(reply: object) {
  return visible.get(reply);
}
