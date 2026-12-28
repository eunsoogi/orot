import { Platform } from 'react-native';
import { optionalNativeModule } from '../native/requireNativeModule';
import type { RecentConversationTapRevision } from './recentConversationTapRevision';
import type { GeneratedReportKind, GeneratedReportRow } from './types';

type Selection = RecentConversationTapRevision &
  Pick<GeneratedReportRow, 'id' | 'createdAt'> & {
    readonly kind: GeneratedReportKind;
    readonly anchor: string;
  };

export type ShareResult = 'completed' | 'cancelled' | 'unavailable';

/** No caller-supplied path, text, URL, or recording capability can be exported. */
interface ConversationShareNative {
  prepare(selection: Selection): Promise<string | null>;
  present(token: string, answerDigest: string): Promise<ShareResult>;
  retire(token: string): void;
}

export function conversationShareNative() {
  if (Platform.OS !== 'ios') return;
  const owner = optionalNativeModule<ConversationShareNative>(
    'OrotConversationMaterialShare',
  );
  if (
    typeof owner?.prepare === 'function' &&
    typeof owner.present === 'function' &&
    typeof owner.retire === 'function'
  )
    return owner;
}
