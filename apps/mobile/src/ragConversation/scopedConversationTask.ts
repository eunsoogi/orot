import type { EvidenceBatch, TaskResponderContract } from '@orot/agent-runtime';
import { recordFirstResponsePrompt } from '../agent/execution/recordFirstResponsePrompt';
import { observedRecordAnswerPolicy } from '../agent/execution/observedRecordAnswerPolicy';
import { conversationToolDeclarations } from '../conversationTools/conversationToolDeclarations';
import { supportsGuidedNumericOperation } from '../conversationTools/guidedHealthPeriod';
import { PUBLIC_WEB_SOURCE_ID } from '../externalMedicalEvidence/publicWebSources';
import {
  conversationAnswerRequirements,
  conversationTemporalRequirements,
  scopedConversationInstructions,
  type ConversationInstructionScope,
} from './conversationInstructionBlocks';
import {
  compactEvidenceLookupTask,
  freshCompactOrdinaryConversationTask,
  ordinaryEvidenceLookupTask,
  orderedCompactEvidenceLookupTask,
  orderedEvidenceLookupTask,
} from './compactOrdinaryConversation';
import { bindPossibilityClinicalRelevance } from './possibilityClinicalRelevance';
import type { LocalEvidenceIdentityResolver } from '../aiFeatures/integration/deletionAwareEvidence';
import {
  restoreGuidedLookup,
  restorePrefixedLookup,
  scopedGuidedLookupPrompt,
} from './guidedLookupTask';
import { scopedConversationVersion } from './scopedConversationVersion';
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
  '84': ordinaryEvidenceLookupTask,
  '85': compactEvidenceLookupTask,
  '84-ordered': orderedEvidenceLookupTask,
  '85-ordered': orderedCompactEvidenceLookupTask,
};
const literatureSourceId = 'europe-pmc';
const savedPageTools: ReadonlySet<string> = new Set([
  conversationToolDeclarations.summaries.id,
  conversationToolDeclarations.conversations.id,
  conversationToolDeclarations.research.id,
]);
const scopedOwners = new WeakMap<
  Task,
  (resolve: LocalEvidenceIdentityResolver) => Task
>();

function scopeBase(version: string) {
  return Object.hasOwn(bases, version)
    ? bases[version]
    : (restoreGuidedLookup(version) ?? restorePrefixedLookup(version));
}

function scopedTask(
  base: Task,
  scope: ConversationInstructionScope,
  version: string,
  includeGeneratedPagination = true,
): Task {
  let prompt = scopedConversationInstructions(
    base.systemPrompt,
    scope,
    scopedGuidedLookupPrompt(base.taskVersion),
    includeGeneratedPagination,
  );
  if (!scope.record) {
    prompt = prompt
      .replace(recordFirstResponsePrompt, '')
      .replace(observedRecordAnswerPolicy, '');
  }
  const task: Task = {
    ...base,
    taskVersion: version,
    systemPrompt: prompt.trim(),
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
  scopedOwners.set(task, resolve => {
    const bound = bindPossibilityClinicalRelevance(base, resolve);
    return bound === base
      ? task
      : scopedTask(bound, scope, version, includeGeneratedPagination);
  });
  return task;
}

/** Choose a frozen profile from already admitted workflow inputs, not user/model text. */
export function scopeConversationTask(
  task: Task,
  options: Pick<
    RagConversationRunOptions,
    'entryIntent' | 'targetVisitEvidence'
  > & {
    workflow: Pick<
      RagConversationRunOptions['workflow'],
      'execution' | 'tools'
    >;
  },
  initialEvidence: EvidenceBatch,
): Task {
  const { execution, tools } = options.workflow;
  if (
    !scopedConversationVersion(`79:${task.taskVersion}:000000`) ||
    !execution?.allowedScope ||
    !Array.isArray(tools) ||
    !scopeBase(task.taskVersion)
  )
    return task;
  const allowed = execution.allowedScope;
  const available = tools.filter(
    tool =>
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
  // The frozen profile separates retained provenance from paged tool guidance.
  const omitGeneratedPagination =
    scope.generated &&
    !available.some(
      tool =>
        tool.sourceKind === 'generated_artifact' && savedPageTools.has(tool.id),
    );
  // Freeze the new tool contract for fresh turns without changing any stored
  // compact-string declaration or prompt. It is shared across providers.
  const legacyVersion = `79:${task.taskVersion}:${profile}${omitGeneratedPagination ? ':no-page' : ''}`;
  const numericVersion = legacyVersion + ':typed-operation';
  const version =
    scopedConversationVersion(numericVersion) &&
    available.some(supportsGuidedNumericOperation)
      ? numericVersion
      : legacyVersion;
  return scopedTask(task, scope, version, !omitGeneratedPagination);
}

/** Only pinned, app-authored profiles can reconstruct a new protected task. */
export function restoreScopedConversationTask(
  version: string,
): Task | undefined {
  const match = scopedConversationVersion(version);
  if (!match) return undefined;
  const base = scopeBase(match.base);
  if (!base) return undefined;
  const scope = Object.fromEntries(
    keys.map((key, index) => [key, match.profile[index] === '1']),
  ) as ConversationInstructionScope;
  return scopedTask(base, scope, version, !match.omitGeneratedPagination);
}

/** Cold restoration binds only the underlying clinical task and keeps the saved prompt identity. */
export function bindScopedConversationTask(
  task: Task,
  resolve: LocalEvidenceIdentityResolver,
) {
  return (
    scopedOwners.get(task)?.(resolve) ??
    bindPossibilityClinicalRelevance(task, resolve)
  );
}
