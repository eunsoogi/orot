import type {
  EvidenceSearchTool,
  MultiAgentWorkflowOptions,
} from '@orot/agent-runtime';
import { appDataReads } from '../conversationTools/appDataReads';
import { isObject } from './taskHistory';

export const overviewConsultedHealthDescription = {
  [appDataReads.health]:
    'Read current imported health across its available history. Choose relevant topics and summary, weekly, or daily detail. The application resolves the available period. Do not provide a period or extra operations.',
};

/** The fixed unperiodized Overview request already owns its complete local
 * available window. Do not ask the SDK to invent bounds or computed queries.
 * Reject such arguments rather than erase them or widen an authored read. */
export function bindOverviewConsultedHealthRead({
  tools,
  execution,
}: Pick<MultiAgentWorkflowOptions, 'tools' | 'execution'>) {
  const scope = execution.allowedScope;
  if (
    !scope.sourceKinds.includes('personal_record') ||
    scope.sourceIds !== undefined ||
    scope.timeRange !== undefined
  )
    return;
  const matches = tools.filter(tool => tool.id === appDataReads.health);
  const [tool] = matches;
  if (
    matches.length !== 1 ||
    !tool ||
    tool.sourceKind !== 'personal_record' ||
    tool.execution !== 'local_read_only' ||
    tool.prepareAuthorizedSearch ||
    tool.additionalModelCalls ||
    tool.nativeToolInputSchema
  )
    return;
  const props = tool.inputSchema.properties;
  if (!isObject(props) || !isObject(props.topics) || !isObject(props.detail))
    return;
  const narrowed: EvidenceSearchTool = {
    ...tool,
    description: overviewConsultedHealthDescription[appDataReads.health],
    // Common LangChain validates the normalized topics/detail again before
    // dispatch. The original parser and reader still own scope and defaults.
    inputSchema: {
      type: 'object',
      properties: { topics: props.topics, detail: props.detail },
      additionalProperties: false,
    },
    parseInput(value) {
      return isObject(value) &&
        Object.keys(value).every(key => key === 'topics' || key === 'detail')
        ? tool.parseInput(value)
        : undefined;
    },
  };
  return tools.map(candidate => (candidate === tool ? narrowed : candidate));
}
