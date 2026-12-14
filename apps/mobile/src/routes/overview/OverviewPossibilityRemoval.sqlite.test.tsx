import { act, cleanup, screen, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
import {
  ownedPossibilityFixture,
  savedAnswer,
} from '../../generatedReports/testSupport/ownedPossibilityFixture';
import { OverviewPossibilityArtifact } from './OverviewPossibilityArtifact';
import { detail } from './testSupport/overviewRemovalHost';
import { registerOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';

jest.mock('../../generatedReports/readers', () => ({
  ...jest.requireActual('../../generatedReports/readers'),
  openGeneratedReportReader: jest.fn(),
}));
jest.mock('../../encounterReview/localEncounterProtection');
jest.mock('../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));
registerOverviewNativeSceneFixture();

test.each([
  'commit',
  'lock',
  'stale',
  'foreign',
  'refocus',
  'earlier',
  'linked',
  'preview',
])('Overview Possibility removal: %s', async outcome => {
  const phase = AppState.currentState;
  const f = await ownedPossibilityFixture();
  try {
    const page = detail(f.protectedDatabase);
    if (outcome === 'linked')
      await f.db.execute(
        "INSERT INTO conversation_request_sources(request_id,source_id) VALUES('target','linked')",
      );
    const original = await f.body();
    const saved = await f.overview(
      outcome === 'earlier' ? 'foreign' : 'selected',
    );
    if (!saved) throw Error('Missing synthetic original');
    await page.show(
      <OverviewPossibilityArtifact
        displayOnly={outcome === 'preview'}
        artifact={{
          state: 'ready',
          detail: saved,
          canAct: () => true,
          canCreate: false,
          create: jest.fn(),
        }}
      />,
    );
    await waitFor(() => expect(screen.getByText(savedAnswer)).toBeVisible());
    if (['earlier', 'linked', 'preview'].includes(outcome)) {
      expect(page.action()).toBeUndefined();
      expect(await f.body()).toEqual(original);
      return;
    }
    const first = await page.prompt();
    await act(async () => first[0]?.onPress?.());
    expect(await f.body()).toEqual(original);
    const buttons = await page.prompt(1);
    await act(async () => first[1]?.onPress?.());
    expect(await f.body()).toEqual(original);
    if (outcome === 'lock') page.confirm.mockResolvedValue(false);
    if (outcome === 'foreign') f.replaceOwner();
    if (outcome === 'refocus') page.refocus();
    if (outcome === 'stale')
      await f.db.execute(
        "UPDATE conversation_artifact_sessions SET version=version+1 WHERE id='selected'",
      );
    await act(async () => {
      buttons[1]?.onPress?.();
      buttons[1]?.onPress?.();
    });
    if (outcome === 'commit') {
      await waitFor(() => expect(page.back).toHaveBeenCalledTimes(1));
      await f.verifyDeletion();
    } else {
      if (outcome === 'lock' || outcome === 'stale')
        await waitFor(() => expect(page.alert).toHaveBeenCalledTimes(3));
      expect(page.back).not.toHaveBeenCalled();
      expect(await f.body()).toEqual(original);
    }
  } finally {
    await cleanup();
    f.close();
    AppState.currentState = phase;
    jest.restoreAllMocks();
  }
});
