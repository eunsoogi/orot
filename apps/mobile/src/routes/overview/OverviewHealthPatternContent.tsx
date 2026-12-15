import {
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { View } from 'react-native';
import { AppButton } from '../../layout/AppButton';
import { AppText as Text } from '../../layout/AppText';
import { SavedReportDetail } from '../../layout/SavedReportDetail';
import { SectionGlassSelector } from '../../layout/SectionGlassSelector';
import { appTypography } from '../../layout/appTypography';
import { reportReadingLayout } from '../../layout/reportReadingLayout';
import { t } from '../../i18n';
import { ConversationSources } from '../../ragConversation/ConversationSources';
import { ConversationHealthPatternCapture } from '../../ragConversation/ConversationComposerFocus';
import { capturePatternComposerTurn } from './patternComposerRouteOffer';
import { HealthPatternResultBody } from './HealthPatternResultBody';
import {
  defaultHealthPatternWeeks,
  type HealthPatternScreenOwner,
  type HealthPatternPreparationPhase,
  type HealthPatternWindowWeeks,
} from './healthPatternScreenTypes';
import { useHealthPatternScreen } from './useHealthPatternScreen';

const messages = {
  'non-comparable': 'healthPatterns.nonComparable',
  failed: 'healthPatterns.failed',
  'model-unavailable': 'healthPatterns.modelUnavailable',
  denied: 'healthPatterns.denied',
  cancelled: 'healthPatterns.cancelled',
} as const;

/** Body for the existing unified analysis shell; the caller supplies its real owner. */
export function OverviewHealthPatternContent({
  owner,
  focusKey,
  openComposer = owner.openComposer,
  weeks: selectedWeeks,
  onWeekChange,
  preparationPhase,
  recommendationAction,
}: {
  readonly owner: HealthPatternScreenOwner;
  readonly focusKey?: string;
  readonly openComposer?: () => void;
  readonly weeks?: HealthPatternWindowWeeks;
  readonly onWeekChange?: (weeks: HealthPatternWindowWeeks) => void;
  readonly recommendationAction?: React.ReactNode;
  readonly preparationPhase?: HealthPatternPreparationPhase;
}) {
  const { owned, canAct, latest, notice, busy, select } =
    useHealthPatternScreen(owner);
  const [defaultWeeks, setDefaultWeeks] = useState<HealthPatternWindowWeeks>(
    defaultHealthPatternWeeks,
  );
  const weeks = selectedWeeks ?? defaultWeeks;
  const setWeeks = onWeekChange ?? setDefaultWeeks;
  const windows = useSyncExternalStore(owner.subscribe, () => owner.windows);
  const window = windows.find(candidate => candidate.weeks === weeks);
  const selectedWindow = useRef(window);
  useLayoutEffect(() => {
    selectedWindow.current = window;
    return () => {
      selectedWindow.current = undefined;
    };
  }, [window]);
  const capture = useContext(ConversationHealthPatternCapture);
  useLayoutEffect(() => {
    if (!capture || !window) return;
    const provide = () =>
      capturePatternComposerTurn({
        window,
        isCurrent: () =>
          selectedWindow.current === window &&
          owner.windows.includes(window) &&
          owner.ownsData() &&
          owner.canAct(),
        launch: select,
      });
    capture.current = provide;
    return () => {
      if (capture.current === provide) capture.current = null;
    };
  }, [capture, owner, select, window]);
  const mayRender = useSyncExternalStore(
    owner.subscribe,
    owner.mayRender ?? owner.ownsData,
  );
  const disabled = !mayRender || !canAct || busy;
  const result = mayRender ? latest : undefined;
  const currentResult = useRef(result);
  useLayoutEffect(() => {
    currentResult.current = result;
    return () => {
      currentResult.current = undefined;
    };
  }, [result]);
  const sources =
    result?.references.filter(
      reference =>
        reference.sourceKind === 'personal_record' ||
        reference.sourceKind === 'reviewed_memory',
    ) ?? [];
  return (
    <SavedReportDetail
      title={t('healthPatterns.title')}
      testID="overview-health-pattern"
      focusKey={focusKey}
      metadata={
        windows.length <= 1 ? (
          <Text style={appTypography.caption}>
            {t('healthPatterns.period', { weeks })}
          </Text>
        ) : undefined
      }
    >
      {mayRender ? (
        <View style={reportReadingLayout.sections}>
          {windows.length > 1 ? (
            <SectionGlassSelector
              options={windows.map(option => ({
                id: `${option.weeks}`,
                title: t('healthPatterns.period', { weeks: option.weeks }),
              }))}
              selected={`${weeks}`}
              optionTestID={id => `health-pattern-period-${id}`}
              glassTestID="health-pattern-period-selection-glass"
              disabled={disabled}
              onSelect={id => {
                const next = windows.find(option => `${option.weeks}` === id);
                if (
                  next &&
                  next.weeks !== weeks &&
                  !disabled &&
                  owner.windows.includes(next) &&
                  owner.ownsData() &&
                  owner.canAct()
                ) {
                  // Retire old presses before the next period is rendered.
                  selectedWindow.current = undefined;
                  setWeeks(next.weeks);
                }
              }}
            />
          ) : null}
          <Text accessibilityRole="header" style={appTypography.headline}>
            {t('healthPatterns.questions')}
          </Text>
          {window?.questions.length ? (
            window.questions.map((selected, index) => (
              <AppButton
                key={selected.plan.id}
                title={selected.question}
                variant="neutral"
                testID={`health-pattern-question-${index}`}
                disabled={disabled}
                onPress={() => {
                  if (selectedWindow.current === window)
                    select(selected, weeks).catch(() => {});
                }}
              />
            ))
          ) : (
            <Text style={appTypography.body}>
              {t(
                preparationPhase === 'preparing'
                  ? 'healthPatterns.preparing'
                  : preparationPhase === 'unavailable'
                    ? 'healthPatterns.denied'
                    : 'healthPatterns.noQuestions',
              )}
            </Text>
          )}
          {disabled ? null : recommendationAction}
          {openComposer ? (
            <AppButton
              title={t('healthPatterns.composer')}
              variant="text"
              disabled={disabled}
              onPress={() => {
                if (!disabled && owner.ownsData() && owner.canAct())
                  openComposer();
              }}
            />
          ) : null}
          {busy ? (
            <Text accessibilityLiveRegion="polite">
              {t('healthPatterns.running')}
            </Text>
          ) : null}
          {notice ? (
            <Text accessibilityLiveRegion="polite">{t(messages[notice])}</Text>
          ) : null}
        </View>
      ) : (
        <Text style={appTypography.body}>
          {t(
            owned || preparationPhase === 'preparing'
              ? 'healthPatterns.preparing'
              : 'healthPatterns.denied',
          )}
        </Text>
      )}
      {result ? (
        <>
          <HealthPatternResultBody
            result={result}
            testID="health-pattern-result"
          />
          <ConversationSources
            references={sources}
            controlsDisabled={disabled}
            wrap
            describeLive={(reference, index) => {
              const kind = t(
                reference.sourceKind === 'reviewed_memory'
                  ? 'ragConversation.tool.sourceKind.reviewedMemory'
                  : 'ragConversation.sourceKind.healthRecord',
              );
              const caption = `${kind} ${index + 1}`;
              return {
                label: caption,
                caption,
                testID: `health-pattern-source-${index}`,
              };
            }}
            onOpenSource={reference => {
              if (
                !disabled &&
                currentResult.current === result &&
                owner.ownsData() &&
                owner.canAct()
              )
                owner.openSource(result, reference);
            }}
            onLinkError={() => {}}
          />
        </>
      ) : null}
    </SavedReportDetail>
  );
}
