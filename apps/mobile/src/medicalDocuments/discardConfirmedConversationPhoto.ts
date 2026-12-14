import { optionalConversationStoredPhotoModule } from '../ragConversation/conversationStoredPhotoNativeModule';
import { serializeFileOperation } from './medicalDocumentNativeBridge';
import {
  canUseMedicalDocumentGeneration,
  currentMedicalDocumentGeneration,
  discardMedicalDocumentFromLifecycle,
} from './medicalDocumentLifecycle';

/** Share the original-file queue with import and deletion; only a native receipt proves absence. */
export function discardConfirmedConversationPhoto(
  sourceId: string,
): Promise<boolean> {
  const generation = currentMedicalDocumentGeneration();
  return serializeFileOperation(async () => {
    if (!canUseMedicalDocumentGeneration(generation)) return false;
    const cleanup = optionalConversationStoredPhotoModule();
    if ((await cleanup?.discardConfirmedSource?.(sourceId)) !== true)
      return false;
    discardMedicalDocumentFromLifecycle(sourceId);
    return true;
  });
}
