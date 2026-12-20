import type {
  EvidenceBatch,
  MultiAgentWorkflowOptions,
} from '@orot/agent-runtime';
import type { JsonObject } from '@orot/model-runtime';
import type { RagConversationObserver } from '../../ragConversation/conversationObserver';
import type { ConversationColdResumeDescriptor } from '../../storage/conversationColdResumeDescriptor';
import {
  routedPossibilityAnalysisBaseVersion,
  routedPossibilityTaskVersion,
} from '../../ragConversation/compactRoutedPossibilityPrompt';
import { usesOverviewConsultedResult } from '../../ragConversation/routedPossibilityExperimentOwners';
import { routedPossibilityMatchesRequest } from '../../ragConversation/consultedPossibilityWire';
import { restoreConversationTask } from '../../ragConversation/conversationTaskVersions';
import {
  assertColdRagFactoryState,
  COLD_RAG_FACTORY_VERSION,
} from './coldRagConversationState';
import type { RagConversationServiceDependencies } from './ragConversationServiceDependencies';
import { readColdPhotoBinding } from './coldPhotoBinding';
import { coldRagFactoryVersions } from './coldNativeReportOutput';
import { requestsRoutedPossibilityReport } from '../../ragConversation/structuredPossibilityReport';

export interface ColdRagInput {
  descriptor: ConversationColdResumeDescriptor;
  dependencies: RagConversationServiceDependencies;
  observer?: RagConversationObserver;
  signal: AbortSignal;
  readKnownCallIds(): Promise<readonly string[]>;
}

/** Admit only the exact saved invocation before resolving provider, source or execution adapters. */
export function restoreColdRagInvocation({
  descriptor: d,
  signal,
  observer,
}: Pick<ColdRagInput, 'descriptor' | 'signal' | 'observer'>) {
  const saved = d.reconstruction;
  const nativeReportOutput =
    saved.factoryVersion === coldRagFactoryVersions.native;
  if (
    signal.aborted ||
    (!nativeReportOutput && saved.factoryVersion !== COLD_RAG_FACTORY_VERSION)
  )
    throw new Error('Unsupported cold conversation factory.');
  assertColdRagFactoryState(saved);
  const original = saved.invocation as unknown as {
    request: string;
    context: JsonObject;
    initialEvidence: EvidenceBatch;
    initialSearch: MultiAgentWorkflowOptions['initialSearch'];
    photo: null;
    task: {
      taskType: string;
      taskVersion: string;
      analysisClinicalVersion?: unknown;
    };
  };
  if (!original || typeof original !== 'object' || !original.task)
    throw new Error('Cold invocation snapshot missing.');
  const routedAnalysis = routedPossibilityTaskVersion(
    original.task.taskVersion,
  );
  // A process restart cannot prove settlement of a live native tool producer.
  if (usesOverviewConsultedResult(routedAnalysis))
    throw new Error('Start a fresh Overview analysis.');
  const clinicalVersion = routedPossibilityAnalysisBaseVersion(original.task);
  if (
    routedAnalysis &&
    (!clinicalVersion ||
      !routedPossibilityMatchesRequest(routedAnalysis, {
        context: original.context,
      }))
  )
    throw new Error('Unsupported cold analysis identity.');
  const task = restoreConversationTask(
    clinicalVersion
      ? { taskType: original.task.taskType, taskVersion: clinicalVersion }
      : original.task,
    d.exactInput,
  );
  if (!task || original.request !== d.request)
    throw new Error('Unsupported cold task or photo.');
  const photo = readColdPhotoBinding(d, observer?.confirmPhotoResume);
  if (routedAnalysis && photo)
    throw new Error('Unsupported cold analysis photo.');
  if (
    nativeReportOutput &&
    (photo || !requestsRoutedPossibilityReport(original))
  )
    throw new Error('Unsupported cold report generation recipe.');
  const admittedAnalysis =
    routedAnalysis === undefined
      ? undefined
      : routedPossibilityTaskVersion(routedAnalysis);
  if (routedAnalysis !== undefined && admittedAnalysis === undefined)
    throw new Error('Unsupported cold analysis identity.');
  return {
    saved,
    original,
    routedAnalysis: admittedAnalysis,
    nativeReportOutput,
    task,
    photo,
  } as const;
}
