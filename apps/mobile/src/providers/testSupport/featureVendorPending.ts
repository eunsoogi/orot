/** Each policy entry records its reason and exact module names and ID counts. */
export type FeatureVendorEntry = readonly [
  reason: string,
  dependencies: string,
];

// This inventory is deliberately empty. The scanner accepts only named policy
// entries, even if a future edit adds a dependency to this list.
export const featureVendorPending: Readonly<
  Record<string, FeatureVendorEntry>
> = {};
