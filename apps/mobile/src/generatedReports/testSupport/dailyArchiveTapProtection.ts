import { AppState } from 'react-native';
import * as nativeOwner from '../../ragConversation/conversationExecutionNativeModule';
import { tapCatalogRow } from '../retainedReportTap';
import type { GeneratedReportReader, GeneratedReportRow } from '../types';

/** Change just the native generation after the original lease was bound. The
 * real archive tap and stock local protection wrapper decide whether to open. */
export async function attemptRejectedDailyArchiveRenewal(
  row: GeneratedReportRow,
  reader: GeneratedReportReader,
  current: () => boolean,
  nextGeneration: string | null,
) {
  const activity = AppState.currentState;
  AppState.currentState = 'active';
  const sample = jest
    .fn<Promise<string | null>, []>()
    .mockResolvedValueOnce('00000000-0000-4000-8000-000000000001')
    .mockResolvedValue(nextGeneration);
  const witness = jest
    .spyOn(nativeOwner, 'optionalConversationExecutionModule')
    .mockReturnValue({
      encounterProtectedDataGeneration: sample,
    } as NonNullable<
      ReturnType<typeof nativeOwner.optionalConversationExecutionModule>
    >);
  try {
    const opened = jest.fn();
    await tapCatalogRow(
      row,
      async () => reader,
      current,
      opened,
      () => {},
      () => false,
    );
    return { opened, sample };
  } finally {
    witness.mockRestore();
    AppState.currentState = activity;
  }
}
