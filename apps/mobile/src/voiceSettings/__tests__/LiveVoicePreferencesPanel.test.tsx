import {
  chooseSystemOption,
  systemChoices,
} from '../../layout/testSupport/systemSelectionTestSupport';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { Settings } from 'react-native';
import { LiveVoicePreferencesPanel } from '../LiveVoicePreferencesPanel';
import { createLiveVoicePreferenceStore } from '../liveVoicePreferenceStore';
import {
  catalogVoiceLanguage,
  snapshotForNextCall,
} from '../liveVoicePreferences';

jest.mock('react-native/Libraries/Settings/Settings', () => ({
  __esModule: true,
  default: { get: jest.fn() },
}));

test('saved language and compact filtered voice drafts are applied only by sidebar Save', async () => {
  let stored: unknown;
  const write = jest.fn(async value => {
    stored = value;
  });
  const store = createLiveVoicePreferenceStore({
    currentOwner: async () => 'synthetic-owner',
    read: async () => stored,
    write,
  });
  const draft = jest.fn();
  const props = {
    store,
    ready: true,
    authorityRevision: 1,
    onDraftChange: draft,
    systemLanguage: 'en' as const,
  };
  const view = await render(<LiveVoicePreferencesPanel {...props} />);
  const select = await screen.findByRole('button', { name: '목소리' });
  expect(select.props.accessibilityValue).toEqual({ text: '기본값 (Marin)' });
  expect(screen.queryByRole('radio')).toBeNull();
  expect(
    screen.getByRole('button', { name: '목소리 언어' }).props
      .accessibilityValue,
  ).toEqual({
    text: '영어',
  });
  expect(screen.queryByText('저장', { exact: true })).toBeNull();
  const voices = systemChoices('live-voice-voice');
  expect(voices.some(choice => choice.label === '노을 (한국어)')).toBe(false);
  expect(
    voices.find(choice => choice.label === '기본값 (Marin)')?.checked,
  ).toBe(true);
  await chooseSystemOption('live-voice-voice', 'Quartz (호주 영어)');
  expect(screen.queryByRole('radio')).toBeNull();
  expect(write).not.toHaveBeenCalled();
  const staged = draft.mock.lastCall?.[0];
  expect(staged).toEqual({
    owner: 'synthetic-owner',
    preferences: { schema: 1, language: 'en', voice: 'quartz' },
    dirty: true,
  });
  await store.save(staged.owner, staged.preferences);
  await view.rerender(
    <LiveVoicePreferencesPanel {...props} saveRevision={1} />,
  );
  const reloaded = await screen.findByRole('button', { name: '목소리' });
  expect(reloaded.props.accessibilityValue).toEqual({
    text: 'Quartz (호주 영어)',
  });
  expect(draft.mock.lastCall?.[0]?.dirty).toBe(false);
});

test('saved catalog group does not impose a spoken language or rewrite its valid voice', async () => {
  const stored = {
    owner: 'owner',
    preferences: { schema: 1, language: 'en', voice: 'noeul' },
  };
  const write = jest.fn(async () => {});
  const store = createLiveVoicePreferenceStore({
    currentOwner: async () => 'owner',
    read: async () => stored,
    write,
  });
  const read = await store.load();
  if (read.kind !== 'ready')
    throw new Error('Expected legacy voice to survive');
  expect(read.preferences).toEqual({
    schema: 1,
    language: 'en',
    voice: 'noeul',
  });
  expect(snapshotForNextCall(read.preferences, true)).toEqual({
    voice: 'noeul',
  });
  await render(
    <LiveVoicePreferencesPanel
      store={store}
      ready
      authorityRevision={1}
      systemLanguage="ja"
    />,
  );
  const group = await screen.findByRole('button', { name: '목소리 언어' });
  expect(group.props.accessibilityValue).toEqual({ text: '영어' });
  expect(
    screen.getByRole('button', { name: '목소리' }).props.accessibilityValue,
  ).toEqual({
    text: '선택',
  });
  expect(screen.getByText('저장된 목소리: 노을 (한국어)')).toBeTruthy();
  expect(catalogVoiceLanguage('ko-KR')).toBe('ko');
  expect(catalogVoiceLanguage('en_US')).toBe('en');
  expect(catalogVoiceLanguage('es-MX')).toBeUndefined();
  expect(write).not.toHaveBeenCalled();
});

test('inactive capability and changed owner clear stale drafts; sidebar busy disables selection', async () => {
  const store = createLiveVoicePreferenceStore({
    currentOwner: async () => 'owner',
    read: jest.fn(async () => undefined),
    write: jest.fn(async () => {}),
  });
  const draft = jest.fn();
  const view = await render(
    <LiveVoicePreferencesPanel
      store={store}
      ready={false}
      authorityRevision={1}
      onDraftChange={draft}
    />,
  );
  expect(screen.queryByText('목소리')).toBeNull();
  await view.rerender(
    <LiveVoicePreferencesPanel
      store={store}
      ready
      busy
      systemLanguage="ko"
      authorityRevision={2}
      onDraftChange={draft}
    />,
  );
  const select = await screen.findByRole('button', { name: '목소리' });
  expect(select.props.accessibilityState.disabled).toBe(true);
  const choice = systemChoices('live-voice-voice')[0]!;
  const before = select.props.accessibilityValue;
  const calls = draft.mock.calls.length;
  await fireEvent(select, 'menuChoice', { nativeEvent: { id: choice.id } });
  expect(screen.getByTestId('live-voice-voice')).toHaveProp(
    'accessibilityValue',
    before,
  );
  expect(draft).toHaveBeenCalledTimes(calls);
  expect(screen.queryByRole('radio')).toBeNull();
  await view.rerender(
    <LiveVoicePreferencesPanel
      store={store}
      ready={false}
      authorityRevision={3}
      onDraftChange={draft}
    />,
  );
  expect(draft.mock.lastCall?.[0]).toBeNull();
});

test('unsupported locale requires a named language, then only matching voices appear', async () => {
  const write = jest.fn(async () => {});
  const store = createLiveVoicePreferenceStore({
    currentOwner: async () => 'owner',
    read: async () => undefined,
    write,
  });
  const updated = jest.fn();
  await render(
    <LiveVoicePreferencesPanel
      store={store}
      ready
      authorityRevision={1}
      systemLanguage={null}
      onDraftChange={updated}
    />,
  );
  await screen.findByRole('button', { name: '목소리 언어' });
  expect(screen.getByRole('button', { name: '목소리' })).toBeDisabled();
  expect(
    systemChoices('live-voice-language').some(
      item => item.label === '자동 감지',
    ),
  ).toBe(false);
  await chooseSystemOption('live-voice-language', '한국어');
  const voices = systemChoices('live-voice-voice');
  expect(voices.some(item => item.label === '노을 (한국어)')).toBe(true);
  expect(voices.some(item => item.label === 'Quartz (호주 영어)')).toBe(false);
  expect(write).not.toHaveBeenCalled();
});

test('production locale reads the first preferred Apple language, not the formatting locale', async () => {
  const settings = jest.spyOn(Settings, 'get');
  settings.mockImplementation(key =>
    key === 'AppleLanguages' ? ['ko-KR', 'en-US'] : 'en_US',
  );
  const store = createLiveVoicePreferenceStore({
    currentOwner: async () => 'synthetic-owner',
    read: async () => undefined,
    write: jest.fn(),
  });
  try {
    const first = await render(
      <LiveVoicePreferencesPanel store={store} ready authorityRevision={1} />,
    );
    expect(
      (await screen.findByTestId('live-voice-language')).props
        .accessibilityValue,
    ).toEqual({
      text: '한국어',
    });
    expect(settings.mock.calls.every(([key]) => key === 'AppleLanguages')).toBe(
      true,
    );
    await first.unmount();
    settings.mockImplementation(key =>
      key === 'AppleLocale' ? 'ko_KR' : undefined,
    );
    await render(
      <LiveVoicePreferencesPanel store={store} ready authorityRevision={2} />,
    );
    expect(
      (await screen.findByTestId('live-voice-language')).props
        .accessibilityValue,
    ).toEqual({
      text: '선택',
    });
    expect(screen.getByTestId('live-voice-voice')).toBeDisabled();
  } finally {
    settings.mockRestore();
  }
});
