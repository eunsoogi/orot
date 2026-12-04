import { AppState } from 'react-native';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';

export function observeDailyReportSourceSheetReturn({
  canKeep,
  block,
  retire,
}: {
  canKeep(): boolean;
  block(value: boolean): void;
  retire(): void;
}) {
  let revision = 0;
  let suspended = false;
  const app = AppState.addEventListener('change', phase => {
    const request = ++revision;
    if (phase === 'inactive' || phase === 'background') {
      if (!canKeep()) return retire();
      suspended = true;
      block(true);
      return;
    }
    if (phase !== 'active') return retire();
    if (!suspended) return;
    if (!canKeep()) return retire();
    const confirm = async () => {
      const native = conversationExecutionNative();
      if (!native?.bridgeAvailable) return;
      const available = await native.protectedDataAvailable().catch(() => null);
      if (request !== revision || AppState.currentState !== 'active') return;
      if (!canKeep() || available === false) retire();
      else if (available === true && native.currentPhase?.() === 'active') {
        suspended = false;
        block(false);
      }
    };
    confirm().catch(() => undefined);
  });
  return () => {
    ++revision;
    app.remove();
  };
}
