import '../testSupport/mockReportReader';
import '../../../test-support/mocks/conversationExecution';
import { act, fireEvent, screen } from '@testing-library/react-native';
import { AccessibilityInfo, AppState } from 'react-native';
import { createRecordRepository } from '@orot/storage';
import type { AiFeatureLocalData } from '../../aiFeatures/integration/localData';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import { createHealthContextReader } from '../../healthEvidence/healthContext/reader';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { createGeneratedReportReader } from '../readers';
import { holdMockHealthSummaryProtection } from '../testSupport/standaloneHealthSummaryFixture';
import {
  fixture,
  mountOriginal,
  action,
  kept,
  setForegroundFixture,
  narrative,
} from '../testSupport/standalonePossibilityBookmarkFixture';
import {
  installReportAppState,
  reportNativeWitness,
} from '../../routes/testSupport/generatedReportPublicSourceFixture';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';

test('a new database connection displays the existing kept link without a new announcement', async () => {
  holdMockHealthSummaryProtection();
  const directory = mkdtempSync(join(tmpdir(), 'orot-kept-reopen-'));
  const path = join(directory, 'records.sqlite');
  const restore = setForegroundFixture();
  const announce = jest
    .spyOn(AccessibilityInfo, 'announceForAccessibility')
    .mockImplementation(() => {});
  try {
    const { f, original } = await fixture(path);
    try {
      expect(
        await f.storage.bookmarkDiseasePossibilities({
          id: original.id,
          revision: fingerprint(original),
          current: () => true,
        }),
      ).toBe(true);
    } finally {
      f.close();
    }
    const reopened = openSqliteTestDatabase(path);
    try {
      const storage = createConversationArtifactStorage(reopened.database);
      const data = jest.fn(
        async () =>
          ({
            readHealthContext: createHealthContextReader(reopened.database),
          }) as AiFeatureLocalData,
      );
      const reader = createGeneratedReportReader(reopened.database, {
        data,
        records: async () => createRecordRepository(reopened.database),
      });
      const view = await mountOriginal('pushed', reader);
      try {
        expect(await screen.findByText(narrative)).toBeTruthy();
        expect(
          await screen.findByRole('button', { name: kept }),
        ).toBeDisabled();
        expect(await storage.listSavedGeneratedReportReferences()).toHaveLength(
          1,
        );
        expect(announce).not.toHaveBeenCalled();
        expect(data).not.toHaveBeenCalled();
      } finally {
        await view.unmount();
      }
    } finally {
      reopened.close();
    }
  } finally {
    announce.mockRestore();
    restore();
    rmSync(directory, { recursive: true, force: true });
  }
});

test.each(['inline', 'pushed'] as const)(
  'write failure keeps retry enabled and a later actual commit announces once: %s',
  async mode => {
    holdMockHealthSummaryProtection();
    const { f, reader } = await fixture(':memory:');
    const restore = setForegroundFixture();
    const announce = jest
      .spyOn(AccessibilityInfo, 'announceForAccessibility')
      .mockImplementation(() => {});
    let fail = true;
    const run = f.db.transaction.bind(f.db);
    const fault = jest.spyOn(f.db, 'transaction').mockImplementation(work =>
      run(tx =>
        work({
          ...tx,
          async execute(query, values) {
            if (
              fail &&
              query.includes('INSERT INTO saved_disease_possibility_refs')
            )
              throw new Error('Synthetic failed physical insert.');
            return tx.execute(query, values);
          },
        }),
      ),
    );
    try {
      const view = await mountOriginal(mode, reader);
      try {
        await fireEvent.press(
          await screen.findByRole('button', { name: action }),
        );
        expect(
          await screen.findByText('원본 보고서를 확인할 수 없어요.'),
        ).toBeTruthy();
        expect(screen.getByRole('button', { name: action })).toBeEnabled();
        expect(announce).not.toHaveBeenCalled();
        expect(await f.storage.listSavedGeneratedReportReferences()).toEqual(
          [],
        );
        fail = false;
        await fireEvent.press(screen.getByRole('button', { name: action }));
        expect(
          await screen.findByRole('button', { name: kept }),
        ).toBeDisabled();
        expect(
          await f.storage.listSavedGeneratedReportReferences(),
        ).toHaveLength(1);
        expect(announce).toHaveBeenCalledTimes(1);
        expect(
          screen.queryByText('원본 보고서를 확인할 수 없어요.'),
        ).toBeNull();
      } finally {
        await view.unmount();
      }
    } finally {
      fault.mockRestore();
      announce.mockRestore();
      restore();
      f.close();
    }
  },
);

test('a stored link committed elsewhere after opening is idempotently acknowledged, without a new-save announcement', async () => {
  holdMockHealthSummaryProtection();
  const { f, reader, original } = await fixture(':memory:');
  const restore = setForegroundFixture();
  const announce = jest
    .spyOn(AccessibilityInfo, 'announceForAccessibility')
    .mockImplementation(() => {});
  try {
    const view = await mountOriginal('inline', reader);
    try {
      await screen.findByRole('button', { name: action });
      expect(
        await f.storage.bookmarkDiseasePossibilities({
          id: original.id,
          revision: fingerprint(original),
          current: () => true,
        }),
      ).toBe(true);
      const rows = await f.storage.listSavedGeneratedReportReferences();
      await fireEvent.press(screen.getByRole('button', { name: action }));
      expect(await screen.findByRole('button', { name: kept })).toBeDisabled();
      expect(await f.storage.listSavedGeneratedReportReferences()).toEqual(
        rows,
      );
      expect(announce).not.toHaveBeenCalled();
    } finally {
      await view.unmount();
    }
  } finally {
    announce.mockRestore();
    restore();
    f.close();
  }
});

test.each(['inline', 'pushed'] as const)(
  'kept state and physical row survive foreground and protected data transitions: %s',
  async mode => {
    const protection = reportNativeWitness();
    jest
      .mocked(conversationExecutionNative)
      .mockReturnValue(protection.adapter);
    const { f, original, reader } = await fixture(':memory:');
    const restore = setForegroundFixture();
    const move = installReportAppState();
    const announce = jest
      .spyOn(AccessibilityInfo, 'announceForAccessibility')
      .mockImplementation(() => {});
    try {
      expect(
        await f.storage.bookmarkDiseasePossibilities({
          id: original.id,
          revision: fingerprint(original),
          current: () => true,
        }),
      ).toBe(true);
      const view = await mountOriginal(mode, reader);
      try {
        const read = jest.spyOn(reader, 'read');
        expect(
          await screen.findByRole('button', { name: kept }),
        ).toBeDisabled();
        const body = screen.getByText(narrative);
        await move('background');
        await act(() => protection.set(false, true));
        expect(screen.getByText(narrative)).toBe(body);
        expect(screen.getByRole('button', { name: kept })).toBeDisabled();
        await act(() => protection.set(true, true));
        await move('active');
        expect(screen.getByText(narrative)).toBe(body);
        expect(screen.getByRole('button', { name: kept })).toBeDisabled();
        expect(
          await f.storage.listSavedGeneratedReportReferences(),
        ).toHaveLength(1);
        expect(announce).not.toHaveBeenCalled();
        expect(read).not.toHaveBeenCalled();
        read.mockRestore();
      } finally {
        await view.unmount();
      }
    } finally {
      announce.mockRestore();
      jest.mocked(AppState.addEventListener).mockRestore();
      restore();
      f.close();
    }
  },
);
