import { NativeModules } from 'react-native';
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
    const cleanup = NativeModules.ConversationStoredPhotoModule as
      { discardConfirmedSource?(id: string): Promise<unknown> } | undefined;
    if ((await cleanup?.discardConfirmedSource?.(sourceId)) !== true)
      return false;
    discardMedicalDocumentFromLifecycle(sourceId);
    return true;
  });
}
