import {
  declaredPositiveReportMaximum,
  providerFailure,
  providerSuccess,
  type ProviderResult,
} from '@orot/model-runtime';
import type { ApiKeyProviderOptions } from './apiKeyLanguageModelProvider';

/** A provider that requires an output control gets its real model declaration.
 * The selected dispatch never invents a value or adds one for other providers. */
export async function selectedModelOutputMaximum(
  options: ApiKeyProviderOptions,
  signal: AbortSignal | undefined,
  current: () => boolean,
): Promise<ProviderResult<number | undefined>> {
  if (
    options.descriptor.capabilities.providerDefaultReportOutput !==
    'declared-maximum'
  )
    return providerSuccess(undefined);
  const { reportOutputMaximum } = declaredPositiveReportMaximum(
    options.catalogModel?.id === options.modelId
      ? options.catalogModel.reportOutputMaximum
      : undefined,
  );
  if (reportOutputMaximum !== undefined)
    return providerSuccess(reportOutputMaximum);
  if (options.resolveDeclaredOutputMaximum)
    return options.resolveDeclaredOutputMaximum(signal, current);
  return providerFailure({
    code: 'provider_catalog_refresh_required',
    retryable: false,
    message: 'The selected model did not declare its required output maximum.',
  });
}
