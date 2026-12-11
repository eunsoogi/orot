import { createContext, useLayoutEffect, useRef, useState } from 'react';
import type { DailyReportIdentity } from '@orot/domain';
import type { EvidenceReference } from '@orot/agent-runtime';
import {
  DailyReportCitationControl,
  DailyReportCitationStrip,
} from './DailyReportCitationControl';
import { AppText } from '../../layout/AppText';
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
        selected === undefined ? 'presentation' : undefined,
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
  return (
    <>
      <DailyReportCitationStrip
        transcript={transcript}
        wrap={sources?.documentLabels !== undefined}
        testID={testIDPrefix ? `${testIDPrefix}-citation-strip` : undefined}
      >
        <DailyReportCitationControl
          testID={testIDPrefix ? `${testIDPrefix}-sources` : undefined}
          title={t('dailyReport.sources')}
          transcript={transcript}
          initial
          busy={busy}
          disabled={disabled}
          onPress={() => {
            load().catch(() => undefined);
          }}
        />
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
      </DailyReportCitationStrip>
      {error ? (
        <AppText accessibilityRole="alert">
          {t('aiFeatures.source.unavailable')}
        </AppText>
      ) : null}
    </>
  );
}
