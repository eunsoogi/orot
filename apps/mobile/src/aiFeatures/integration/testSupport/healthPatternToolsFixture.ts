import type { EvidenceSearchRequest } from '@orot/agent-runtime';
import {
  providerSuccess,
  type LanguageModelRequest,
  type LanguageModelResponse,
} from '@orot/model-runtime';
import type { HealthContextWindow } from '../../../healthEvidence/healthContext/types';
import {
  createHealthPatternToolSource,
  healthPatternTimeRange,
  type HealthPatternToolSource,
} from '../healthPatternSharedTools';
import type { AiFeatureLocalData } from '../localData';
import { localData } from './featureServiceFixtures';

/** The production shared tool source over synthetic local data. */
export function syntheticHealthPatternTools(
  data: AiFeatureLocalData = localData([]).data,
) {
  return createHealthPatternToolSource(async () => data);
}

/** The model wire with the selected period bounds removed. A period-bound
 * run names its bounds in the tool scope; observation dates must not appear. */
export function modelWireWithoutSelectedPeriod(
  value: unknown,
  window: HealthContextWindow,
) {
  const { fromInclusive, toExclusive } = healthPatternTimeRange(window);
  return JSON.stringify(value)
    .split(fromInclusive)
    .join('')
    .split(toExclusive)
    .join('');
}

/** The production source, observing each read scope at the shared handler. */
export function observedHealthPatternTools(
  data: AiFeatureLocalData = localData([]).data,
) {
  const load = jest.fn(async () => data);
  const base = createHealthPatternToolSource(load);
  const scopes: EvidenceSearchRequest['allowedScope'][] = [];
  const built: string[][] = [];
  const returned: number[] = [];
  const source: HealthPatternToolSource = async input => {
    const shared = await base(input);
    built.push(
      [...shared.tools, ...shared.declaredResultTools].map(tool => tool.id),
    );
    return {
      ...shared,
      tools: shared.tools.map(tool => ({
        ...tool,
        async search(request, runtime) {
          scopes.push(request.allowedScope);
          const result = await tool.search.call(tool, request, runtime);
          returned.push('items' in result ? result.items.length : -1);
          return result;
        },
      })),
    };
  };
  return { source, scopes, built, returned, load };
}

export const modelReply = (value: unknown) =>
  providerSuccess<LanguageModelResponse>({
    text: JSON.stringify(value),
    toolCalls: [],
    finishReason: 'complete',
  });

export const modelToolCall = (name: string, query: string, id = 'call-1') =>
  providerSuccess<LanguageModelResponse>({
    text: '',
    toolCalls: [{ id, name, arguments: { query } }],
    finishReason: 'tool_calls',
  });

export const wireToolNames = (request: LanguageModelRequest | undefined) =>
  (request?.tools ?? []).map(tool => tool.name);
