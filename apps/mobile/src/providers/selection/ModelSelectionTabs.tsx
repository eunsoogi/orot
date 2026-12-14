import { CalendarModelSettingsPanel } from '../../calendarModelSettings/CalendarModelSettingsPanel';
import type { ChatGPTAccountSetup, ProviderSelectionOption } from './types';
import type { ApiKeyCatalogControls } from '../apiKey/useApiKeySelectionOptions';
import { t } from '../../i18n';
import { useRef, useState, type ReactNode } from 'react';
import { StyleSheet, View, type HostInstance } from 'react-native';
import { SectionGlassSelector } from '../../layout/SectionGlassSelector';
import { VoiceSettingsPanel } from '../../voiceSettings/VoiceSettingsPanel';
import { NavigationInlineTransition } from '../../navigation/NavigationInlineTransition';
import { providerSelectionScreenStyles } from './providerSelectionScreenPresentation';

import { AdaptiveColumnsMeasurementRoot } from '../../layout/AdaptiveColumnsMeasurementRoot';

const modelTabs = ['language', 'calendar', 'voice'] as const;
type ModelTab = (typeof modelTabs)[number];

/** Retain drafts and catalog requests across tab switches; hiding a panel never saves it. */
export function ModelSelectionTabs({
  enabled,
  languageHeader,
  children,
  locked,
  onOpenAccounts,
  calendarOptions = [],
  chatGPTSetup,
  apiKeyCatalog,
  onCalendarStateChange,
}: {
  readonly onCalendarStateChange?: (
    state: { hasPendingSelection: boolean; isSavingSelection: boolean },
    inputChanged?: boolean,
  ) => void;
  readonly calendarOptions?: readonly ProviderSelectionOption[];
  readonly chatGPTSetup?: ChatGPTAccountSetup;
  /** Lets the Calendar tab's API-key headers reload the same shared catalog. */
  readonly apiKeyCatalog?: ApiKeyCatalogControls;
  readonly enabled: boolean;
  readonly languageHeader?: ReactNode;
  readonly children: ReactNode;
  readonly locked: boolean;
  readonly onOpenAccounts?: () => void;
}) {
  const viewport = useRef<HostInstance | null>(null);
  const [active, setActive] = useState<ModelTab>('language');
  const [visitedVoice, setVisitedVoice] = useState(false);
  const [calendarLocked, setCalendarLocked] = useState(false);
  if (!enabled) return <>{children}</>;
  return (
    <>
      <SectionGlassSelector
        options={modelTabs.map(id => ({
          id,
          title:
            id === 'language'
              ? t('modelSettings.languageTab')
              : id === 'calendar'
                ? t('modelSettings.calendarTab')
                : t('modelSettings.voiceTab'),
        }))}
        selected={active}
        disabled={locked || calendarLocked}
        optionTestID={id => `model-tab-${id}`}
        glassTestID="model-tab-selection-glass"
        onSelect={tab => {
          setActive(tab);
          if (tab === 'voice') setVisitedVoice(true);
        }}
      />
      {active === 'language' ? languageHeader : null}
      {/* Animate the incoming pane only. Keep the tabs and their keyboard/AX
          targets stationary, and do not remount the visited Voice settings. */}
      <View
        ref={viewport}
        collapsable={false}
        style={styles.viewport}
        testID="model-tab-content-viewport"
      >
        <AdaptiveColumnsMeasurementRoot.Provider value={viewport}>
          <NavigationInlineTransition
            transitionKey={active}
            depth={modelTabs.indexOf(active)}
            style={styles.body}
          >
            {active === 'language' ? children : null}
            {active === 'calendar' ? (
              <CalendarModelSettingsPanel
                options={calendarOptions}
                chatGPTSetup={chatGPTSetup}
                apiKeyCatalog={apiKeyCatalog}
                onBusyChange={setCalendarLocked}
                onStateChange={onCalendarStateChange}
              />
            ) : null}
            {visitedVoice ? (
              <View
                style={active !== 'voice' && styles.hidden}
                accessibilityElementsHidden={active !== 'voice'}
                importantForAccessibility={
                  active === 'voice' ? 'auto' : 'no-hide-descendants'
                }
              >
                <VoiceSettingsPanel
                  active={active === 'voice'}
                  onOpenAccounts={onOpenAccounts}
                />
              </View>
            ) : null}
          </NavigationInlineTransition>
        </AdaptiveColumnsMeasurementRoot.Provider>
      </View>
    </>
  );
}
const styles = StyleSheet.create({
  viewport: { alignSelf: 'stretch', overflow: 'hidden' },
  // The Choices and Footer were previously separate children of this ScrollView.
  body: {
    alignSelf: 'stretch',
    gap: providerSelectionScreenStyles.container.gap,
  },
  hidden: { display: 'none' },
});
