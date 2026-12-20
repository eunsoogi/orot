import { EvidenceConversationPhoto } from './EvidenceConversationPhoto';
import { PersonalSourceSheetStatus } from './PersonalSourceSheet';
import { EvidenceRouteScrollView } from './EvidenceRouteScrollView';
import { EvidenceSourceHeading } from './EvidenceSourceHeading';
import { useNavigationRouteActions } from '../../navigation/useNavigationRouteActions';
import { useState } from 'react';
import { useEvidenceSourceDetailRead } from './useEvidenceSourceDetailRead';
import { View } from 'react-native';
import type { EvidenceReference } from '@orot/agent-runtime';
import { t } from '../../i18n';
import { AppButton } from '../../layout/AppButton';
import { AppText as Text } from '../../layout/AppText';
import { pageHeadingStyles } from '../../layout/pageHeadingPresentation';
import { navigationText } from '../../i18n/navigation';
import type { EvidenceSourceReadResult } from './evidenceRegistry';
import { presentEvidenceSourceForDisplay } from './medicalDocumentSourcePresentation';
import { EvidenceSourceSections } from './EvidenceSourceSections';
import {
  ArtifactSourceLinks,
  ConversationArtifactSourceLinks,
} from './ArtifactSourceLinks';
import type { AiFeatureNavigationStateChange } from './useAiFeatureNavigationState';
import { useAiFeatureScreenNavigationState } from './useAiFeatureNavigationState';
import { styles } from './EvidenceSourceDetailScreen.styles';

interface EvidenceSourceDetailScreenProps {
  readonly sheet?: boolean;
  /** Records' full page uses the Settings page title and gutter. */
  readonly pageHeading?: boolean;
  readonly navigationRouteKey?: string;
  readonly onNavigationStateChange?: AiFeatureNavigationStateChange;
  readonly sourceOwner?: import('./coldConversationSourceResolvers').ColdConversationSourceOwner;
  readonly readColdSource?: (
    owner: import('./coldConversationSourceResolvers').ColdConversationSourceOwner,
    reference: EvidenceReference,
    signal: AbortSignal,
  ) => Promise<EvidenceSourceReadResult>;
  readonly reference: EvidenceReference;
  readonly onBack: () => void;
  readonly readSource: (
    reference: EvidenceReference,
    signal: AbortSignal,
  ) => Promise<EvidenceSourceReadResult>;
}

/** Re-reads a citation on entry and discards the result if the screen closes mid-request. */
export function EvidenceSourceDetailScreen({
  sheet,
  pageHeading = false,
  navigationRouteKey,
  onNavigationStateChange,
  reference,
  onBack,
  readSource,
  sourceOwner,
  readColdSource,
}: EvidenceSourceDetailScreenProps) {
  const [attempt, setAttempt] = useState(0);
  const [selection, setSelection] = useState<{
    root: EvidenceReference;
    stack: readonly EvidenceReference[];
  }>({ root: reference, stack: [] });
  const sourceStack = selection.root === reference ? selection.stack : [];
  const setSourceStack = (
    next: (stack: readonly EvidenceReference[]) => readonly EvidenceReference[],
  ) =>
    setSelection(previous => ({
      root: reference,
      stack: next(previous.root === reference ? previous.stack : []),
    }));
  const selectedReference = sourceStack.at(-1) ?? reference;
  const { state, onHeaderLayout, onContentLayout } =
    useEvidenceSourceDetailRead({
      reference: selectedReference,
      sourceOwner,
      readSource,
      readColdSource,
      attempt,
    });
  const unavailable = state.status === 'unavailable';
  const quarantined =
    unavailable && state.reason === 'unverifiable_legacy_period';
  const retryLabel = quarantined
    ? t('aiFeatures.source.regenerateResearch')
    : t('appointments.retry');
  const recover = () =>
    quarantined ? onBack() : setAttempt(value => value + 1);
  const hasDock = useNavigationRouteActions(
    unavailable
      ? [
          {
            id: 'retry-source',
            label: retryLabel,
            accessibilityLabel: retryLabel,
            testID: 'ai-feature-source-retry',
            systemImageName: 'arrow.clockwise',
            onPress: recover,
          },
        ]
      : [],
  );
  useAiFeatureScreenNavigationState(
    navigationRouteKey,
    {
      hasUnsavedChanges: false,
      isRecording: false,
      // A read has no user-owned work to lose; unmount cancels it without blocking UIKit's pop.
      hasOngoingOperation: false,
    },
    attempt,
    onNavigationStateChange,
  );
  const presentation =
    state.status === 'available'
      ? presentEvidenceSourceForDisplay(state.document)
      : [];
  const heading = (
    <EvidenceSourceHeading page={pageHeading} onLayout={onHeaderLayout} />
  );
  const pageLane = pageHeading && Boolean(navigationRouteKey) && !sheet;
  return (
    <EvidenceRouteScrollView
      routeKey={navigationRouteKey}
      localSheet={sheet}
      heading={pageLane ? (sourceStack.length ? null : heading) : undefined}
      lendHeading={hasDock && unavailable}
      style={styles.screen}
      contentContainerStyle={
        sheet
          ? styles.sheetContainer
          : [styles.container, pageHeading && pageHeadingStyles.inset]
      }
      testID="ai-feature-source-detail"
    >
      {lane => (
        <>
          {navigationRouteKey || sheet ? null : (
            <AppButton
              accessibilityLabel={navigationText.back.accessibilityLabel}
              onPress={onBack}
              testID="ai-feature-source-back"
              title={navigationText.back.label}
            />
          )}
          {sourceStack.length ? (
            <AppButton
              title={t('sourceDisplay.previousSource')}
              onPress={() => setSourceStack(current => current.slice(0, -1))}
              testID="ai-feature-source-previous"
            />
          ) : null}
          {sheet ? (
            <View
              testID="ai-feature-source-content-start"
              onLayout={onHeaderLayout}
            />
          ) : (
            <>
              {(!pageLane || sourceStack.length > 0) && heading}
              <Text style={styles.subtitle}>
                {t('sourceDisplay.citedRecords')}
              </Text>
            </>
          )}
          {state.status === 'loading' ? (
            sheet ? (
              <PersonalSourceSheetStatus unavailable={false} />
            ) : (
              <Text testID="ai-feature-source-loading">
                {t('aiFeatures.source.loading')}
              </Text>
            )
          ) : null}
          {state.status === 'missing' ? (
            <Text
              accessibilityRole="alert"
              style={styles.error}
              testID="ai-feature-source-missing"
            >
              {t('aiFeatures.source.missing')}
            </Text>
          ) : null}
          {state.status === 'changed' ? (
            <Text
              accessibilityRole="alert"
              style={styles.error}
              testID="ai-feature-source-changed"
            >
              {t('aiFeatures.source.changed')}
            </Text>
          ) : null}
          {unavailable ? (
            <View>
              <Text
                accessibilityRole="alert"
                style={styles.error}
                testID="ai-feature-source-unavailable"
              >
                {t(
                  quarantined
                    ? 'aiFeatures.source.quarantinedResearch'
                    : 'aiFeatures.source.unavailable',
                )}
              </Text>
              {!hasDock ? (
                <AppButton
                  onPress={recover}
                  testID="ai-feature-source-retry"
                  title={retryLabel}
                />
              ) : null}
            </View>
          ) : null}
          {state.status === 'available' ? (
            <>
              <EvidenceConversationPhoto document={state.document}>
                <EvidenceSourceSections
                  routeKey={navigationRouteKey}
                  edgeLane={lane}
                  compactSheet={sheet}
                  sections={presentation}
                  onContentLayout={onContentLayout}
                />
              </EvidenceConversationPhoto>
              {state.document.sourceKind === 'generated_artifact' &&
              'analysis' in state.document ? (
                <ArtifactSourceLinks
                  analysis={state.document.analysis}
                  onOpen={source =>
                    setSourceStack(current => [...current, source])
                  }
                />
              ) : null}
              {state.document.sourceKind === 'generated_artifact' &&
              ('conversation' in state.document ||
                'research' in state.document) ? (
                <ConversationArtifactSourceLinks
                  sources={state.document.sources}
                  onOpen={source =>
                    setSourceStack(current => [...current, source])
                  }
                />
              ) : null}
            </>
          ) : null}
        </>
      )}
    </EvidenceRouteScrollView>
  );
}
