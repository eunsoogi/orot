import { VisitQuestionHealthContextSourceSchema } from '@orot/domain';
import type { VisitQuestionHealthContextSource } from '@orot/domain';
import type { HealthContextReader } from '../../healthEvidence/healthContext/reader';
import { HealthContextChangedError } from '../../healthEvidence/healthContext/healthContextChangedError';
import {
  healthContextRevision,
  parseHealthContextScope,
} from '../../healthEvidence/healthContext/scope';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { registerHealthContextEvidence } from './healthContextEvidence';
import {
  addReadableMaterial,
  readableMaterialText,
  rememberMaterialValues,
} from './materialValues';
import { SavedVisitQuestionsReadError } from './savedVisitQuestionCitation';
import { completeVisitHealthContextFacts } from '../../agent/visitQuestions/healthContextFacts';
import { fingerprint } from './evidenceUtils';

async function readPeriod(
  source: VisitQuestionHealthContextSource,
  read: HealthContextReader | undefined,
) {
  const parsed = VisitQuestionHealthContextSourceSchema.safeParse(source);
  const scope = parsed.success && parseHealthContextScope(parsed.data.scope);
  // Invalid persisted provenance does not establish that health data changed.
  if (!scope) throw new SavedVisitQuestionsReadError('invalid_question');
  // A missing reader cannot establish a source change; keep the stored list and offer retry.
  if (!read)
    throw new SavedVisitQuestionsReadError('health_context_reader_unavailable');
  const report = await readCommittedPeriod(read, scope);
  return { scope, report, read };
}

/** Attempts per saved period before the read is reported as failed. */
const PERIOD_READ_ATTEMPTS = 3;

/** The reader withholds a report when any health commit (such as an automatic
 * HealthKit sync on launch or foreground return) moves the global generation
 * during the read, even far outside the cited window. Read again a bounded
 * number of times: an unrelated commit then yields the same revision, and a
 * change inside the window still yields a different one, which the callers
 * report as changed. Storage errors and cancellation are not retried. When
 * commits keep overlapping, the last withheld read fails and the list offers
 * an explicit retry. */
async function readCommittedPeriod(
  read: HealthContextReader,
  scope: NonNullable<ReturnType<typeof parseHealthContextScope>>,
) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await read(scope.window, [scope.topic]);
    } catch (error) {
      if (
        !(error instanceof HealthContextChangedError) ||
        attempt >= PERIOD_READ_ATTEMPTS
      )
        throw error;
    }
  }
}

function registerCurrentPeriod(
  source: VisitQuestionHealthContextSource,
  { scope, report, read }: Awaited<ReturnType<typeof readPeriod>>,
  registry: LocalEvidenceReferenceRegistry,
) {
  // Unrelated deletions may advance the global generation; exact historical facts must still match.
  const item = registerHealthContextEvidence({
    registry,
    read,
    scope,
    report,
    expectedRevision: source.revision,
  });
  const typed = completeVisitHealthContextFacts(scope, report);
  const content = registry.redactText(readableMaterialText(typed));
  rememberMaterialValues(content, registry.redactText(typed));
  return { ...item, content };
}

/** Restore a computed source from its fixed scope and revision, never from the saved AI question text. */
export async function restoreVisitQuestionHealthContext(
  source: VisitQuestionHealthContextSource,
  read: HealthContextReader | undefined,
  registry: LocalEvidenceReferenceRegistry,
  trustedPolicy = false,
) {
  const current = await readPeriod(source, read);
  if (
    !trustedPolicy &&
    ['measurements', 'activity'].includes(source.scope.topic) &&
    current.report.deletionGeneration !== source.deletionGeneration
  )
    throw new SavedVisitQuestionsReadError('unverifiable_legacy_period');
  if (healthContextRevision(current.scope, current.report) !== source.revision)
    throw new SavedVisitQuestionsReadError('changed_health_context');
  return registerCurrentPeriod(source, current, registry);
}

/** Stable identity shared by saved period registration and the selected viewer. */
export function savedVisitPeriodId(
  scope: NonNullable<ReturnType<typeof parseHealthContextScope>>,
) {
  return `health-context-${fingerprint(scope)}`;
}

/** Register a saved period link from its stored scope and revision alone.
 * Showing the saved question reads no period: the link carries no facts, and
 * opening it shows the period as it is then. Reuse validates the period in
 * full, so a changed period only stops the reuse. */
export function registerSavedVisitPeriod(
  source: VisitQuestionHealthContextSource,
  read: HealthContextReader | undefined,
  registry: LocalEvidenceReferenceRegistry,
  trustedPolicy = false,
) {
  const parsed = VisitQuestionHealthContextSourceSchema.safeParse(source);
  const scope = parsed.success && parseHealthContextScope(parsed.data.scope);
  // Invalid persisted provenance does not establish that health data changed.
  if (!scope) throw new SavedVisitQuestionsReadError('invalid_question');
  const id = savedVisitPeriodId(scope);
  const current = async (signal: AbortSignal) => {
    if (!read || signal.aborted) return null;
    const report = await read(scope.window, [scope.topic], signal);
    return healthContextRevision(scope, report) === source.revision
      ? report
      : undefined;
  };
  return addReadableMaterial(registry, {
    reference: {
      sourceKind: 'personal_record',
      sourceId: id,
      sourceRevision: source.revision,
      evidenceId: id,
      evidenceRevision: source.revision,
      locator: { ...scope, window: { ...scope.window } },
      effectiveTime: null,
      reviewState: 'unknown',
    },
    content:
      'health_context: ' +
      JSON.stringify({
        topic: scope.topic,
        period: {
          fromInclusive: scope.window.fromInclusive,
          toExclusive: scope.window.toExclusive,
        },
      }),
    async readSource(signal) {
      try {
        const report = await current(signal);
        if (report === null) return { status: 'unavailable' };
        return report
          ? {
              status: 'available',
              document: { sourceKind: 'health_context_period', scope, report },
            }
          : { status: 'changed' };
      } catch {
        return { status: 'unavailable' };
      }
    },
    async openSaved(signal) {
      if (!read || signal.aborted) return { status: 'unavailable' };
      const report = await read(scope.window, [scope.topic], signal);
      return {
        status: 'available',
        document: { sourceKind: 'health_context_period', scope, report },
      };
    },
    async validate(signal) {
      try {
        const report = await current(signal);
        return Boolean(
          report &&
          !signal.aborted &&
          (trustedPolicy ||
            !['measurements', 'activity'].includes(scope.topic) ||
            report.deletionGeneration === source.deletionGeneration),
        );
      } catch {
        return false;
      }
    },
  });
}
