import { readRegistrySource } from './readRegistrySource';
import {
  resolvedReference,
  retainedRecords,
  type RetainedMaterial,
} from './retainedMaterial';
import {
  captureRegistry,
  restoreRegistry,
  type EvidenceRegistrySnapshot,
} from './evidenceRegistrySnapshot';
import { LocalEvidenceIdentifiers } from './evidenceIdentifiers';
import type { EvidenceItem, EvidenceReference } from '@orot/agent-runtime';
import type { EvidenceChunk } from '@orot/rag';
import {
  projectEvidenceSearchChunk,
  type EvidenceSearchChunkOptions,
} from './evidenceSearchChunkProjection';
import { ToolReferenceIndex } from './toolReferenceIndex';
import {
  stable,
  stableEvidenceReference as stableReference,
} from './stableEvidenceReference';
import { resolveConversationToolSource } from './resolveConversationToolSource';
import type { EvidenceSourceReadResult } from './evidenceSourceDocument';
export type {
  EvidenceSourceDocument,
  EvidenceSourceReadResult,
} from './evidenceSourceDocument';
/** 'saved-source' only for the readback of a source link. Reuse as model
 * evidence keeps the strict validator. */
type ReferenceValidator = (
  signal: AbortSignal,
  mode?: 'saved-source',
) => Promise<boolean>;
export type SourceReader = (
  signal: AbortSignal,
  mode?: 'saved-source',
) => Promise<EvidenceSourceReadResult>;
export interface RegistryEntry {
  readonly alias: EvidenceReference;
  readonly original: EvidenceReference;
  readonly validate: ReferenceValidator;
  readonly readSource: SourceReader;
  /** Opens the target as it is now for the person who tapped the link. No
   * model, tool or capture read uses it, and a change never refuses it. */
  readonly openSaved?: SourceReader;
  readonly retained?: RetainedMaterial;
  /** Opens only while the saved answer that cites it is current. */
  readonly boundToParent?: true;
  readonly retainExactRecordsOnRead?: true;
}
interface ReferenceRegistration {
  readonly reference: EvidenceReference;
  readonly validate: ReferenceValidator;
  readonly readSource: SourceReader;
  readonly openSaved?: SourceReader;
  readonly retained?: RetainedMaterial;
  /** Opens only while the saved answer that cites it is current. */
  readonly boundToParent?: true;
  readonly retainExactRecordsOnRead?: true;
}
/** Keeps raw local identifiers behind a turn-local citation that opens its own source. */
export class LocalEvidenceReferenceRegistry {
  private nextAlias = 0;
  private readonly searchChunks = new WeakMap<EvidenceChunk, EvidenceChunk>();
  private readonly entries = new Map<string, RegistryEntry>();
  readonly toolReferences = new ToolReferenceIndex();
  private identifiers = new LocalEvidenceIdentifiers();
  /** Protected-storage snapshot only; no closures, provider payloads or network operations. */
  snapshot(): EvidenceRegistrySnapshot {
    return captureRegistry(
      this.entries,
      this.identifiers.snapshot(),
      this.nextAlias,
    );
  }
  /** Caller supplies freshly validated readers; restoration never reads or searches sources. */
  static restore(
    snapshot: EvidenceRegistrySnapshot,
    fresh: LocalEvidenceReferenceRegistry,
  ) {
    const restored = new LocalEvidenceReferenceRegistry();
    const plan = restoreRegistry(snapshot, fresh.entries);
    restored.identifiers = plan.identifiers;
    restored.nextAlias = snapshot.nextAlias;
    for (const [reference, entry] of plan.entries) {
      restored.entries.set(stableReference(reference), entry);
      restored.toolReferences.add(reference);
    }
    return restored;
  }
  /** Resolves a provider scope locally before any database candidates are selected. */
  localSourceIds(aliases: readonly string[]): readonly string[] {
    return this.identifiers.localSources(aliases);
  }
  registerSensitiveIdentifier(value: string): string {
    return this.identifiers.register(value);
  }
  add(input: ReferenceRegistration & { readonly content: string }) {
    const reference = this.addReference(input);
    const item: EvidenceItem = {
      ...reference,
      content: this.redactText(input.content),
    };
    return item;
  }
  /** Issue a citation without any text, for a caller that never passes the
   * record to a model or a search index. */
  addReference(input: ReferenceRegistration): EvidenceReference {
    this.registerSensitiveIdentifier(input.reference.sourceId);
    this.registerSensitiveIdentifier(input.reference.evidenceId);
    const alias = ++this.nextAlias;
    const token = `e${alias}`;
    // A supplemental search retains source scope even when it registers another row from that source.
    const sourceAlias = this.identifiers.sourceAlias(
      input.reference.sourceId,
      `s${alias}`,
    );
    const reference: EvidenceReference = {
      ...input.reference,
      sourceId: sourceAlias,
      sourceRevision: `sr${alias}`,
      evidenceId: token,
      evidenceRevision: `er${alias}`,
      locator: { kind: 'local-evidence', token },
    };
    this.entries.set(stable(reference), {
      alias: reference,
      original: { ...input.reference },
      validate: input.validate,
      readSource: input.readSource,
      ...(input.openSaved && { openSaved: input.openSaved }),
      ...(input.retained && { retained: input.retained }),
      ...(input.retainExactRecordsOnRead && { retainExactRecordsOnRead: true }),
      ...(input.boundToParent && { boundToParent: true as const }),
    });
    this.toolReferences.add(reference);
    return reference;
  }
  redactText(value: string): string {
    return this.identifiers.redact(value);
  }
  /** One synchronous admission owns the item and its matching redacted index
   * text. The index keeps the stored form of an item that a model reads in words. */
  addSearchPair(
    {
      indexText,
      ...input
    }: Parameters<LocalEvidenceReferenceRegistry['add']>[0] & {
      readonly indexText?: string;
    },
    ...options: EvidenceSearchChunkOptions
  ) {
    const item = this.add(input);
    const text =
      indexText === undefined ? item.content : this.redactText(indexText);
    return { item, chunk: this.buildSearchChunk(item, text, options) };
  }
  toSearchChunk(
    item: EvidenceItem,
    text: string,
    ...options: EvidenceSearchChunkOptions
  ): EvidenceChunk {
    return this.buildSearchChunk(item, this.redactText(text), options);
  }
  private buildSearchChunk(
    item: EvidenceItem,
    safeText: string,
    options: EvidenceSearchChunkOptions,
  ) {
    const original = this.resolve(item);
    if (!original) throw new Error('Search evidence must be registered.');
    const { chunk, local } = projectEvidenceSearchChunk(
      item,
      original,
      safeText,
      options,
    );
    this.searchChunks.set(chunk, local);
    return chunk;
  }
  /** Only the local encrypted index receives storage identities; provider references stay opaque. */
  localSearchChunk(chunk: EvidenceChunk): EvidenceChunk {
    const local = this.searchChunks.get(chunk);
    if (!local)
      throw new Error('Search chunk is outside the current registry.');
    return local;
  }
  resolve(reference: EvidenceReference): EvidenceReference | undefined {
    const entry = this.entries.get(stableReference(reference));
    return entry && resolvedReference(entry.original, entry.retained);
  }
  /** What an answer keeps of this source when it is saved. */
  retained(reference: EvidenceReference): RetainedMaterial | undefined {
    return this.entries.get(stableReference(reference))?.retained;
  }
  boundToParent(reference: EvidenceReference) {
    return !!this.entries.get(stableReference(reference))?.boundToParent;
  }
  /** Rehydrate a live projected alias before validating its durable source. */
  resolveToolReference(
    reference: import('@orot/agent-runtime').ToolSourceReference,
  ) {
    return this.toolReferences.find(reference);
  }
  /** Resolve only after rechecking the saved call and research source at click time. */
  async resolveToolSource(
    reference: import('@orot/agent-runtime').ToolSourceReference,
    signal: AbortSignal,
    scope?: import('./toolReferenceIndex').ToolCallScope,
  ) {
    return resolveConversationToolSource(this, reference, signal, scope);
  }
  /** Only a display caller can opt into a saved source. Normal reads keep the
   * live proof. */
  async readSource(
    reference: EvidenceReference,
    signal: AbortSignal,
    scope?: 'saved-source',
  ): Promise<EvidenceSourceReadResult> {
    const key = stableReference(reference);
    const entry = this.entries.get(key);
    const result = await readRegistrySource(entry, signal, scope);
    // A deferred saved citation binds its exact local inputs only after a
    // successful strict read. Display never grants that retention binding.
    if (
      !scope &&
      !signal.aborted &&
      entry?.retainExactRecordsOnRead &&
      !entry.retained &&
      this.entries.get(key) === entry &&
      result.status === 'available' &&
      result.document.sourceKind === 'personal_record'
    )
      this.entries.set(key, {
        ...entry,
        retained: retainedRecords(result.document.records),
      });
    return result;
  }
}
