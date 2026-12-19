import {
  bindNativeReportContext,
  nativeReportContext,
  type MultiAgentWorkflowOptions,
} from '@orot/agent-runtime';
import { requestsRoutedPossibilityReport } from '../../ragConversation/structuredPossibilityReport';
import { selectedAppleReportContext } from './selectedAppleReportContext';

const legacy = 'rag-cold-v1';
const native = 'rag-cold-native-report-output-v2';
export const coldRagFactoryVersions = { legacy, native } as const;

type Mode = typeof legacy | typeof native;
export function coldRagFactoryVersion(
  options: MultiAgentWorkflowOptions<unknown>,
): Mode {
  if (
    requestsRoutedPossibilityReport(options) &&
    !options.photoInput &&
    nativeReportContext(options.provider, options.execution)
  )
    return native;
  return legacy;
}

/** A saved recipe is not a request or grant. Validate the selected adapter
 * again; the returned capability is used only after the durable cold claim. */
export function coldNativeReportAdmission(
  required: boolean,
  selected: Parameters<typeof selectedAppleReportContext>[0],
  {
    execution,
    provider,
  }: Pick<MultiAgentWorkflowOptions<unknown>, 'execution' | 'provider'>,
) {
  if (!required) return;
  const fresh = selectedAppleReportContext(selected);
  if (
    !fresh ||
    fresh.providerId !== execution.providerId ||
    fresh.modelId !== execution.modelId ||
    fresh.capabilities !== provider.capabilities ||
    execution.recipient !== selected.recipient ||
    execution.remoteProcessing !== selected.remoteProcessing
  )
    throw new Error('Cold report generation selection changed.');
  return {
    current(current: Parameters<typeof selectedAppleReportContext>[0]) {
      const proof = selectedAppleReportContext(current);
      return (
        !!proof &&
        proof.route === fresh.route &&
        proof.capabilities === fresh.capabilities &&
        proof.providerId === fresh.providerId &&
        proof.modelId === fresh.modelId &&
        current.recipient === execution.recipient
      );
    },
    bind: () => bindNativeReportContext(execution, fresh),
  };
}
