import type { EvidenceBatch, EvidenceSearchTool } from '@orot/agent-runtime';
import type { JsonObject } from '@orot/model-runtime';
import { appDataReads } from '../../conversationTools/appDataReads';
import type { DailyReportSnapshotResult } from '../../healthEvidence/healthContext/dailyReportSnapshotResult';
import type { DailyReportCalendarWindow } from '../../healthEvidence/healthContext/dailyReportWindow';
import { dailyLinkSession, type DailyLinkAccess } from './dailyLinkSession';
import type { DailyRead } from './dailyReportReadPolicy';
import {
  offerDailyReportTools,
  parseDailyReportToolCall,
} from './dailyReportToolOffer';

/** Linked-history reads contribute checked selection metadata, not new cited
 * medical facts. The existing affirmative link session owns every lookup. */
export function bindDailyReportGraphLinkTools(input: {
  access: DailyLinkAccess;
  day: DailyReportCalendarWindow;
  snapshot: DailyReportSnapshotResult;
  groups: readonly (readonly number[])[];
  admitted: Map<number, DailyRead>;
  ordinals?: ReadonlyMap<number, number>;
  current(): boolean;
  reprove(signal: AbortSignal): Promise<boolean>;
}) {
  const session = dailyLinkSession(
    input.access,
    input.day,
    input.snapshot,
    input.groups,
    input.admitted,
    input.ordinals,
    input.current,
  );
  const { definitions } = offerDailyReportTools({
    toolCalling: true,
    extendedReadConsent: true,
    boundScope: input.day.identity.key,
  });
  const tools = definitions.flatMap((definition): EvidenceSearchTool[] => {
    const id = definition.name;
    if (!session.isLinkTool(id)) return [];
    const sourceKind =
      id === appDataReads.memory
        ? ('reviewed_memory' as const)
        : ('generated_artifact' as const);
    return [
      {
        id,
        description: definition.description ?? id,
        inputSchema: definition.inputSchema,
        sourceKind,
        execution: 'local_read_only',
        // A declined or already used link cannot return more; do not offer it.
        isAvailable: () => session.isEligible(id),
        parseInput: value => parseDailyReportToolCall(id, value),
        async search(request) {
          const owns = () => !request.signal.aborted && input.current();
          if (!owns()) return { status: 'consent_required' };
          const checked = await session.lookup(
            id,
            request.input,
            request.signal,
            owns,
            () => input.reprove(request.signal),
          );
          if (!checked || !owns()) return { status: 'consent_required' };
          if (typeof checked !== 'object' || Array.isArray(checked))
            return { status: 'consent_required' };
          const result = checked as JsonObject;
          if (!Array.isArray(result.items))
            return { status: 'consent_required' };
          // This is the existing allowlisted metadata only. It never mints a
          // record alias or gets promoted into the final report's citations.
          const batch: EvidenceBatch & { readMetadata: JsonObject } = {
            items: [],
            conflicts: [],
            readMetadata: result,
            coverage: [
              {
                sourceKind,
                searchedSourceIds: [],
                gaps: typeof result.reason === 'string' ? [result.reason] : [],
                truncated: false,
                resultLimit: request.resultLimit,
                returnedCount: 0,
              },
            ],
          };
          return batch;
        },
      },
    ];
  });
  return {
    tools,
    current: session.recheck,
    close: session.close,
  };
}
