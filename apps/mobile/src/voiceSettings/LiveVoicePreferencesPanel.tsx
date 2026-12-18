import { t } from '../i18n';
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Settings, View } from 'react-native';
import { AppText as Text } from '../layout/AppText';
import {
  LiveVoiceCatalogSelect,
  legacyVoicePreferenceGroup,
  UnavailableLiveVoicePreferences,
} from './LiveVoiceCatalogSelect';
import {
  catalogVoiceLanguage,
  liveVoiceCatalog,
  voicesForLanguage,
  type Preferences,
  type LiveVoice,
  type LiveVoiceLanguage,
} from './liveVoicePreferences';
import type { LiveVoicePreferenceStore } from './liveVoicePreferenceStore';

export function voiceLabel(voice: LiveVoice) {
  if (voice === 'default') return t('modelSettings.liveVoiceDefaultVoice');
  if (voice === 'noeul') return t('modelSettings.liveVoiceNoeul');
  if (voice === 'quartz') return t('modelSettings.liveVoiceQuartz');
  return voice[0]!.toUpperCase() + voice.slice(1);
}
const languages = liveVoiceCatalog.map(
  ([id, label]) => [id, t(label)] as const,
);

function systemVoiceLanguage() {
  try {
    const preferred = Settings.get('AppleLanguages');
    return catalogVoiceLanguage(
      Array.isArray(preferred) ? preferred[0] : undefined,
    );
  } catch {
    // Missing preferred-language settings are unresolved, not a region/formatting language.
    return undefined;
  }
}

export interface LiveVoicePreferencesDraft {
  readonly owner: string;
  readonly preferences: Preferences;
  readonly dirty: boolean;
}

/** Only stages preferences for the owner of the existing sidebar Save action. */
export function LiveVoicePreferencesPanel({
  store,
  ready,
  authorityRevision,
  onDraftChange,
  busy = false,
  featureRows = false,
  saveRevision = 0,
  systemLanguage = systemVoiceLanguage(),
}: {
  readonly store: Pick<LiveVoicePreferenceStore, 'load'>;
  readonly ready: boolean;
  readonly authorityRevision: number;
  readonly onDraftChange?: (draft: LiveVoicePreferencesDraft | null) => void;
  readonly busy?: boolean;
  readonly featureRows?: boolean;
  readonly saveRevision?: number;
  readonly systemLanguage?: LiveVoiceLanguage | null;
}) {
  const [loaded, setLoaded] =
    useState<Awaited<ReturnType<typeof store.load>>>();
  const [draft, setDraft] = useState<Preferences>();
  const [manualGroup, setManualGroup] = useState(false);

  const [motionAllowed, setMotionAllowed] = useState(false);
  const opacity = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    let active = true,
      observed = false;
    const sub = AccessibilityInfo.addEventListener(
      'reduceMotionChanged',
      reduced => {
        observed = true;
        if (active) {
          if (reduced) {
            opacity.stopAnimation();
            opacity.setValue(1);
          }
          setMotionAllowed(!reduced);
        }
      },
    );
    AccessibilityInfo.isReduceMotionEnabled().then(
      reduced => {
        if (active && !observed) setMotionAllowed(!reduced);
      },
      () => undefined,
    );
    return () => {
      active = false;
      opacity.stopAnimation();
      sub.remove();
    };
  }, [opacity]);
  const current = useRef<{
    store: Pick<LiveVoicePreferenceStore, 'load'>;
    revision: number;
    save: number;
  }>(undefined);
  const notify = useRef(onDraftChange);
  notify.current = onDraftChange;
  useEffect(() => {
    let active = ready;
    current.current = {
      store,
      revision: authorityRevision,
      save: saveRevision,
    };
    setLoaded(undefined);
    setDraft(undefined);
    setManualGroup(false);
    opacity.setValue(1);
    if (ready)
      store.load().then(
        value => {
          if (!active) return;
          setLoaded(value);
          if (value.kind === 'ready') setDraft(value.preferences);
        },
        () => {
          if (active) setLoaded({ kind: 'unavailable' });
        },
      );
    return () => {
      active = false;
      notify.current?.(null);
    };
  }, [ready, store, authorityRevision, saveRevision, opacity]);
  const currentLoad =
    ready &&
    current.current?.store === store &&
    current.current.revision === authorityRevision &&
    current.current.save === saveRevision
      ? loaded
      : undefined;
  const storedGroup = draft?.language === 'auto' ? undefined : draft?.language;
  const inferredGroup = liveVoiceCatalog.find(([, , ids]) =>
    (ids as readonly LiveVoice[]).some(id => id === draft?.voice),
  )?.[0];
  // A stored group wins; only group-less legacy records need inferred metadata.
  const language = manualGroup
    ? storedGroup
    : (storedGroup ?? inferredGroup ?? systemLanguage ?? undefined);
  const visibleVoices = language ? voicesForLanguage(language) : [];
  const compatible =
    !!draft && (!language || visibleVoices.includes(draft.voice));
  useEffect(() => {
    if (currentLoad?.kind !== 'ready' || !draft) return;
    if (!compatible) {
      notify.current?.(null);
      return;
    }
    notify.current?.({
      owner: currentLoad.owner,
      preferences: draft,
      dirty:
        draft.language !== currentLoad.preferences.language ||
        draft.voice !== currentLoad.preferences.voice,
    });
  }, [currentLoad, draft, compatible]);
  if (featureRows && (!ready || currentLoad?.kind !== 'ready' || !draft))
    return <UnavailableLiveVoicePreferences />;
  if (!ready) return null;
  if (!currentLoad)
    return (
      <Text accessibilityRole="status">
        {t('modelSettings.liveVoicePreferenceLoading')}
      </Text>
    );
  if (currentLoad.kind !== 'ready' || !draft)
    return (
      <Text accessibilityRole="alert">
        {t('modelSettings.liveVoicePreferenceUnavailable')}
      </Text>
    );

  const voiceOpacity = { opacity: language ? opacity : 1 };
  // The language is a filter, not a runtime voice restriction. A legacy
  // stored voice remains visible without entering the filtered native menu.
  const retainedVoiceLabel =
    featureRows &&
    !compatible &&
    draft.language === currentLoad.preferences.language &&
    draft.voice === currentLoad.preferences.voice
      ? voiceLabel(draft.voice)
      : undefined;
  const selectLanguage = (value: LiveVoiceLanguage) => {
    if (!language && motionAllowed) {
      opacity.setValue(0);
      Animated.timing(opacity, {
        toValue: 1,
        duration: 150,
        useNativeDriver: true,
      }).start();
    }
    setManualGroup(true);
    setDraft({ ...draft, language: value });
  };
  return (
    <View
      style={featureRows ? undefined : legacyVoicePreferenceGroup}
      testID="live-voice-preferences"
    >
      <LiveVoiceCatalogSelect
        label={t('modelSettings.liveVoiceLanguage')}
        testID="live-voice-language"
        featureRows={featureRows}
        options={languages}
        value={language}
        busy={busy}
        onSelect={selectLanguage}
      />
      <Animated.View style={voiceOpacity}>
        <LiveVoiceCatalogSelect
          label={t('modelSettings.liveVoiceName')}
          testID="live-voice-voice"
          featureRows={featureRows}
          last
          options={visibleVoices.map(id => [id, voiceLabel(id)] as const)}
          value={compatible ? draft.voice : undefined}
          fallbackValueLabel={retainedVoiceLabel}
          busy={busy || !language}
          onSelect={(voice: LiveVoice) => {
            if (!language) return;
            setDraft({ ...draft, language, voice });
          }}
        />
        {!featureRows && language && !compatible ? (
          <Text>
            {t('modelSettings.liveVoiceSavedLabel', {
              voice: voiceLabel(draft.voice),
            })}
          </Text>
        ) : null}
      </Animated.View>
    </View>
  );
}
