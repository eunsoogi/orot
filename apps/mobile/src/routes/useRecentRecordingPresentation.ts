import { useState } from 'react';
import type { useRecordingSelection } from '../recording/RecordingSelectionContext';
import type { RecentRecordingMetadata } from './RecentRecordingMetadataRefresh';

type Selection = ReturnType<typeof useRecordingSelection>['selection'];

/** What the last refresh said about the selected recording. */
export function useRecentRecordingPresentation(selection: Selection) {
  const [presentation, setPresentation] = useState<{
    owner: Selection;
    value: RecentRecordingMetadata;
    durationMs: number | null;
  }>();
  const publish = (value: RecentRecordingMetadata) =>
    setPresentation(previous => {
      // A failed retry is not permission to restore panels hidden by a deletion.
      if (
        previous?.owner === selection &&
        value.status === 'unavailable' &&
        previous?.value.status === 'missing'
      )
        return previous;
      return {
        owner: selection,
        value,
        durationMs:
          value.status === 'ready'
            ? value.durationMs
            : previous?.owner === selection
              ? previous.durationMs
              : (selection?.summary.durationMs ?? null),
      };
    });
  return { presentation, publish };
}
