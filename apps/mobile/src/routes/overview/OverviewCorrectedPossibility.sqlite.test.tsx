import { render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import {
  setup,
  date,
} from '../../storage/testSupport/conversationHistoryDisplayFixture';
import { registerOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import {
  installProtection,
  openFixture,
} from './testSupport/overviewPossibilityFixture';

jest.mock('../../ragConversation/conversationExecutionNative');
registerOverviewNativeSceneFixture();

test('the saved Possibility card reopens the committed body after a record correction', async () => {
  const fixture = await setup();
  const phase = AppState.currentState;
  AppState.currentState = 'active';
  installProtection();
  const { newStore, Screen, storage } = await openFixture({
    ...fixture,
    storage: fixture.summaryStorage,
  });
  const store = newStore();
  const send = jest.fn();
  let unmount: (() => Promise<void>) | undefined;
  try {
    const sections = [
      'Synthetic observation',
      'Possible explanation',
      'Evidence',
      'Unknowns',
      'Questions',
    ];
    const answer = sections.join('\n');
    let offset = 0;
    const ranges = sections.map(section => {
      const range = [offset, offset + section.length] as const;
      offset += section.length + 1;
      return range;
    });
    await fixture.save('saved-possibility', {
      answer,
      entryIntent: 'possibilities',
      sources: [fixture.personal],
      citations: [fixture.personal.reference],
      possibilityOriginal: {
        version: 1,
        revision: fingerprint([1, answer, ranges]),
        ranges,
      },
    });
    const original = {
      artifactId: 'saved-possibility',
      createdAt: date,
      lease: { id: 'selected', version: 0 },
      current: () => true,
      confirmProtected: async () => true,
    };
    const corrected = {
      ...fixture.inside,
      value: { kind: 'quantity' as const, amount: 82, unit: 'bpm' },
    };
    await fixture.repository.put('health_observation', corrected);
    expect(await storage.readSavedPossibilityDetail(original)).toMatchObject({
      savedArtifact: { answer },
    });
    expect(await storage.readPossibilityOriginal(original)).toBeNull();
    await store.attachExisting('selected', 0, date);
    ({ unmount } = await render(<Screen store={store} send={send} />));
    expect(await screen.findByText(sections[0]!)).toBeVisible();
    await unmount();
    unmount = undefined;
    await fixture.repository.delete('health_observation', corrected.id);
    ({ unmount } = await render(<Screen store={store} send={send} />));
    await screen.findByText(
      /저장된 질병 가능성 보고서가 없어요|질병 가능성 보고서를 불러오지 못했어요/,
    );
    expect(screen.queryByText(sections[0]!)).toBeNull();
    expect(await storage.readSavedPossibilityDetail(original)).toBeNull();
    expect(send).not.toHaveBeenCalled();
  } finally {
    await unmount?.();
    store.dispose();
    AppState.currentState = phase;
    fixture.close();
  }
});
