import {
  withAnswerNotice,
  type AnswerNotice,
} from '../ragConversation/answerNotices';
import type { EvidenceReference } from '@orot/agent-runtime';
import {
  fingerprint,
  stableJson,
} from '../aiFeatures/integration/evidenceUtils';
import type { ConversationArtifact } from '../storage/conversationArtifactTypes';
import { readPossibilityOriginal } from './possibilityOriginalReceipt';
import { isConversationPhotoSource } from './conversationArtifactSources';
import { stableEvidenceReference } from '../aiFeatures/integration/stableEvidenceReference';

const verifiedAtFinalResponse = Symbol('possibility-final-source-proof');
const capturedForSave = Symbol('possibility-captured-source-proof');

/** The proof reads only these answer fields, independent of the presenting channel. */
type Answer = Readonly<{
  status: 'answer';
  answer: string;
  citations: readonly EvidenceReference[];
  completion?: 'partial';
}>;
type FinalProof = Readonly<{ answer: string; final: string }>;
const finalProof = (outcome: Answer) =>
  (outcome as Answer & { [verifiedAtFinalResponse]?: FinalProof })[
    verifiedAtFinalResponse
  ];
export type StoredPossibilityConsultedSources = Readonly<{
  version: 1;
  revision: string;
}>;

function exactPersonalReferences(references: readonly EvidenceReference[]) {
  const keys = references.map(stableEvidenceReference);
  return references.length > 0 &&
    keys.length === new Set(keys).size &&
    references.every(reference => reference.sourceKind === 'personal_record')
    ? stableJson(keys.sort())
    : undefined;
}

/** The app calls this only after binding what the exact final response request
 * was supplied from actual current tool reads. Provider JSON and search pools
 * never carry this in-memory proof. This does not bind individual claims. */
export function markPossibilityConsultedOutcome<T extends Answer>(
  outcome: T,
  finalReceiptedReferences: readonly EvidenceReference[],
): T {
  const final = exactPersonalReferences(finalReceiptedReferences);
  if (
    outcome.completion ||
    !final ||
    final !== exactPersonalReferences(outcome.citations)
  )
    return outcome;
  const marked = {
    ...outcome,
    [verifiedAtFinalResponse]: { answer: outcome.answer, final },
  };
  return marked;
}

/** Only the stock app-notice path may add its exact suffix after validation.
 * This copy never binds the notice or arbitrary changed report content to sources. */
export function preserveConsultedSourcesForAppNotice<T extends Answer>(
  original: Answer,
  annotated: T,
  notice: AnswerNotice,
): T {
  const proof = finalProof(original);
  return proof &&
    proof.answer === original.answer &&
    proof.final === exactPersonalReferences(original.citations) &&
    annotated.answer === withAnswerNotice(original.answer, notice)
    ? markPossibilityConsultedOutcome(annotated, original.citations)
    : annotated;
}

/** After the normal archive capture maps all aliases, carry only the complete
 * matched citation list to the exact owner who will materialize the saved row. */
export function retainPossibilityConsultedSourceProof<T extends object>(
  value: T,
  outcome: Answer,
  captured: readonly EvidenceReference[],
): T {
  const proof = finalProof(outcome);
  const references = exactPersonalReferences(captured);
  if (
    !proof ||
    proof.answer !== outcome.answer ||
    proof.final !== exactPersonalReferences(outcome.citations) ||
    captured.length !== outcome.citations.length ||
    !references
  )
    return value;
  return { ...value, [capturedForSave]: { answer: proof.answer, references } };
}

/** Bind the label to the protected row and each exact existing citation member.
 * The fingerprint detects a mismatched snapshot; the archive lease, not this
 * presentation receipt, authorizes reading the saved report and its sources. */
function savedRevision(row: ConversationArtifact, sessionVersion: number) {
  const original = readPossibilityOriginal(row.possibilityOriginal, row.answer);
  const references = row.citations ?? [];
  if (
    row.entryIntent !== 'possibilities' ||
    row.status !== 'complete' ||
    !original ||
    !exactPersonalReferences(references)
  )
    return;
  const members = [];
  for (const reference of references) {
    const matches = row.sources.filter(
      source => stableJson(source.reference) === stableJson(reference),
    );
    const member = matches[0];
    if (matches.length !== 1 || !member || isConversationPhotoSource(member))
      return;
    members.push(member);
  }
  return fingerprint([
    1,
    row.id,
    row.sessionId,
    sessionVersion,
    row.createdAt,
    original.revision,
    members,
  ]);
}

/** Materialization has the real turn identity. This receipt cannot be carried
 * to a lookalike row or used to grant access to a new or replaced source. */
export function storePossibilityConsultedSources(
  candidate: object,
  row: ConversationArtifact,
  sessionVersion: number,
): StoredPossibilityConsultedSources | undefined {
  const proof = (
    candidate as {
      [capturedForSave]?: { answer: string; references: string };
    }
  )[capturedForSave];
  if (
    !proof ||
    proof.answer !== row.answer ||
    proof.references !== exactPersonalReferences(row.citations ?? [])
  )
    return;
  const revision = savedRevision(row, sessionVersion);
  return revision ? { version: 1, revision } : undefined;
}

/** An absent or damaged optional label never prevents reading a legacy body.
 * A valid label does not grant a source capability; the existing opener still
 * rechecks the exact protected row, citation ordinal and underlying source. */
export function hasPossibilitySourceReceipt(
  row: ConversationArtifact,
  sessionVersion: number,
): boolean {
  const receipt = row.possibilityConsultedSources;
  return Boolean(
    receipt &&
    receipt.version === 1 &&
    typeof receipt.revision === 'string' &&
    Object.keys(receipt).length === 2 &&
    receipt.revision === savedRevision(row, sessionVersion),
  );
}
