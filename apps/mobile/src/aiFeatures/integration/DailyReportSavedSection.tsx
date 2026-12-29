import { dailyReportDisplayTakeaway } from './dailyReportDisplayCopy';
import { dailyReportMainClaims } from './dailyReportFocus';
import {
  DailyReportAnalysis,
  DailyReportObservations,
} from './DailyReportAnalysisSection';
import { View, StyleSheet } from 'react-native';
import { useLayoutEffect, useRef, useState } from 'react';
import type { EvidenceReference } from '@orot/agent-runtime';
import { AppText } from '../../layout/AppText';
import { AppButton } from '../../layout/AppButton';
import { formatDateTime, t } from '../../i18n';
import { dailyReportEmptyActivity } from './dailyReportEmptyActivity';
import { DailyReportCoverage } from './DailyReportCoverage';
import { dailyReportCoverageMeaning } from './dailyReportCoverageMeaning';
import { dailyReportCoverageCounts } from './dailyReportCoverageCounts';
import { dailyReportVisibleSourceErrors } from './conversationDailyReportText';
import {
  DailyReportSourceLinks,
  dailyReportSourceAvailability,
} from './DailyReportSourceLinks';
import type { createDailyReportFeature } from './dailyReportFeature';
import type { AiFeatureServices } from './featureServices';
import type { ConversationEntryContext } from './conversationIntent';
import { appSpacing } from '../../layout/appSpacing';

type Feature = ReturnType<typeof createDailyReportFeature>;
type Saved = Extract<
  Awaited<ReturnType<Feature['lookup']>>,
  { status: 'saved' }
>;

/** The exact saved revision is rechecked before opening its route-local conversation identity. */
export function DailyReportSavedSection({
  saved,
  feature,
  resolveSources,
  onOpenSource,
  onChat,
  onStale,
}: {
  saved: Saved;
  feature: Feature;
  resolveSources?: AiFeatureServices['dailyReportSources'];
  onOpenSource?: (source: EvidenceReference) => void;
  onChat: (
    target: NonNullable<ConversationEntryContext['dailyReport']>,
  ) => void;
  onStale: () => void;
}) {
  const generation = useRef(0);
  const [showEvidence, setShowEvidence] = useState(false);
  useLayoutEffect(() => {
    generation.current += 1;
    setShowEvidence(false);
    return () => {
      generation.current += 1;
    };
  }, [saved.runId, saved.revision]);
  const { timeZone } = saved.context.identity;
  const claims = saved.report.supportedContext;
  const evidenceOnly = saved.report.focusedPresentation === true;
  const primary = dailyReportMainClaims(claims, evidenceOnly);
  const focused = primary !== claims;
  const coverage =
    focused && !showEvidence
      ? saved.report.coverage.filter(item =>
          ['stale', 'failed'].includes(dailyReportCoverageMeaning(item)),
        )
      : saved.report.coverage;
  const sourceErrors = evidenceOnly
    ? dailyReportVisibleSourceErrors(saved)
    : [];
  const sourceCounts = dailyReportCoverageCounts(
    saved.context.sourceSnapshot?.records,
  );
  return (
    <View style={styles.group}>
      <AppText>
        {t('dailyReport.savedRevision', { revision: saved.revision })}
      </AppText>
      <AppText>
        {t('dailyReport.generatedAt', {
          time: formatDateTime(new Date(saved.report.generatedAt), timeZone),
        })}
      </AppText>
      <AppText>
        {t('dailyReport.reportCutoff', {
          time: formatDateTime(
            new Date(saved.context.generationCutoff),
            timeZone,
          ),
        })}
      </AppText>
      <DailyReportAnalysis
        claims={primary}
        takeawayHeading={dailyReportDisplayTakeaway(saved.context.identity)}
      />
      {evidenceOnly ? (
        sourceErrors.map(text => <AppText key={text}>{text}</AppText>)
      ) : (
        <>
          <AppText accessibilityRole="header">
            {t('dailyReport.observations')}
          </AppText>
          {(!focused || showEvidence
            ? dailyReportEmptyActivity(saved.report.coverage)
            : []
          ).map(text => (
            <AppText key={text}>{text}</AppText>
          ))}
          <AppButton
            title={
              showEvidence
                ? t('dailySynthesis.collapse')
                : t('dailySynthesis.expand')
            }
            variant="secondary"
            accessibilityState={{ expanded: showEvidence }}
            onPress={() => setShowEvidence(value => !value)}
          />
          {/* Retained report wording is immutable: never rewrite an older medical
          claim with today's formatter or silently regenerate its assessment. */}
          {showEvidence && primary !== claims ? (
            <DailyReportAnalysis claims={claims.filter(item => !item.focus)} />
          ) : null}
          {showEvidence ? (
            <DailyReportObservations
              observations={saved.report.observations}
              keyPoint={!claims.length}
            />
          ) : null}
        </>
      )}
      {onOpenSource ? (
        <DailyReportSourceLinks
          sourceAvailable={dailyReportSourceAvailability(saved.report)}
          identity={saved.context.identity}
          runId={saved.runId}
          revision={saved.revision}
          resolve={resolveSources}
          onOpen={onOpenSource}
          onStale={onStale}
        />
      ) : null}
      {!evidenceOnly && (!focused || showEvidence || coverage.length > 0) ? (
        <DailyReportCoverage
          coverage={coverage}
          sourceCounts={sourceCounts}
          timeZone={timeZone}
        />
      ) : null}
      {saved.report.followUpQuestions.length > 0 ? (
        <>
          <AppText accessibilityRole="header">
            {t('dailyReport.suggestedQuestions')}
          </AppText>
          {saved.report.followUpQuestions.map((question, index) => (
            <AppText key={index}>{question}</AppText>
          ))}
        </>
      ) : null}
      <AppText>{t('dailyReport.chatNote')}</AppText>
      <AppButton
        title={t('dailyReport.chat')}
        variant="secondary"
        onPress={() => {
          const requestGeneration = generation.current;
          feature
            .lookup(saved.context.identity)
            .then(current => {
              if (generation.current !== requestGeneration) return;
              if (
                current.status === 'saved' &&
                current.runId === saved.runId &&
                current.revision === saved.revision
              )
                onChat({
                  identity: saved.context.identity,
                  runId: saved.runId,
                  revision: saved.revision,
                });
              else onStale();
            })
            .catch(() => {
              if (generation.current === requestGeneration) onStale();
            });
        }}
      />
    </View>
  );
}
const styles = StyleSheet.create({ group: { gap: appSpacing.sm } });
