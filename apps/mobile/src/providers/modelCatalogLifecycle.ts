export type ModelCatalogLifecycle = 'active' | 'deprecated' | 'retired';
export type ModelCatalogPurpose = 'adoption' | 'saved';

/** Only provider-verified active models may be newly selected. An exact
 * existing choice can continue while the provider still lists it as callable. */
export function providerModelLifecycleAllows(
  lifecycle: ModelCatalogLifecycle | undefined,
  purpose: ModelCatalogPurpose,
) {
  return (
    lifecycle === 'active' ||
    (lifecycle === 'deprecated' && purpose === 'saved')
  );
}
