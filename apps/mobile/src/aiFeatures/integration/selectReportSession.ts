import { requireSelectedAi, resolveSelectedAiProvider } from './provider';
import type { ReportModelSelection } from '../../providers/selection/resolveSavedApiReport';

/** Reserve the cold selected model only for the existing owned report lane. */
export function selectReportSession<T>(
  resolve: (selection: ReportModelSelection) => Promise<T>,
) {
  return (signal: AbortSignal) =>
    resolve({ kind: 'report-lease', signal, basePurpose: 'conversation-text' });
}

export function createFeatureSelectors(
  options: Parameters<typeof resolveSelectedAiProvider>[0],
) {
  async function selectedAi(
    purpose?: Parameters<typeof resolveSelectedAiProvider>[2],
    allowPendingContext = false,
  ) {
    const resolver = allowPendingContext
      ? { ...options, allowPendingContext }
      : options;
    return requireSelectedAi(
      await resolveSelectedAiProvider(resolver, undefined, purpose),
    );
  }
  const selectedAiForReport = (
    signal?: AbortSignal,
    isCurrent?: () => boolean,
    kind: 'report' | 'report-membership' = 'report',
  ) => selectedAi({ kind, signal, isCurrent });
  // Readiness/identity checks keep existing cached membership. Only a real
  // send or resume owns the cancellable mandatory output metadata lookup.
  const selectConversationDispatch = (signal?: AbortSignal) =>
    signal
      ? selectedAi({
          kind: 'conversation-output',
          basePurpose: 'conversation-text',
          signal,
        })
      : selectedAi('conversation-text');
  return { selectedAi, selectedAiForReport, selectConversationDispatch };
}
