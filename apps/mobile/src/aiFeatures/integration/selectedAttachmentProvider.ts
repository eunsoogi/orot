import { isOnDeviceAppDataProvider } from '../../agent/execution/appDataModelAllowlist';
import { currentRecordingProtection } from '../../ragConversation/conversationRecordingPickerPage';
import type { RagConversationObserver } from '../../ragConversation/conversationObserver';
import type { RagConversationServiceDependencies } from './ragConversationServiceDependencies';
import {
  recordingSelectionRecipient,
  sameRecordingRecipient,
} from './recordingSelectionRecipient';
import type { SelectedLocalFile } from './selectedLocalFileEvidence';
import {
  selectedFileRouteCurrent,
  selectedFileSelection,
} from './selectedFileProvider';
import { guardSelectedRecordingProvider } from './selectedRecordingProvider';
import { resolveConversationSelection } from './conversationVoiceSelection';

/** Bind the selected source and originally authorized owner at native handoff. */
export function resolveSelectedAttachmentProvider(input: {
  readonly observer: RagConversationObserver;
  readonly file?: SelectedLocalFile;
  readonly current: () => boolean;
  readonly selectedAi: RagConversationServiceDependencies['selectedAi'];
}) {
  const { observer, file, current, selectedAi } = input;
  return resolveConversationSelection(observer, async () => {
    const resolved = file ? selectedFileSelection(file) : await selectedAi();
    const fileCurrent = () => !file || selectedFileRouteCurrent(file);
    // The source may only go to the recipient that the user picked it for.
    const recipientUnchanged = async () => {
      if (!(await currentRecordingProtection())) return false;
      const latest = await selectedAi();
      return (
        latest.provider.capabilities.toolCalling &&
        sameRecordingRecipient(
          recordingSelectionRecipient(resolved),
          recordingSelectionRecipient(latest),
        )
      );
    };
    const provider = guardSelectedRecordingProvider(
      resolved.provider,
      file?.protectedCurrent ?? recipientUnchanged,
      () =>
        current() &&
        fileCurrent() &&
        (Boolean(file) ||
          !isOnDeviceAppDataProvider(resolved.provider.id) ||
          resolved.onDeviceSelectionWitness?.isCurrent() === true),
    );
    return { ...resolved, provider, option: { ...resolved.option, provider } };
  });
}
