import { FeatureMenuModelPanel } from './FeatureMenuModelPanel';
import { View } from 'react-native';
import { settingsSubsectionStyles } from '../../routes/SettingsSubsection';
import {
  useCallback,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from 'react';
import { t } from '../../i18n';
import { UnifiedConsentManagementSection } from '../../agent/execution/UnifiedConsentManagementSection';
import { CalendarModelSettingsPanel } from '../../calendarModelSettings/CalendarModelSettingsPanel';
import { VoiceSettingsPanel } from '../../voiceSettings/VoiceSettingsPanel';
import { FeatureDietModelPanel } from './FeatureDietModelPanel';
import { FeatureModelGroup } from './FeatureModelSelectors';
import type { FeatureSectionState } from './FeatureSectionState';
import type { ProviderSelectionScreenNavigationState } from './providerSelectionNavigationState';

type Section = 'conversation' | 'calendar' | 'diet' | 'menu' | 'voice';
type State = Pick<
  ProviderSelectionScreenNavigationState,
  'hasPendingSelection' | 'isSavingSelection'
>;
type Calendar = ComponentProps<typeof CalendarModelSettingsPanel>;
type Diet = ComponentProps<typeof FeatureDietModelPanel>;

export function FeatureModelSettingsSections({
  renderConversation,
  conversationLocked,
  calendar,
  diet,
  onState,
}: {
  readonly renderConversation: (section: FeatureSectionState) => ReactNode;
  readonly conversationLocked: boolean;
  readonly calendar: Pick<
    Calendar,
    'options' | 'chatGPTSetup' | 'apiKeyCatalog'
  >;
  readonly diet: Omit<Diet, 'section' | 'onBusy'>;
  readonly onState: (state: State, inputChanged?: boolean) => void;
}) {
  const [active, setActive] = useState<Section>('conversation');
  const [calendarBusy, setCalendarBusy] = useState(false);
  const [dietBusy, setDietBusy] = useState(false);
  const [menuBusy, setMenuBusy] = useState(false);
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [consentClearing, setConsentClearing] = useState(false);
  const choosing =
    conversationLocked || calendarBusy || dietBusy || menuBusy || voiceBusy;
  const locked = choosing || consentClearing;
  const unsaved = useRef(choosing);
  unsaved.current = choosing;
  const section = (id: Section): FeatureSectionState => ({
    active: id === active,
    disabled: id !== active && locked,
    onEngage: () => {
      if (id === active || !locked) setActive(id);
    },
  });
  const track = useCallback(
    (id: Section, pending: boolean, saving: boolean) => {
      if (id === 'diet') setDietBusy(pending || saving);
      if (id === 'menu') setMenuBusy(pending || saving);
      if (id === 'voice') setVoiceBusy(pending || saving);
      if (active === id)
        onState(
          { hasPendingSelection: pending, isSavingSelection: saving },
          true,
        );
    },
    [active, onState],
  );
  const trackDiet = useCallback(
    (pending: boolean, saving: boolean) => {
      track('diet', pending, saving);
    },
    [track],
  );
  const trackMenu = useCallback(
    (pending: boolean, saving: boolean) => track('menu', pending, saving),
    [track],
  );
  const trackVoice = useCallback(
    (pending: boolean, saving: boolean) => {
      track('voice', pending, saving);
    },
    [track],
  );
  const trackCalendar = useCallback(
    (state: State) => {
      if (active === 'calendar') onState(state, true);
    },
    [active, onState],
  );
  const trackConsentClearing = useCallback(
    (clearing: boolean) => {
      setConsentClearing(clearing);
      // Clearing external transfer consent blocks leaving until durable revocation completes.
      // A choice that is not saved yet stays, and so does the question before leaving it.
      onState({
        hasPendingSelection: unsaved.current,
        isSavingSelection: clearing,
      });
    },
    [onState],
  );
  return (
    <View style={settingsSubsectionStyles.stack}>
      <FeatureModelGroup
        title={t('modelSettings.featureConversation')}
        testID="feature-model-section-conversation"
      >
        {renderConversation(section('conversation'))}
      </FeatureModelGroup>
      <FeatureModelGroup
        title={t('modelSettings.featureCalendar')}
        testID="feature-model-section-calendar"
      >
        <CalendarModelSettingsPanel
          {...calendar}
          featureSection={section('calendar')}
          onBusyChange={setCalendarBusy}
          onStateChange={trackCalendar}
        />
      </FeatureModelGroup>
      <FeatureModelGroup
        title={t('modelSettings.featureDiet')}
        testID="feature-model-section-diet"
      >
        <FeatureDietModelPanel
          {...diet}
          section={section('diet')}
          onBusy={trackDiet}
        />
      </FeatureModelGroup>
      <FeatureModelGroup
        title={t('modelSettings.featureMenu')}
        testID="feature-model-section-menu"
      >
        <FeatureMenuModelPanel
          {...diet}
          section={section('menu')}
          onBusy={trackMenu}
        />
      </FeatureModelGroup>
      <FeatureModelGroup
        title={t('modelSettings.featureVoice')}
        testID="feature-model-section-voice"
      >
        <VoiceSettingsPanel
          active={active === 'voice'}
          featureSection={section('voice')}
          onFeatureBusy={trackVoice}
        />
      </FeatureModelGroup>
      <FeatureModelGroup
        title={t('unifiedConsent.sectionTitle')}
        testID="feature-model-section-unified-consent"
      >
        <UnifiedConsentManagementSection
          onClearingChange={trackConsentClearing}
        />
      </FeatureModelGroup>
    </View>
  );
}
