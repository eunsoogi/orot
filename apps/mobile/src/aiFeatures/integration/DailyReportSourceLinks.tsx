import { createContext, useLayoutEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import type { DailyReportIdentity } from '@orot/domain';
import type { EvidenceReference } from '@orot/agent-runtime';
import {
  DailyReportCitationControl,
  DailyReportCitationStrip,
} from './DailyReportCitationControl';
import { AppText } from '../../layout/AppText';
import { ReportActionButton } from '../../layout/ReportActionButton';
import { ConversationCitationStrip } from '../../ragConversation/ConversationSourcePill';
import { t } from '../../i18n';
import type { AiFeatureServices } from './featureServices';
import { DailyReportSourceGroups } from './DailyReportSourceGroups';
import type { DailyReportCitationPresentation } from './dailyReportCitationPresentation';

export const DailyReportSourceResolverContext =
  createContext<AiFeatureServices['dailyReportSources']>(undefined);

/** Resolve every link through the active report revision before opening a source. */
export function DailyReportSourceLinks({
  identity,
  runId,
  revision,
  resolve,
  allowAction,
  allowPresentation = allowAction,
  controlsDisabled = false,
  onOpen,
  onStale,
  testIDPrefix,
  transcript = false,
  overview = false,
}: {
  identity: DailyReportIdentity;
  runId: string;
  revision: number;
  resolve?: AiFeatureServices['dailyReportSources'];
  allowAction?: () => boolean;
  allowPresentation?: () => boolean;
  controlsDisabled?: boolean;
  onOpen: (source: EvidenceReference) => void;
  onStale: () => void;
  testIDPrefix?: string;
  transcript?: boolean;
  overview?: boolean;
}) {
  const [sources, setSources] = useState<DailyReportCitationPresentation>();
  const [expanded, setExpanded] = useState<number>();
  const [otherExpanded, setOtherExpanded] = useState(false);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  // Resolving a source requires permission; expanding already loaded groups does not.
  const disabled =
    controlsDisabled || !resolve || allowPresentation?.() === false;
  useLayoutEffect(() => {
    setSources(undefined);
    setError(false);
    setExpanded(undefined);
    setOtherExpanded(false);
    setBusy(false);
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, [identity.key, runId, revision, resolve]);
  const load = async (selected?: number) => {
    if (
      controlsDisabled ||
      !resolve ||
      request.current ||
      allowAction?.() === false
    )
      return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError(false);
    try {
      const result = await resolve(
        identity,
        runId,
        revision,
        controller.signal,
        selected === undefined ? 'presentation' : 'saved-source',
      );
      if (!controller.signal.aborted) {
        const current =
          result.status === 'current' && selected !== undefined
            ? result.sources[selected]
            : undefined;
        if (result.status === 'deleted') {
          setSources(undefined);
          // A deleted report is withdrawn by its route.
          onStale();
        } else if (allowAction?.() === false) {
          return;
        } else if (
          result.status !== 'current' ||
          (selected !== undefined && !current)
        ) {
          setSources(undefined);
          setError(true);
        } else if (current) onOpen(current);
        else {
          setExpanded(undefined);
          setOtherExpanded(false);
          setSources(
            result.presentation ?? {
              statistics: [],
              directSources: result.sources.map((_source, index) => index),
              otherSources: [],
            },
          );
        }
      }
    } catch {
      if (!controller.signal.aborted) {
        setSources(undefined);
        setError(true);
      }
    } finally {
      if (!controller.signal.aborted) {
        request.current = null;
        setBusy(false);
      }
    }
  };
  const groups = (
    <DailyReportSourceGroups
      {...{
        sources,
        expanded,
        setExpanded,
        otherExpanded,
        setOtherExpanded,
        busy,
        controlsDisabled,
        sourceActionsDisabled: disabled,
        transcript,
        testIDPrefix,
      }}
      onSelect={index => {
        load(index).catch(() => undefined);
      }}
    />
  );
  const stripID = testIDPrefix ? `${testIDPrefix}-citation-strip` : undefined;
  const controlID = testIDPrefix ? `${testIDPrefix}-sources` : undefined;
  const open = () => {
    load().catch(() => undefined);
  };
  return (
    <>
      {overview ? (
        <>
          <View style={styles.sourceAction}>
            <ReportActionButton
              testID={controlID}
              label={t('dailyReport.sources')}
              compactSource
              forward
              busy={busy}
              disabled={disabled}
              onPress={open}
            />
          </View>
          {sources ? (
            <ConversationCitationStrip testID={stripID} lockToHorizontal>
              {groups}
            </ConversationCitationStrip>
          ) : null}
        </>
      ) : (
        <DailyReportCitationStrip
          transcript={transcript}
          wrap={sources?.documentLabels !== undefined}
          testID={stripID}
        >
          <DailyReportCitationControl
            testID={controlID}
            title={t('dailyReport.sources')}
            transcript={transcript}
            initial
            busy={busy}
            disabled={disabled}
            onPress={open}
          />
          {groups}
        </DailyReportCitationStrip>
      )}
      {error ? (
        <AppText accessibilityRole="alert">
          {t('aiFeatures.source.unavailable')}
        </AppText>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({ sourceAction: { alignSelf: 'flex-end' } });
