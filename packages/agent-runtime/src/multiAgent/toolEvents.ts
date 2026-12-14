import type { EvidenceSourceKind, EvidenceReference } from './evidenceContracts';

export type ConversationToolStatus =
  'started' | 'completed' | 'failed' | 'cancelled' | 'interrupted';
export type ToolSourceReference = Pick<
  EvidenceReference,
  'sourceKind' | 'sourceId' | 'sourceRevision' | 'evidenceId' | 'evidenceRevision'
>;

/** Public display contract v1 has no free-form input/output or reasoning fields. */
export interface ConversationToolEvent {
  readonly version: 1;
  readonly operationRunId: string;
  readonly callId: string;
  readonly toolName: string;
  readonly order: number;
  readonly status: ConversationToolStatus;
  readonly inputSummary: { readonly sourceKind: EvidenceSourceKind };
  readonly resultSummary?: { readonly referenceCount: number };
  readonly sources: readonly ToolSourceReference[];
}

const kinds: readonly string[] = [
  'personal_record',
  'reviewed_memory',
  'generated_artifact',
  'external_medical',
];
const statuses: readonly string[] = ['started', 'completed', 'failed', 'cancelled', 'interrupted'];
const identity = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 200;

// HealthKit medication concept identifiers are opaque keyed-archive bytes
// encoded as standard Base64. The stock record ID adds this exact namespace.
const medicationDefinitionPrefix = 'healthkit-medication:';
const base64Alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
// Padding must leave zero unused bits, so the same bytes have just one identity.
const encodedConcept =
  /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/][AQgw]==|[A-Za-z0-9+/]{2}[AEIMQUYcgkosw048]=)?$(?![\s\S])/u;

function hasKeyedArchiveEnvelope(encoded: string): boolean {
  if (!encoded.startsWith('YnBsaXN0MD') || !encodedConcept.test(encoded)) return false;
  // Use only bounded binary inspection on RN and host, never unarchive provider input.
  let bytes = '';
  for (let offset = 0; offset < encoded.length; offset += 4) {
    const a = base64Alphabet.indexOf(encoded[offset]);
    const b = base64Alphabet.indexOf(encoded[offset + 1]);
    const c = base64Alphabet.indexOf(encoded[offset + 2]);
    const d = base64Alphabet.indexOf(encoded[offset + 3]);
    bytes += String.fromCharCode(a * 4 + Math.floor(b / 16));
    if (c >= 0) bytes += String.fromCharCode((b % 16) * 16 + Math.floor(c / 4));
    if (d >= 0) bytes += String.fromCharCode((c % 4) * 64 + d);
  }
  // These markers restrict the format; the guarded resolver still proves source ownership.
  return (
    bytes.startsWith('bplist00') &&
    ['$archiver', 'NSKeyedArchiver', '$objects', '$top', '$version'].every((key) =>
      bytes.includes(key),
    )
  );
}
function retainedMedicationIdentity(source: ToolSourceReference): boolean {
  return (
    source.sourceKind === 'personal_record' &&
    typeof source.sourceId === 'string' &&
    source.sourceId.length > 0 &&
    source.sourceId.length <= 4096 &&
    source.sourceId.length % 4 === 0 &&
    source.evidenceId === medicationDefinitionPrefix + source.sourceId &&
    hasKeyedArchiveEnvelope(source.sourceId)
  );
}

/** Project supplied objects so extra provider content cannot enter storage. */
export function projectConversationToolEvent(value: unknown): ConversationToolEvent | null {
  const result = inspectConversationToolEvent(value);
  return typeof result === 'string' ? null : result;
}

/** Return only a closed rejection code, never the provider value or source position. */
export function inspectConversationToolEvent(
  value: unknown,
):
  | ConversationToolEvent
  | 'projection'
  | 'source_kind'
  | 'source_id'
  | 'source_revision'
  | 'evidence_id'
  | 'evidence_revision' {
  if (!value || typeof value !== 'object') return 'projection';
  const e = value as ConversationToolEvent;
  if (
    e.version !== 1 ||
    !identity(e.operationRunId) ||
    !identity(e.callId) ||
    !identity(e.toolName) ||
    !Number.isSafeInteger(e.order) ||
    e.order < 0 ||
    !statuses.includes(e.status) ||
    !kinds.includes(e.inputSummary?.sourceKind) ||
    !Array.isArray(e.sources) ||
    e.sources.length > 100 ||
    (e.resultSummary !== undefined &&
      (!Number.isSafeInteger(e.resultSummary.referenceCount) || e.resultSummary.referenceCount < 0))
  )
    return 'projection';
  const sources: ToolSourceReference[] = [];
  for (const source of e.sources) {
    if (!source || !kinds.includes(source.sourceKind)) return 'source_kind';
    if (!identity(source.sourceRevision)) return 'source_revision';
    if (!identity(source.evidenceRevision)) return 'evidence_revision';
    if (
      !(identity(source.sourceId) && identity(source.evidenceId)) &&
      !retainedMedicationIdentity(source)
    )
      return !identity(source.sourceId) ? 'source_id' : 'evidence_id';
    sources.push({
      sourceKind: source.sourceKind,
      sourceId: source.sourceId,
      sourceRevision: source.sourceRevision,
      evidenceId: source.evidenceId,
      evidenceRevision: source.evidenceRevision,
    });
  }
  return {
    version: 1,
    operationRunId: e.operationRunId,
    callId: e.callId,
    toolName: e.toolName,
    order: e.order,
    status: e.status,
    inputSummary: { sourceKind: e.inputSummary.sourceKind },
    ...(e.resultSummary
      ? { resultSummary: { referenceCount: e.resultSummary.referenceCount } }
      : {}),
    sources,
  };
}

function requireProjectedEvent(incoming: ConversationToolEvent) {
  const event = projectConversationToolEvent(incoming);
  if (!event) throw new Error('Invalid conversation tool event.');
  return event;
}

function compareToolEvents(a: ConversationToolEvent, b: ConversationToolEvent) {
  return (
    a.operationRunId.localeCompare(b.operationRunId) ||
    a.order - b.order ||
    a.callId.localeCompare(b.callId)
  );
}

/** A delayed start cannot reopen a terminal call; first terminal result wins conflicting replay. */
function keepsPrior(prior: ConversationToolEvent, event: ConversationToolEvent) {
  if (
    prior.toolName !== event.toolName ||
    prior.order !== event.order ||
    prior.inputSummary.sourceKind !== event.inputSummary.sourceKind
  )
    throw new Error('Tool call identity changed.');
  return prior.status !== 'started' || event.status === 'started';
}

export function mergeConversationToolEvents(
  existing: readonly ConversationToolEvent[],
  incoming: ConversationToolEvent,
): readonly ConversationToolEvent[] {
  const event = requireProjectedEvent(incoming);
  const prior = existing.find(
    (e) => e.operationRunId === event.operationRunId && e.callId === event.callId,
  );
  if (prior && keepsPrior(prior, event)) return existing;
  return [...existing.filter((e) => e !== prior), event].sort(compareToolEvents);
}

/** A single materialization keeps replay decisions in arrival order, then sorts once.
 * Replacement moves to the end of its stable sort tie, just as a live merge does. */
export function createConversationToolEventBuffer() {
  const runs = new Map<string, Map<string, ConversationToolEvent>>();
  const ordered = new Set<ConversationToolEvent>();
  return {
    add(incoming: ConversationToolEvent) {
      const event = requireProjectedEvent(incoming);
      const calls = runs.get(event.operationRunId) ?? new Map();
      runs.set(event.operationRunId, calls);
      const prior = calls.get(event.callId);
      if (prior && keepsPrior(prior, event)) return;
      if (prior) ordered.delete(prior);
      calls.set(event.callId, event);
      ordered.add(event);
    },
    sorted(): readonly ConversationToolEvent[] {
      return [...ordered].sort(compareToolEvents);
    },
  };
}
