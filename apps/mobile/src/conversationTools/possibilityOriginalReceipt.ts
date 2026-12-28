import {
  fingerprint,
  stableJson,
} from '../aiFeatures/integration/evidenceUtils';

const fresh = Symbol('fresh-possibility-execution');
const accepted = Symbol('accepted-possibility-creation');
export type PossibilityAttempt = Readonly<{ question: string }>;
type Range = readonly [start: number, end: number];
type Seal = Readonly<{
  attempt: PossibilityAttempt;
  prefix: string;
  /** Omitted when a validated report cannot be issued a stored receipt (e.g. >32 KiB or resumed without a live seal). */
  ranges?: readonly Range[];
  finalCoverage?: boolean;
}>;
export type StoredPossibilityOriginal = Readonly<{
  version: 1;
  revision: string;
  ranges: readonly Range[];
}>;
const maxAnswer = 32_768;

/** Symbol data survives local object spreads but never provider JSON or checkpoint restore. */
export function armPossibilityAttempt(
  context: unknown,
  question: string,
): PossibilityAttempt | undefined {
  if (!context || typeof context !== 'object' || Array.isArray(context)) return;
  const attempt = Object.freeze({ question });
  Object.defineProperty(context, fresh, { value: attempt, enumerable: true });
  return attempt;
}

export function isLivePossibilityAttempt(context: unknown, request: string) {
  return (
    Boolean(context) &&
    typeof context === 'object' &&
    (context as { [fresh]?: PossibilityAttempt })[fresh]?.question === request
  );
}

/** JSON normalizes durable input and deliberately excludes this admission.
 * Only a live, already armed owner may attach it to its normalized in-memory context. */
export function inheritLivePossibilityAttempt(
  original: unknown,
  normalized: unknown,
  request: string,
  signal: AbortSignal,
) {
  if (
    signal.aborted ||
    !original ||
    typeof original !== 'object' ||
    !normalized ||
    typeof normalized !== 'object' ||
    original === normalized
  )
    return;
  const attempt = (original as { [fresh]?: PossibilityAttempt })[fresh];
  if (
    attempt?.question !== request ||
    stableJson(original) !== stableJson(normalized)
  )
    return;
  Object.defineProperty(normalized, fresh, {
    value: attempt,
    enumerable: true,
  });
}

export function acceptPossibilityCreation<T extends object>(
  result: T,
  context: unknown,
  request: string,
  prefix: string,
  ranges: readonly Range[],
): T {
  if (!context || typeof context !== 'object') return result;
  const attempt = (context as { [fresh]?: PossibilityAttempt })[fresh];
  if (!attempt || attempt.question !== request) return result;
  // Oversized reports still carry the validator's report seal so every entry
  // keeps them as a card, while omitting ranges prevents issuing a stored proof.
  return {
    ...result,
    [accepted]: {
      attempt,
      prefix,
      ...(prefix.length <= maxAnswer ? { ranges } : {}),
    } satisfies Seal,
  };
}

/** Re-admit a resumed complete report whose live validator seal was lost across
 * checkpoint serialization, without granting a stored proof. */
export function acceptResumedPossibilityReport<T extends { answer: string }>(
  result: T,
  attempt: PossibilityAttempt,
  prefix: string,
): T {
  return {
    ...result,
    [accepted]: { attempt, prefix } satisfies Seal,
  };
}

export function hasPossibilityCreationSeal(
  outcome: { answer: string },
  question: string,
): boolean {
  const seal = (outcome as { [accepted]?: Seal })[accepted];
  return Boolean(
    seal &&
    seal.attempt.question === question &&
    outcome.answer.startsWith(seal.prefix),
  );
}

export function forwardPossibilityCreation<T extends object>(
  result: T,
  validated: object,
  attempt: PossibilityAttempt | undefined,
  finalCoverage: boolean,
): T {
  const seal = (validated as { [accepted]?: Seal })[accepted];
  return seal && seal.attempt === attempt
    ? { ...result, [accepted]: { ...seal, finalCoverage } }
    : result;
}

function validSectionCount(count: number, allowSourceReport: boolean) {
  return count === 5 || (allowSourceReport && count >= 1 && count <= 3);
}

export function storePossibilityOriginal(
  outcome: { answer: string },
  question: string,
  requireFinalCoverage = false,
  allowSourceReport = false,
): StoredPossibilityOriginal | undefined {
  const seal = (outcome as { [accepted]?: Seal })[accepted];
  if (
    !seal?.ranges ||
    !validSectionCount(seal.ranges.length, allowSourceReport) ||
    (requireFinalCoverage && seal.finalCoverage !== true) ||
    seal.attempt.question !== question ||
    outcome.answer.length > maxAnswer ||
    !outcome.answer.startsWith(seal.prefix)
  )
    return;
  return {
    version: 1,
    revision: fingerprint([1, outcome.answer, seal.ranges]),
    ranges: seal.ranges,
  };
}

export function readPossibilityOriginal(
  value: unknown,
  answer: string,
  allowSourceReport = false,
) {
  if (!value || typeof value !== 'object' || answer.length > maxAnswer) return;
  const body = value as Partial<StoredPossibilityOriginal>;
  if (
    Object.keys(body).length !== 3 ||
    body.version !== 1 ||
    typeof body.revision !== 'string' ||
    !Array.isArray(body.ranges) ||
    !validSectionCount(body.ranges.length, allowSourceReport)
  )
    return;
  let previous = -1;
  const sections: string[] = [];
  for (const bounds of body.ranges) {
    if (
      !Array.isArray(bounds) ||
      bounds.length !== 2 ||
      !bounds.every(Number.isSafeInteger)
    )
      return;
    const [start, end] = bounds as [number, number];
    if (start <= previous || end <= start || end > answer.length) return;
    const section = answer.slice(start, end);
    if (!section.trim()) return;
    sections.push(section);
    previous = end;
  }
  if (body.revision !== fingerprint([1, answer, body.ranges])) return;
  return {
    version: 1 as const,
    revision: body.revision,
    sections,
    trailing: answer.slice(previous),
  };
}

export function validPossibilityArtifactFields(value: Record<string, unknown>) {
  return (
    value.status === 'complete' &&
    value.entryIntent === 'possibilities' &&
    typeof value.answer === 'string' &&
    !value.submittedInput &&
    !value.dailyReport &&
    !value.healthSummary &&
    !value.visitQuestions &&
    !value.treatmentContext &&
    Array.isArray(value.sources) &&
    value.sources.length > 0 &&
    Array.isArray(value.citations) &&
    value.citations.length > 0
  );
}

export function validPossibilityOriginalArtifact(
  value: Record<string, unknown>,
) {
  return (
    value.possibilityOriginal === undefined ||
    (validPossibilityArtifactFields(value) &&
      Boolean(
        readPossibilityOriginal(
          value.possibilityOriginal,
          value.answer as string,
        ),
      ))
  );
}
