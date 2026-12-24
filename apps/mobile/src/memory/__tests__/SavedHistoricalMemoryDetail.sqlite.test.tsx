import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/ownedMemoryDatabase';
import '../testSupport/mockHistoricalMemoryDetail';
import { openOwnedHistoricalMemoryFixture as historicalMemoryFixture } from '../testSupport/ownedHistoricalMemoryFixture';
import { historicalMemoryBoundaryCases } from '../testSupport/historicalMemoryBoundaryCases';
import { act, render, screen } from '@testing-library/react-native';
import { createAgentMemory, listSavedMemories } from '@orot/agent-memory';
import { openLocalAgentMemoryDatabase } from '../../storage/secureDatabase';
import { notifyLocalSourceDeleted } from '../../storage/localDataClearEvents';
import { loadSavedLocalMemories } from '../savedLocalMemories';
import { SavedMemoryDetail } from '../SavedMemoryDetail';
import { resumeStatementMemoryAfterRead } from '../resumeStatementMemoryAfterRead';
import {
  checkProtection,
  resetHistoricalProtectionMock,
  invalidateHistoricalMemoryFixture,
} from '../testSupport/historicalMemoryFixture';
beforeEach(resetHistoricalProtectionMock);
/** The memory is still the person's own readable row. Only its proof is gone. */
const storedBoundaries = new Set<string>([
  'explicit record tombstone',
  'explicit source tombstone',
  'forged text',
  'mismatched appointment',
  'non-owner review',
  'orphan source identity',
  'replacement missing attestation',
  'replacement different parent revision',
]);
async function verifyHistoricalReview(laterReview: boolean) {
  const file = await historicalMemoryFixture(laterReview);
  const text = file.retained.text;
  try {
    expect(await listSavedMemories(file.storage)).toEqual([]);
    expect(await loadSavedLocalMemories()).toMatchObject([
      { text, historicalSnapshot: true },
    ]);
    const view = await render(<SavedMemoryDetail memoryId={file.id} />);
    try {
      expect(
        (await screen.findByTestId('saved-memory-verbatim')).props.children,
      ).toBe(text);
      expect(
        screen.getByText(
          '지금 확인할 수 없는 출처가 있어 저장된 내용만 표시해요. AI는 이 기억을 재사용하지 않아요.',
        ),
      ).toBeTruthy();
      expect(screen.queryByText(/연결된 출처/)).toBeNull();
      expect(screen.queryByRole('link')).toBeNull();
      expect(
        screen.getByTestId('saved-memory-verbatim').props.selectable,
      ).toBeFalsy();
      // The selected detail asks no app-side protection witness.
      expect(checkProtection).not.toHaveBeenCalled();
      expect(resumeStatementMemoryAfterRead).not.toHaveBeenCalled();
      expect(createAgentMemory).not.toHaveBeenCalled();
      expect(await listSavedMemories(file.storage)).toEqual([]);
      await expect(file.requireCurrentEvidence()).rejects.toThrow('parent');
      expect(
        (await file.db.execute('SELECT record_json FROM agent_memory_records'))
          .rows,
      ).toEqual([{ record_json: file.raw }]);
      await act(async () => {
        await file.db.execute(
          'INSERT INTO source_deletion_tombstones(source_id) VALUES (?)',
          [file.sourceId],
        );
        notifyLocalSourceDeleted('local', new Set([file.sourceId]));
      });
      expect(screen.queryByTestId('saved-memory-verbatim')).toBeNull();
      expect(
        screen.getByText('기록이 변경되어 기억을 다시 불러와야 해요.'),
      ).toBeTruthy();
    } finally {
      await view.unmount();
    }
  } finally {
    file.close();
  }
}
test.each([false, true])(
  'reads exact historical review (replacement: %s)',
  verifyHistoricalReview,
);

test.each(historicalMemoryBoundaryCases)(
  'a review that this device cannot prove shows only text that is still stored: %s',
  async boundary => {
    const file = await historicalMemoryFixture(
      boundary.startsWith('replacement '),
    );
    try {
      if (boundary === 'locked open') {
        jest
          .mocked(openLocalAgentMemoryDatabase)
          .mockRejectedValue(new Error('locked'));
      } else {
        await invalidateHistoricalMemoryFixture(file, boundary);
      }
      const view = await render(<SavedMemoryDetail memoryId={file.id} />);
      try {
        expect(openLocalAgentMemoryDatabase).toHaveBeenCalled();
        if (boundary === 'locked open') {
          expect(
            await screen.findByText(
              '기억을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.',
            ),
          ).toBeTruthy();
        } else if (storedBoundaries.has(boundary)) {
          expect(
            (await screen.findByTestId('saved-memory-verbatim')).props.children,
          ).toBe(
            boundary === 'forged text'
              ? 'Unowned fabricated prose'
              : file.retained.text,
          );
          expect(
            screen.getByTestId('saved-memory-historical-context'),
          ).toBeTruthy();
          expect(screen.getByTestId('saved-memory-review-again')).toBeTruthy();
        } else {
          expect(
            await screen.findByText(
              /이 기억의 저장된 내용을 표시할 수 없어요|이 기억은 더 이상 볼 수 없어요/,
            ),
          ).toBeTruthy();
        }
        if (!storedBoundaries.has(boundary))
          expect(screen.queryByTestId('saved-memory-verbatim')).toBeNull();
        expect(await listSavedMemories(file.storage)).toEqual([]);
        expect(resumeStatementMemoryAfterRead).not.toHaveBeenCalled();
        expect(createAgentMemory).not.toHaveBeenCalled();
      } finally {
        await view.unmount();
      }
    } finally {
      file.close();
    }
  },
);
