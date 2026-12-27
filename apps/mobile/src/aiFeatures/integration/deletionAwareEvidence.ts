import { overviewWorkoutHeartRateReceipt } from './overviewWorkoutHeartRateEvidence';
import type { DeletionRevalidationStorage } from '../../memory/deletionAwareEvidenceRevalidation';
import type { EvidenceReference } from '@orot/agent-runtime';
import { withLocalDeletionAwareRevalidation } from '../../memory/deletionAwareEvidenceRevalidation';
import { compoundEvidenceReferences } from './compoundEvidenceReferences';
import { parseHealthContextScope } from '../../healthEvidence/healthContext/scope';
import { decodeOverviewHeartRateReceipt } from './overviewHeartRateFact';

import {
  overviewBodyMassLocator,
  validOverviewBodyMassReference,
} from './overviewBodyMassEvidence';
import {
  overviewSleepEpisodeLocator,
  validOverviewSleepEpisodeReference,
} from './overviewSleepEpisodeEvidence';
import {
  overviewStepChangeLocator,
  validOverviewComparisonReference,
} from './overviewStepChangeEvidence';
import {
  overviewStepLocator,
  validOverviewStepReference,
} from './overviewStepEvidence';
import {
  overviewWorkoutDurationLocator,
  validOverviewWorkoutDurationReference,
} from './overviewWorkoutDurationEvidence';

/** Overview figures computed from several records, each with the exact shape
 * its own receipt must have. A kind that is missing here stays refused. */
const overviewReceipts = [
  [overviewStepChangeLocator, validOverviewComparisonReference],
  [overviewStepLocator, validOverviewStepReference],
  [overviewBodyMassLocator, validOverviewBodyMassReference],
  [overviewSleepEpisodeLocator, validOverviewSleepEpisodeReference],
  [overviewWorkoutDurationLocator, validOverviewWorkoutDurationReference],
] as const;

type EvidenceRevalidator = (
  references: readonly EvidenceReference[],
  signal: AbortSignal,
) => Promise<boolean>;

export type LocalEvidenceIdentityResolver = (
  reference: EvidenceReference,
) => EvidenceReference | undefined;

function deletionGuardIdentity(
  reference: EvidenceReference,
): EvidenceReference | undefined {
  const locator = reference.locator;
  if (
    reference.sourceKind !== 'personal_record' ||
    !locator ||
    typeof locator !== 'object' ||
    Array.isArray(locator)
  )
    return reference;
  const fields = locator as Record<string, unknown>;
  // The next appointment cites one stored row, so it has a tombstone identity.
  if (fields.kind !== 'local_record' && fields.kind !== 'live_next_appointment')
    return reference;
  if (
    typeof fields.recordId !== 'string' ||
    fields.recordId !== reference.evidenceId
  )
    return undefined;

  // The shared deletion guard accepts stored row IDs through its structured-record fallback.
  return { ...reference, locator: { ...fields, kind: 'structured_record' } };
}

/** Checks tombstones by local identity while keeping opaque aliases in citations and registry validation. */
export function revalidateWithLocalDeletionGuard(
  references: readonly EvidenceReference[],
  signal: AbortSignal,
  revalidate: EvidenceRevalidator,
  resolveIdentity?: LocalEvidenceIdentityResolver,
  storage?: DeletionRevalidationStorage,
): Promise<boolean> {
  if (
    !resolveIdentity &&
    references.some(reference => {
      const locator = reference.locator;
      return (
        reference.sourceKind === 'personal_record' &&
        locator &&
        typeof locator === 'object' &&
        !Array.isArray(locator) &&
        (locator as Record<string, unknown>).kind === 'local-evidence'
      );
    })
  )
    return Promise.resolve(false);
  // External publications have no local tombstone identity; the run's snapshot validator still checks them below.
  const identities = references.map(reference =>
    reference.sourceKind === 'external_medical'
      ? reference
      : resolveIdentity
        ? resolveIdentity(reference)
        : reference,
  );
  if (identities.some(reference => !reference)) return Promise.resolve(false);
  const overviewFigures = (identities as EvidenceReference[]).filter(
    reference =>
      reference.sourceKind === 'personal_record' &&
      overviewReceipts.some(([matches]) => matches(reference.locator)),
  );
  // A figure's ID describes the records it was computed from. The registry
  // rechecks their current IDs and revisions instead of looking for a
  // synthetic SQL row.
  if (
    overviewFigures.some(
      reference =>
        !resolveIdentity ||
        !overviewReceipts.some(
          ([matches, valid]) => matches(reference.locator) && valid(reference),
        ),
    )
  )
    return Promise.resolve(false);
  const overviewHeartRates = (identities as EvidenceReference[]).filter(
    reference =>
      reference.sourceKind === 'personal_record' &&
      !!(
        decodeOverviewHeartRateReceipt(reference.locator) ||
        overviewWorkoutHeartRateReceipt(reference.locator)
      ),
  );
  // The receipt ID hashes canonical observations. The registry revalidates
  // those exact rows before the aggregate can leave the turn.
  if (
    overviewHeartRates.some(reference => {
      const workout = overviewWorkoutHeartRateReceipt(reference.locator);
      const { revision } =
        workout ?? decodeOverviewHeartRateReceipt(reference.locator)!;
      const id =
        (workout ? 'overview-workout-heart-rate:' : 'overview-heart-rate:') +
        revision;
      return (
        !resolveIdentity ||
        reference.sourceId !== id ||
        reference.evidenceId !== id ||
        reference.sourceRevision !== revision ||
        reference.evidenceRevision !== revision ||
        reference.unit !== 'count/min' ||
        reference.effectiveTime !== null ||
        reference.reviewState !== 'unknown'
      );
    })
  )
    return Promise.resolve(false);
  const photos = (identities as EvidenceReference[]).filter(reference => {
    const locator = reference.locator;
    return (
      reference.sourceKind === 'personal_record' &&
      locator &&
      typeof locator === 'object' &&
      !Array.isArray(locator) &&
      (locator as Record<string, unknown>).kind === 'conversation_photo'
    );
  });
  if (
    photos.some(reference => {
      const locator = reference.locator as Record<string, unknown>;
      return (
        !resolveIdentity ||
        typeof locator.requestId !== 'string' ||
        !locator.requestId ||
        locator.sectionId !== reference.evidenceId ||
        !/^sha256:[0-9a-f]{64}$/.test(reference.sourceRevision)
      );
    })
  )
    return Promise.resolve(false);
  const attachedFiles = (identities as EvidenceReference[]).filter(
    reference =>
      reference.sourceKind === 'personal_record' &&
      reference.locator &&
      typeof reference.locator === 'object' &&
      !Array.isArray(reference.locator) &&
      (reference.locator as Record<string, unknown>).kind ===
        'attached-local-document',
  );
  // An attended native receipt is not a database row. Its exact file and
  // revocable live protection are revalidated by the request-owned registry.
  if (
    attachedFiles.some(
      reference =>
        !resolveIdentity ||
        !reference.sourceId ||
        reference.sourceId !== reference.evidenceId ||
        reference.sourceRevision !== reference.evidenceRevision ||
        !/^sha256:[0-9a-f]{64}$/u.test(reference.sourceRevision) ||
        reference.reviewState !== 'unreviewed' ||
        reference.effectiveTime !== null,
    )
  )
    return Promise.resolve(false);
  const ordinary = (identities as EvidenceReference[]).filter(reference => {
    const locator = reference.locator;
    return (
      !photos.includes(reference) &&
      !attachedFiles.includes(reference) &&
      !overviewHeartRates.includes(reference) &&
      !overviewFigures.includes(reference) &&
      !(
        reference.sourceKind === 'personal_record' &&
        locator &&
        typeof locator === 'object' &&
        !Array.isArray(locator) &&
        (locator as Record<string, unknown>).kind === 'health_context_period'
      )
    );
  });
  const periods = (identities as EvidenceReference[]).filter(
    reference =>
      !ordinary.includes(reference) &&
      !photos.includes(reference) &&
      !attachedFiles.includes(reference) &&
      !overviewHeartRates.includes(reference) &&
      !overviewFigures.includes(reference),
  );
  // Only registry-resolved, validated period locators use generation and aggregate-revision guards.
  // Unknown locators remain fail-closed; a synthetic ID is never passed off as a stored source row.
  if (
    periods.some(
      reference =>
        !resolveIdentity || !parseHealthContextScope(reference.locator),
    )
  )
    return Promise.resolve(false);
  const expanded = ordinary.map(compoundEvidenceReferences);
  if (expanded.some(value => !value)) return Promise.resolve(false);
  const guardIdentities = expanded
    .flatMap(value => value ?? [])
    .map(deletionGuardIdentity);
  if (guardIdentities.some(reference => !reference))
    return Promise.resolve(false);

  // Keep model-facing aliases unchanged for the registry's revision validation.
  return withLocalDeletionAwareRevalidation(
    (_identities, currentSignal) => revalidate(references, currentSignal),
    storage,
  )(guardIdentities as EvidenceReference[], signal);
}
