import type { EvidenceBatch, TaskResponderContract } from '@orot/agent-runtime';
import { isOnDeviceAppDataProvider } from '../agent/execution/appDataModelAllowlist';
import { recordFirstResponsePrompt } from '../agent/execution/recordFirstResponsePrompt';
import { observedRecordAnswerPolicy } from '../agent/execution/observedRecordAnswerPolicy';
import { conversationToolDeclarations } from '../conversationTools/conversationToolDeclarations';
import { PUBLIC_WEB_SOURCE_ID } from '../externalMedicalEvidence/publicWebSources';
import {
  conversationAnswerRequirements,
  conversationTemporalRequirements,
  scopedConversationInstructions,
  type ConversationInstructionScope,
} from './conversationInstructionBlocks';
import { freshCompactOrdinaryConversationTask } from './compactOrdinaryConversation';
import { freshConversationTask } from './freshConversationTask';
import type { RagConversationRunOptions } from './service';
import { isObject } from './taskHistory';
import type { GroundedRagAnswer } from './task';

type Task = TaskResponderContract<GroundedRagAnswer>;
type ScopeKey = keyof ConversationInstructionScope;
const keys = [
  'record',
  'literature',
  'web',
  'generated',
  'possibility',
  'visit',
] as const satisfies readonly ScopeKey[];
const bases: Readonly<Record<string, Task>> = {
  '75': freshConversationTask,
  '76': freshCompactOrdinaryConversationTask,
};
const literatureSourceId = 'europe-pmc';

function scopedTask(
  base: Task,
  scope: ConversationInstructionScope,
  version: string,
): Task {
  let prompt = scopedConversationInstructions(base.systemPrompt, scope);
  if (!scope.record) {
    prompt = prompt
      .replace(recordFirstResponsePrompt, '')
      .replace(observedRecordAnswerPolicy, '');
  }
  return {
    ...base,
    taskVersion: version,
    systemPrompt: [
      prompt.trim(),
      conversationAnswerRequirements,
      conversationTemporalRequirements,
    ].join(' '),
    createMessages(input) {
      return base.createMessages(input).map(message => {
        if (message.role !== 'user' || typeof message.content !== 'string')
          return message;
        const payload: unknown = JSON.parse(message.content);
        if (
          !isObject(payload) ||
          payload.answerRequirements !== conversationAnswerRequirements ||
          payload.temporalRequirements !== conversationTemporalRequirements
        )
          return message;
        delete payload.answerRequirements;
        delete payload.temporalRequirements;
        return { ...message, content: JSON.stringify(payload) };
      });
    },
  };
}

/** Choose a frozen profile from already admitted workflow inputs, not user/model text. */
export function scopeAppleConversationTask(
  task: Task,
  options: Pick<
    RagConversationRunOptions,
    'entryIntent' | 'targetVisitEvidence'
  > & {
    workflow: Pick<
      RagConversationRunOptions['workflow'],
      'provider' | 'execution' | 'tools'
    >;
  },
  initialEvidence: EvidenceBatch,
): Task {
  const { provider, execution, tools } = options.workflow;
  if (
    execution?.remoteProcessing !== false ||
    !isOnDeviceAppDataProvider(execution.providerId) ||
    execution.providerId !== provider?.id ||
    !Array.isArray(tools) ||
    !Object.hasOwn(bases, task.taskVersion)
  )
    return task;
  const allowed = execution.allowedScope;
  const available = tools.filter(
    tool =>
      provider.capabilities.toolCalling &&
      allowed.sourceKinds.includes(tool.sourceKind) &&
      allowed.sourceIds?.length !== 0,
  );
  const permitsSource = (id: string) =>
    allowed.sourceIds === undefined || allowed.sourceIds.includes(id);
  const { literature, web } = conversationToolDeclarations;
  const scope: ConversationInstructionScope = {
    record:
      available.some(tool => tool.sourceKind === 'personal_record') ||
      initialEvidence.items.some(item => item.sourceKind === 'personal_record'),
    literature:
      (available.some(tool => tool.id === literature.id) &&
        allowed.timeRange === undefined &&
        permitsSource(literatureSourceId)) ||
      initialEvidence.items.some(
        item =>
          item.sourceKind === 'external_medical' &&
          item.sourceId === literatureSourceId,
      ),
    web:
      (available.some(tool => tool.id === web.id) &&
        permitsSource(PUBLIC_WEB_SOURCE_ID)) ||
      initialEvidence.items.some(
        item =>
          item.sourceKind === 'external_medical' &&
          item.sourceId === PUBLIC_WEB_SOURCE_ID,
      ),
    generated:
      available.some(tool => tool.sourceKind === 'generated_artifact') ||
      initialEvidence.items.some(
        item => item.sourceKind === 'generated_artifact',
      ),
    possibility: options.entryIntent === 'possibilities',
    visit: !!options.targetVisitEvidence,
  };
  const profile = keys.map(key => (scope[key] ? '1' : '0')).join('');
  return scopedTask(task, scope, `79:${task.taskVersion}:${profile}`);
}

/** Only pinned, app-authored profiles can reconstruct a new protected task. */
export function restoreScopedAppleConversationTask(
  version: string,
): Task | undefined {
  const match = /^79:(75|76):([01]{6})$/u.exec(version);
  if (!match) return undefined;
  const base = bases[match[1]!];
  if (!base) return undefined;
  const scope = Object.fromEntries(
    keys.map((key, index) => [key, match[2]![index] === '1']),
  ) as ConversationInstructionScope;
  return scopedTask(base, scope, version);
}
