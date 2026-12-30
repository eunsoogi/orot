import type { MealNutritionTotals } from '@orot/domain';
import type { OutboundProcessingRequest } from '@orot/agent-runtime';
import {
  countMealsInPeriod,
  readMealPeriod,
  type LocalQueryWindow,
  type PeriodMeal,
  type SqlExecutor,
} from '@orot/storage';
import { isOnDeviceAnalysisSelection } from '../agent/execution/appDataModelAllowlist';
import { mealRecordPermissionFor } from '../agent/execution/conversationSettingsPermissions';
import { mealRecordSharingWitness } from '../agent/execution/mealRecordSharing';
import { readMealRecordGrant } from '../agent/execution/mealRecordGrant';
import type { SettingsConsentReadServices } from '../agent/execution/SettingsConsentReadServices';
import type { SelectedAiResolution } from '../aiFeatures/integration/provider';
import { analysisInputOwner } from '../aiFeatures/integration/analysisInputOwner';
import { formatMealTimestamp, slotLabel } from '../diet/dietFormat';
import { t } from '../i18n';
import { excludedMealNotice } from './analysisExclusions';

type MealFact = {
  readonly time: string;
  readonly slot: string;
  readonly menuNames: readonly string[];
};
type MealScope = NonNullable<OutboundProcessingRequest['consentScope']>;
type MealEvidence = {
  readonly modelFacts: readonly MealFact[];
  readonly sources: readonly {
    readonly id: string;
    readonly label: string;
    readonly occurredAt: string;
    readonly slot?: string;
    readonly localNutrition?: MealNutritionTotals;
    readonly localDates?: PeriodMeal['localDates'];
  }[];
  readonly omittedCount: number;
  readonly exclusion?: string;
  readonly consentScope?: MealScope;
  readonly isCurrent?: () => boolean;
};

/**
 * Resolve the optional permission before entering a caller-owned SQLite
 * snapshot. Only modelFacts are generation input. Source ids and explanations
 * stay in the app, and the caller must authorize its final payload under the
 * returned scope at dispatch. No Conversation photo data enters this reader.
 */
export async function prepareMealRecordReader(input: {
  readonly selected: Extract<SelectedAiResolution, { status: 'ready' }>;
  readonly scope: MealScope;
  readonly services: SettingsConsentReadServices;
  readonly signal: AbortSignal;
  /** Daily-only; local totals never enter `modelFacts` or the external grant. */
  readonly projectLocalNutrition?: true;
}) {
  const { scope, services, signal } = input;
  const owner = analysisInputOwner(input.selected);
  const selected = owner.selected;
  const permission = mealRecordPermissionFor(scope);
  if (
    !permission ||
    signal.aborted ||
    !(await owner.confirm().catch(() => false))
  )
    return undefined;
  const {
    provider,
    modelId,
    recipient,
    remoteProcessing,
    option,
    onDeviceSelectionWitness: local,
  } = selected;
  const providerId = provider.id;
  const matches = () =>
    !signal.aborted &&
    owner.current() &&
    selected.provider === provider &&
    provider.id === providerId &&
    selected.modelId === modelId &&
    selected.recipient === recipient &&
    selected.remoteProcessing === remoteProcessing &&
    selected.selection.providerId === providerId &&
    selected.selection.modelId === modelId &&
    selected.onDeviceSelectionWitness === local &&
    option.availability.status === 'available' &&
    selected.option === option &&
    option.provider === provider &&
    option.modelId === modelId &&
    mealRecordPermissionFor(scope) === permission &&
    option.privacyBoundary ===
      (remoteProcessing ? 'selected-context-remote' : 'on-device');
  if (!matches()) return undefined;
  const grant = remoteProcessing
    ? await readMealRecordGrant(services, selected.selection, signal)
    : null;
  // The consent names them, and the switch in the diet settings lets them go along.
  const shared =
    grant && (await (services.mealRecordSharing ?? mealRecordSharingWitness)());
  const isCurrent = () =>
    matches() &&
    (remoteProcessing
      ? grant?.recipient === recipient &&
        grant.isCurrent() &&
        shared?.() !== false
      : isOnDeviceAnalysisSelection(selected) && local?.isCurrent() === true);
  if (!matches() || (!remoteProcessing && !isCurrent())) return undefined;
  const named = grant?.permissions.includes(permission) === true;
  const permitted = !remoteProcessing || (named && shared !== null);
  const read = async (
    tx: SqlExecutor,
    period: LocalQueryWindow & { readonly knownAt?: string },
  ): Promise<MealEvidence | undefined> => {
    if (!matches()) return undefined;
    const includeNutrition =
      input.projectLocalNutrition === true && scope.purpose === 'daily_report';
    const query = includeNutrition ? period : { ...period, knownAt: undefined };
    if (!permitted) {
      const count = await countMealsInPeriod(tx, query);
      if (!matches()) return undefined;
      return {
        modelFacts: [],
        sources: [],
        omittedCount: 0,
        exclusion: count
          ? // Under a consent that names them, only the switch holds them back.
            t(
              named
                ? 'evidenceSource.mealSharingOff'
                : 'evidenceSource.mealConsentMissing',
              { count },
            )
          : undefined,
      };
    }
    if (!isCurrent()) return undefined;
    const { records, omittedCount } = await readMealPeriod(
      tx,
      query,
      includeNutrition,
    );
    if (!isCurrent()) return undefined;
    const modelFacts: MealFact[] = [];
    const sources: MealEvidence['sources'][number][] = [];
    for (const meal of records) {
      // A manual correction survives a failed or interrupted recognition retry.
      if (!meal.menuNames.length) continue;
      const fact = mealModelFact(meal);
      modelFacts.push(fact);
      sources.push({
        id: meal.id,
        label: t('evidenceSource.meal', fact),
        occurredAt: meal.occurredAt,
        ...(meal.localDates && { localDates: meal.localDates }),
        ...(meal.nutrition && {
          slot: fact.slot,
          localNutrition: meal.nutrition,
        }),
      });
    }
    return {
      modelFacts,
      sources,
      omittedCount,
      exclusion: excludedMealNotice(
        records.filter(meal => !meal.menuNames.length),
      ),
      consentScope: {
        purpose: permission.purpose,
        policyVersion: permission.policyVersion,
        dataCategories: [...permission.dataCategories],
      },
      isCurrent,
    };
  };
  // A caller that must choose its dispatch scope before reading may ask
  // whether meal text can be sent; the reader still rechecks on each read.
  return Object.assign(read, { permitted, isCurrent });
}

/** Time, slot and recorded menu names of one meal, in its own offset. */
export function mealModelFact(
  meal: Pick<
    PeriodMeal,
    'occurredAt' | 'utcOffsetMinutes' | 'slot' | 'menuNames'
  >,
): MealFact {
  return {
    time: formatMealTimestamp(meal.occurredAt, meal.utcOffsetMinutes),
    slot: slotLabel(meal.slot),
    menuNames: meal.menuNames,
  };
}
