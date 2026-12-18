import type {
  EvidenceItem,
  EvidenceReference,
  TaskResponderContract,
  TaskResponderInput,
} from '@orot/agent-runtime';
import type { JsonObject } from '@orot/model-runtime';
import type { LocalEvidenceIdentityResolver } from '../aiFeatures/integration/deletionAwareEvidence';
import { isLivePossibilityAttempt } from '../conversationTools/possibilityOriginalReceipt';
import { parseHealthContextScope } from '../healthEvidence/healthContext/scope';
import { composeMixedMedicationPossibility } from './possibilityBoundMedicationNarrative';
import { localClaimKey } from './localEvidenceClaims';
import { unsupportedIntake } from './possibilityIntakeEvidence';
import type { GroundedRagAnswer } from './task';
import { isObject } from './taskHistory';

function isObservation(
  item: EvidenceItem,
  resolve: LocalEvidenceIdentityResolver,
) {
  if (item.sourceKind !== 'personal_record') return false;
  const source = resolve(item);
  const locator = source?.locator;
  if (source?.sourceKind !== 'personal_record' || !isObject(locator))
    return false;
  if (locator.kind === 'local_record')
    return (
      locator.recordId === source.evidenceId &&
      (locator.recordKind === 'symptom_entry' ||
        locator.recordKind === 'health_observation')
    );
  const topic = parseHealthContextScope(locator)?.topic;
  return topic === 'symptoms' || topic === 'measurements';
}

/** The original envelope's citations cannot be rebound here. Rebuild none
 * unless every citation still supports an app-rendered local observation. */
export function recoverObservationOnlyPossibility(
  base: TaskResponderContract<GroundedRagAnswer>,
  value: JsonObject,
  input: TaskResponderInput,
  citations: readonly EvidenceReference[],
  cited: readonly EvidenceItem[],
  resolve: LocalEvidenceIdentityResolver | undefined,
) {
  const bound = new Set(citations.map(localClaimKey));
  if (
    !resolve ||
    !isLivePossibilityAttempt(input.context, input.request) ||
    input.resultPartition ||
    value.completion === 'partial' ||
    'literature' in value ||
    'localClaims' in value ||
    !isObject(value.answer) ||
    bound.size !== citations.length ||
    cited.length !== bound.size ||
    new Set(cited.map(localClaimKey)).size !== bound.size ||
    !cited.every(
      item => bound.has(localClaimKey(item)) && isObservation(item, resolve),
    )
  )
    return;
  const answer = composeMixedMedicationPossibility(cited, resolve, true);
  if (!answer) return;
  // Do not keep provider prose or infer links between the confirmed facts.
  const rebuilt = base.validateResult({ ...value, answer }, input, citations);
  if (
    rebuilt.status === 'valid' &&
    !unsupportedIntake(rebuilt.value.answer, cited, resolve)
  )
    return rebuilt;
}

export function administrativePresence<T>(
  rows: readonly T[],
  isAdministrative: (row: T) => boolean,
) {
  const count = rows.filter(isAdministrative).length;
  return count === 0 ? undefined : count === rows.length ? 'all' : 'some';
}
