export const routedPossibilityAnalysisVersion = '79';
export const routedPortableResearchVersion = '80';
export const routedStagedNativeVersion = '82';
export const routedStagedNarrowVersion = '83';
const routedPortableEvidenceCorrectionVersion = '93';
const routedStagedEvidenceCorrectionVersion = '94';

type PlannerVersion = '79' | '80' | '82' | '83';
const planners: Readonly<Record<PlannerVersion, true>> = {
  '79': true,
  '80': true,
  '82': true,
  '83': true,
};
const freshByPlanner = {
  '80': routedPortableEvidenceCorrectionVersion,
  '82': routedStagedEvidenceCorrectionVersion,
  '83': '92',
} as const;
const plannerByFresh = {
  // Older conversations still reconstruct their original correction wire.
  '90': '80',
  '91': '82',
  '92': '83',
  [routedPortableEvidenceCorrectionVersion]: '80',
  [routedStagedEvidenceCorrectionVersion]: '82',
} as const satisfies Record<
  (typeof freshByPlanner)[keyof typeof freshByPlanner] | '90' | '91',
  PlannerVersion
>;

export type RoutedPossibilityTaskVersion =
  PlannerVersion | keyof typeof plannerByFresh;

/** Earlier versions retain their exact schema and clinical checkpoint identity. */
export function routedPossibilityTaskVersion(
  version: string,
): RoutedPossibilityTaskVersion | undefined {
  return Object.hasOwn(planners, version) ||
    Object.hasOwn(plannerByFresh, version)
    ? (version as RoutedPossibilityTaskVersion)
    : undefined;
}

export function freshRoutedPossibilityVersion(
  version: '80' | '82' | '83' = routedPortableResearchVersion,
) {
  return freshByPlanner[version];
}

export function hasDiscriminatedPossibilitySchema(
  version: RoutedPossibilityTaskVersion,
) {
  return Object.hasOwn(plannerByFresh, version);
}

export function correctsRoutedPossibilityWithoutRejectedResponse(
  version: RoutedPossibilityTaskVersion,
) {
  return (
    version === routedPortableEvidenceCorrectionVersion ||
    version === routedStagedEvidenceCorrectionVersion
  );
}

export function routedPossibilityPlanner(
  version: RoutedPossibilityTaskVersion,
): PlannerVersion {
  return hasDiscriminatedPossibilitySchema(version)
    ? plannerByFresh[version as keyof typeof plannerByFresh]
    : (version as PlannerVersion);
}

export function usesStagedRoutedPossibility(version: string): boolean {
  const typed = routedPossibilityTaskVersion(version);
  const planner = typed && routedPossibilityPlanner(typed);
  return (
    planner === routedStagedNativeVersion ||
    planner === routedStagedNarrowVersion
  );
}

const supportedClinicalVersions = new Set(['77', '78']);
export function routedPossibilityAnalysisBaseVersion(identity: {
  readonly taskVersion: string;
  readonly analysisClinicalVersion?: unknown;
}) {
  const value = identity.analysisClinicalVersion;
  return routedPossibilityTaskVersion(identity.taskVersion) &&
    typeof value === 'string' &&
    supportedClinicalVersions.has(value)
    ? value
    : undefined;
}
