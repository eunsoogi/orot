import {
  isOnDeviceAnalysisSelection,
  isOnDeviceAppDataProvider,
} from '../../agent/execution/appDataModelAllowlist';
import { currentRecordingProtection } from '../../ragConversation/conversationRecordingPickerPage';
import type { RagConversationObserver } from '../../ragConversation/conversationObserver';
import type { RagConversationServiceDependencies } from './ragConversationServiceDependencies';
import {
  recordingSelectionRecipient,
  sameRecordingRecipient,
} from './recordingSelectionRecipient';
import type { SelectedLocalFile } from './selectedLocalFileTool';
import { guardSelectedRecordingProvider } from './selectedRecordingProvider';
import type { HoldRecordingRevision } from './recordingRevisionHold';
import { resolveConversationSelection } from './conversationVoiceSelection';

/** Bind the selected source and originally authorized owner at native handoff. */
export function resolveSelectedAttachmentProvider(input: {
  readonly observer: RagConversationObserver;
  readonly file?: SelectedLocalFile;
  readonly current: () => boolean;
  readonly selectedAi: RagConversationServiceDependencies['selectedAi'];
  readonly holdRevision?: HoldRecordingRevision;
  readonly needsConfirmation: boolean;
  readonly verifyParent: () => Promise<boolean>;
}) {
  const {
    observer,
    file,
    current,
    selectedAi,
    holdRevision,
    needsConfirmation,
    verifyParent,
  } = input;
  return resolveConversationSelection(observer, async () => {
    const resolved = await selectedAi();
    if (
      file &&
      (!isOnDeviceAnalysisSelection(resolved) ||
        resolved.onDeviceSelectionWitness?.isCurrent() !== true)
    )
      throw new Error('The selected on-device recipient changed.');
    const provider = guardSelectedRecordingProvider(
      resolved.provider,
      file?.protectedCurrent ?? currentRecordingProtection,
      () =>
        current() &&
        ((!file && !holdRevision) ||
          !isOnDeviceAppDataProvider(resolved.provider.id) ||
          resolved.onDeviceSelectionWitness?.isCurrent() === true),
      file
        ? async () =>
            (await file.protectedCurrent())
              ? {
                  current: () =>
                    current() &&
                    resolved.onDeviceSelectionWitness?.isCurrent() === true,
                  dispose() {},
                }
              : undefined
        : needsConfirmation && holdRevision
          ? async () => {
              if (!(await verifyParent())) return;
              const latest = await selectedAi();
              if (
                !latest.provider.capabilities.toolCalling ||
                !sameRecordingRecipient(
                  recordingSelectionRecipient(resolved),
                  recordingSelectionRecipient(latest),
                ) ||
                !current()
              )
                return;
              return holdRevision?.();
            }
          : holdRevision,
    );
    return { ...resolved, provider, option: { ...resolved.option, provider } };
  });
}
