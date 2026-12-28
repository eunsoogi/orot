import '../../../../test-support/mocks/unlockedDevice';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { createNativeProtectedDataWitness } from '../../../storage/nativeProtectedData';
import { EvidenceSourceDetailScreen } from '../EvidenceSourceDetailScreen';
import { useState } from 'react';
import type { EvidenceReference } from '@orot/agent-runtime';
import { createDailyReportSourceRouting } from '../dailyReportSources';
import { createDailyReportFeature } from '../dailyReportFeature';
import { DailyReportSourceLinks } from '../DailyReportSourceLinks';
import { calendarCitationData } from '../../../storage/testSupport/savedCalendarCitations';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';

jest.mock('../../../storage/nativeProtectedData', () => ({
  ...jest.requireActual('../../../storage/nativeProtectedData'),
  createNativeProtectedDataWitness: jest.fn(),
}));

import { createDailyReportStorage } from '../../../storage/dailyReportStorage';
import { dailyReportRecoveryFixture } from '../../../storage/testSupport/dailyReportRecoveryFixture';
import {
  openPhotoAnalysis,
  firstJPEG,
  secondJPEG,
  photoId,
} from '../../../healthEvidence/testSupport/conversationPhotoAnalysisFixture';

test('reopens the exact claimed Daily supplemental source from the real revision store', async () => {
  const f = await openPhotoAnalysis();
  const signal = new AbortController().signal;
  try {
    // The photo fixture owns this guarded database and installs its native test port.
    const { isCurrentLocalAgentMemoryDatabase, openLocalAgentMemoryDatabase } =
      require('../../../storage/secureDatabase') as typeof import('../../../storage/secureDatabase');
    const database = await openLocalAgentMemoryDatabase();
    const { candidate } = await dailyReportRecoveryFixture(database);
    const submittedAt = '2035-01-01T03:00:00.000Z';
    await f.add('3', [firstJPEG, secondJPEG], 2, submittedAt);
    const photo = {
      source: 'conversation_image',
      recordId: photoId('3') + '#2',
      revision: 'sent-jpeg-v1',
      occurrence: { startInclusive: submittedAt },
      ingestedAt: submittedAt,
    } as const;
    const context = {
      ...candidate.context,
      sourceSnapshot: {
        ...candidate.context.sourceSnapshot,
        records: [...candidate.context.sourceSnapshot.records, photo],
      },
    };
    const report = {
      ...candidate.result.report,
      supportedContext: [
        {
          section: 'history',
          text: 'Synthetic attachment: saved observation',
          sourceReferences: [
            { source: photo.source, recordId: photo.recordId },
          ],
        },
      ],
    };
    const save = await createDailyReportStorage(database).save(
      {
        ...candidate,
        context,
        result: { status: 'completed', report },
      },
      signal,
    );
    expect(save.status).toBe('saved');
    const authorize = jest.fn(async () => 'authorized' as const);
    const feature = createDailyReportFeature({ authorize }, {});
    const data = Object.assign(calendarCitationData(database), {
      isCurrentDatabase: () => isCurrentLocalAgentMemoryDatabase(database),
    });
    const routing = createDailyReportSourceRouting({
      data: async () => data,
      report: feature,
      registry: new LocalEvidenceReferenceRegistry(),
    });
    const initial = await feature.lookup(
      context.identity,
      signal,
      'saved-source',
    );
    if (initial.status !== 'saved') throw new Error('No saved revision');
    expect(initial.presentationOwner?.()).toBe(true);
    const { runId, revision } = initial;
    let protectedData = true;
    jest.mocked(createNativeProtectedDataWitness).mockReturnValue({
      isForeground: () => true,
      confirmAvailable: async () => protectedData,
      readAvailability: async () => protectedData,
      subscribeToLoss: () => () => {},
    });

    function ReadSource() {
      const [selected, open] = useState<EvidenceReference>();
      return selected ? (
        <EvidenceSourceDetailScreen
          sheet
          reference={selected}
          readSource={routing.readSource}
          onBack={() => open(undefined)}
        />
      ) : (
        <DailyReportSourceLinks
          identity={context.identity}
          runId={runId}
          revision={revision}
          resolve={routing.dailyReportSources}
          onOpen={open}
          onStale={jest.fn()}
          testIDPrefix="synthetic-daily"
        />
      );
    }
    const view = await render(<ReadSource />);
    try {
      expect(f.read).not.toHaveBeenCalled();
      await fireEvent.press(screen.getByTestId('synthetic-daily-sources'));
      const control = await screen.findByRole('button', {
        name: /Synthetic attachment: saved observation/u,
      });
      expect(f.read).not.toHaveBeenCalled();
      await fireEvent.press(control);
      expect(await screen.findByText('saved observation')).toBeVisible();
      expect(
        (await screen.findByTestId('ai-feature-source-conversation-photo'))
          .props.source,
      ).toEqual({ uri: 'data:image/jpeg;base64,' + secondJPEG });
      expect(f.read).toHaveBeenCalledTimes(1);
      expect(authorize).not.toHaveBeenCalled();

      await act(async () => {
        await f.remove('3');
      });
      const deleted = await routing.dailyReportSources(
        context.identity,
        initial.runId,
        initial.revision,
        signal,
        'presentation',
      );
      expect(deleted.status).toBe('current');
      if (deleted.status !== 'current' || !('presentation' in deleted))
        throw new Error('Expected the saved report to remain available');
      expect(deleted.presentation).toBeDefined();
      expect(deleted.presentation?.documentLabels?.flat() ?? []).not.toContain(
        'Synthetic attachment: saved observation',
      );
      expect(f.read).toHaveBeenCalledTimes(1);

      protectedData = false;
      jest.mocked(isCurrentLocalAgentMemoryDatabase).mockReturnValue(false);
      expect(initial.presentationOwner?.()).toBe(false);
      expect(
        (await feature.lookup(context.identity, signal, 'saved-source')).status,
      ).toBe('error');
      expect(f.read).toHaveBeenCalledTimes(1);
    } finally {
      await view.unmount();
    }
  } finally {
    f.close();
  }
});
