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
import { appTypography } from '../../layout/appTypography';
import { reportReadingLayout } from '../../layout/reportReadingLayout';
import { t } from '../../i18n';
import {
  ConversationCitationList,
  ConversationSourcePill,
} from '../../ragConversation/ConversationSourcePill';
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
  const disabled = !owned || !canAct || busy;
  const result = owned ? latest : undefined;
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
        <Text style={appTypography.caption}>
          {t('healthPatterns.period', { weeks })}
        </Text>
      }
    >
      {owned ? (
        <View style={reportReadingLayout.sections}>
          <Text accessibilityRole="header" style={appTypography.headline}>
            {t('healthPatterns.questions')}
          </Text>
          {windows.length > 1 ? (
            <View style={reportReadingLayout.sections}>
              {windows.map(option => (
                <AppButton
                  key={option.weeks}
                  title={t('healthPatterns.period', { weeks: option.weeks })}
                  variant="neutral"
                  disabled={disabled}
                  accessibilityState={{
                    selected: weeks === option.weeks,
                    disabled,
                  }}
                  onPress={() => {
                    if (
                      option.weeks !== weeks &&
                      !disabled &&
                      owner.ownsData() &&
                      owner.canAct()
                    ) {
                      selectedWindow.current = undefined;
                      setWeeks(option.weeks);
                    }
                  }}
                />
              ))}
            </View>
          ) : null}
          {window?.questions.length ? (
            window.questions.slice(0, 3).map((selected, index) => (
              <AppButton
                key={selected.plan.id}
                title={selected.question}
                variant="neutral"
                testID={`health-pattern-question-${index}`}
                disabled={disabled}
                onPress={() => {
                  if (selectedWindow.current === window)
                    void select(selected, weeks);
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
            preparationPhase === 'preparing'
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
          <ConversationCitationList
            count={sources.length}
            controlsDisabled={disabled}
            wrap
          >
            {visible =>
              sources.slice(0, visible).map((reference, index) => {
                const kind = t(
                  reference.sourceKind === 'reviewed_memory'
                    ? 'ragConversation.tool.sourceKind.reviewedMemory'
                    : 'ragConversation.sourceKind.healthRecord',
                );
                const caption = `${kind} ${index + 1}`;
                return (
                  <ConversationSourcePill
                    key={`${reference.sourceId}:${reference.evidenceId}:${index}`}
                    label={caption}
                    caption={caption}
                    icon="doc.text"
                    disabled={disabled}
                    wrapCaption
                    testID={`health-pattern-source-${index}`}
                    onPress={() => {
                      if (
                        !disabled &&
                        currentResult.current === result &&
                        owner.ownsData() &&
                        owner.canAct()
                      )
                        owner.openSource(result, reference);
                    }}
                  />
                );
              })
            }
          </ConversationCitationList>
        </>
      ) : null}
    </SavedReportDetail>
  );
}
