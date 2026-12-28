import { supportsProviderDefaultReportOutput } from '@orot/model-runtime';
import type { RagConversationRunOptions } from './service';

/** Separate replay identities for checked draft-only modes. Numeric v93/v94
 * already belong to the closed-packing and bounded-scout execution versions. */
export const routedStagedConsultedVersion = '82-consulted';
export const routedOverviewConsultedVersion = '82-overview-consulted';
export const routedOverviewDirectVersion = '82-overview-consulted-direct';
export const routedOverviewOwnedReadVersion =
  '82-overview-consulted-owned-read';
export const overviewConsultedPossibilityPlanners = {
  [routedOverviewConsultedVersion]: '82',
  [routedOverviewDirectVersion]: '82',
  [routedOverviewOwnedReadVersion]: '82',
} as const;
export const usesOverviewConsultedResult = (version: string | undefined) =>
  version !== undefined &&
  Object.hasOwn(overviewConsultedPossibilityPlanners, version);
export const usesConsultedPossibilityResult = (version: string) =>
  version === routedStagedConsultedVersion ||
  usesOverviewConsultedResult(version);
export const routedPortableAliasCorrectionVersion = '80-alias-correction';
/** New provider wire identity; the old capped correction remains resumable. */
export const routedExternalReportOutputVersion = '80-provider-report-output';
export const routedStagedAliasCorrectionVersion = '82-alias-correction';

const consultedOwners = new WeakMap<
  object,
  | typeof routedStagedConsultedVersion
  | keyof typeof overviewConsultedPossibilityPlanners
>();
const aliasOwners = new WeakSet<object>();

/** App-owned, one-use opt-in. Options copies, settings and model JSON do not inherit it. */
export function optInStagedConsultedPossibility<T extends object>(
  options: T,
): T {
  consultedOwners.set(options, routedStagedConsultedVersion);
  return options;
}

/** Only the genuine fresh Overview tap can own the narrower read and live callback. */
export function optInOverviewConsultedPossibility<T extends object>(
  options: T,
): T {
  consultedOwners.set(options, routedOverviewDirectVersion);
  return options;
}

/** Bind the actual app-owned unperiodized read and its distinct cold identity. */
export function optInOverviewOwnedReadPossibility<T extends object>(
  options: T,
): T {
  consultedOwners.set(options, routedOverviewOwnedReadVersion);
  return options;
}

/** Reserve the explicitly opted historical correction without changing any shipped default. */
export function optInRoutedPossibilityAliasCorrection<T extends object>(
  options: T,
): T {
  aliasOwners.add(options);
  return options;
}

export function chooseExplicitPossibilityVersion(
  planner: '80' | '82' | '83',
  options: RagConversationRunOptions | undefined,
) {
  if (!options) return;
  const consulted = consultedOwners.get(options);
  consultedOwners.delete(options);
  const alias = aliasOwners.delete(options);
  if (consulted && planner === '82') return consulted;
  if (
    !alias &&
    planner === '80' &&
    options.workflow &&
    typeof options.workflow.provider?.id === 'string' &&
    options.workflow.provider.id === options.workflow.execution.providerId &&
    supportsProviderDefaultReportOutput(options.workflow.provider)
  )
    return routedExternalReportOutputVersion;
  if (!alias) return;
  return planner === '82'
    ? routedStagedAliasCorrectionVersion
    : planner === '80'
      ? routedPortableAliasCorrectionVersion
      : undefined;
}

export function correctsRoutedPossibilityWithoutRejectedResponse(
  version: string,
) {
  return (
    version === routedPortableAliasCorrectionVersion ||
    version === routedExternalReportOutputVersion ||
    version === routedStagedAliasCorrectionVersion
  );
}
