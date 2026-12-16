import { Platform } from 'react-native';
import { optionalNativeModule } from '../native/requireNativeModule';

interface RecentRecordFocusPort {
  focusedRow(scope: number, rows: readonly number[]): Promise<number | null>;
}

/** Returns a local ordinal only. No record identifiers or OS focus changes. */
export async function focusedRecentRecordOrdinal(
  scope: number | null,
  rows: readonly number[],
) {
  if (Platform.OS !== 'ios' || !scope || rows.length === 0 || rows.length > 5)
    return null;
  try {
    const port = optionalNativeModule<RecentRecordFocusPort>(
      'RecentRecordFocusModule',
    );
    const result = (await port?.focusedRow(scope, rows)) ?? null;
    return result !== null &&
      Number.isInteger(result) &&
      result >= 0 &&
      result < rows.length
      ? result
      : null;
  } catch {
    return null;
  }
}
