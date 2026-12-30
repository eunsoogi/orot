import type { ApiKeyProviderDescriptor } from '../apiKey/apiKeyProviderTypes';
import { loadReportApiKeyOption } from '../apiKey/reportApiKeySelection';
import type { SelectedAiResolverOptions } from './resolveSelectedAiProvider';
import { readySelection } from './selectedAiProviderResolution';
import type { ProviderSelection, ProviderSelectionStore } from './types';

export type ReportModelSelection = {
  readonly kind:
    'report' | 'report-membership' | 'report-lease' | 'conversation-output';
  readonly signal?: AbortSignal;
  readonly basePurpose?: 'conversation-text';
  readonly isCurrent?: () => boolean;
};

/** Model ownership is pinned before the metadata await. Injected selection
 * stores without a native witness must prove their exact pair by rereading. */
export async function resolveSavedApiReport(
  api: ApiKeyProviderDescriptor,
  selection: ProviderSelection,
  store: ProviderSelectionStore,
  options: SelectedAiResolverOptions,
  report: ReportModelSelection,
  witness: (() => boolean) | null,
) {
  let retired = false;
  const current = () => {
    retired ||=
      report.signal?.aborted === true ||
      report.isCurrent?.() === false ||
      witness?.() === false;
    return !retired;
  };
  const confirm = async () => {
    if (!current()) return false;
    if (witness) return true;
    const exact = await store.load();
    retired ||=
      exact?.providerId !== selection.providerId ||
      exact?.modelId !== selection.modelId;
    return current();
  };
  const stop =
    !witness &&
    store.subscribeChanges?.(() => {
      retired = true;
    });
  try {
    const result = await (
      options.loadReportApiKeyOption ?? loadReportApiKeyOption
    )(api, selection, {
      signal: report.signal,
      current,
      confirm,
      membershipOnly: report.kind === 'report-membership',
    });
    if ('errorCode' in result)
      return {
        status: 'unavailable' as const,
        providerErrorCode: result.errorCode,
      };
    if (!current() || !result.isCurrent())
      return {
        status: 'unavailable' as const,
        providerErrorCode: 'credential_unavailable' as const,
      };
    return readySelection(selection, [result.option]);
  } finally {
    if (stop) stop();
  }
}
