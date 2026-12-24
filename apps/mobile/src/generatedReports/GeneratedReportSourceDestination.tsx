import { subscribeConversationVisibility } from '../storage/conversationVisibilityEvents';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
} from 'react';
import { AppText } from '../layout/AppText';
import { t } from '../i18n';
import { EvidenceSourceDetailScreen } from '../aiFeatures/integration/EvidenceSourceDetailScreen';
import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';
import { useRetainedRouteDataAccess } from '../navigation/useRetainedRouteDataAccess';
import type {
  GeneratedReportCitationSelection,
  GeneratedReportReader,
} from './types';
import { openGeneratedReportReader } from './readers';
import {
  isStandaloneReportSourceTarget,
  loadStandaloneReportSource,
  requiresCurrentCatalogOwner,
} from './loadStandaloneReportSource';
import { loadSavedVisitRecordsSource } from './loadSavedVisitRecordsSource';
import { catalogRowOwner } from './catalogRowOwner';
import type { UnrelatedVisitConversationNotice } from './savedVisitRecordsSource';
const unavailable = { status: 'unavailable' } as const;
const denyGenericRead = async () => unavailable;
type Archive = NonNullable<GeneratedReportReader['archivedSources']>;
type LocalCitation = Extract<
  Awaited<ReturnType<Archive['resolve']>>,
  { readonly kind: 'detail' }
>;
type StandaloneSource = NonNullable<
  Awaited<
    ReturnType<NonNullable<GeneratedReportReader['standaloneSummarySources']>>
  >
> & { readonly unrelatedNotice?: UnrelatedVisitConversationNotice };
type SourceResult = { readonly controller: AbortController } & (
  | { readonly citation: LocalCitation; readonly archive: Archive }
  | { readonly standalone: StandaloneSource }
);

/** The child receives IDs only and reopens only the selected source under its own route lease. */
export function GeneratedReportSourceDestination({
  selection,
  active,
  routeKey,
  ownership,
  onBack,
}: {
  readonly selection: GeneratedReportCitationSelection;
  readonly active: boolean;
  readonly routeKey: string;
  readonly ownership?: NavigationRouteOwnership;
  readonly onBack: () => void;
}) {
  const [result, setResult] = useState<SourceResult | null>();
  const pending = useRef<AbortController | null>(null);
  const archiveOwner = useRef<(() => boolean) | undefined>(undefined);
  const visitNotice = useRef<UnrelatedVisitConversationNotice | undefined>(
    undefined,
  );
  // A source opened from a report stays bound to that report's database.
  const reportOwned = useCallback(() => {
    const owned = catalogRowOwner(selection)?.();
    const strict = requiresCurrentCatalogOwner(selection.target);
    return strict ? owned === true : owned !== false;
  }, [selection]);
  const abort = useCallback(() => {
    pending.current?.abort();
    pending.current = null;
    archiveOwner.current = undefined;
    visitNotice.current = undefined;
  }, []);
  const clear = useCallback(() => {
    abort();
    setResult(null);
  }, [abort]);
  const { canAccess, ownsData } = useRetainedRouteDataAccess(
    active,
    ownership,
    clear,
    abort,
    () => archiveOwner.current?.() !== false && reportOwned(),
    undefined,
    true,
  );
  // Native can mount early; owned standalone sources need the admitted top.
  const visitActive =
    !requiresCurrentCatalogOwner(selection.target) ||
    (active && ownership?.isCurrent() !== false);
  const isConversation = !('standaloneSummaryRevision' in selection.target);
  useEffect(() => {
    if (isConversation)
      return subscribeConversationVisibility((...notice) => {
        if (!visitNotice.current?.(...notice)) clear();
      });
  }, [clear, isConversation]);
  useEffect(() => {
    if (!ownsData() || !visitActive) return;
    const controller = new AbortController();
    pending.current = controller;
    archiveOwner.current = undefined;
    visitNotice.current = undefined;
    const { signal } = controller;
    setResult(undefined);
    const settle = (value: SourceResult | null) => {
      if (!signal.aborted && pending.current === controller && ownsData())
        setResult(reportOwned() ? value : null);
    };
    const { target, ordinal } = selection;
    if ('visitQuestion' in target) {
      loadSavedVisitRecordsSource(
        target,
        ordinal,
        signal,
        () => pending.current === controller && canAccess() && reportOwned(),
        standalone => {
          if (standalone) archiveOwner.current = standalone.ownerCurrent;
          settle(standalone ? { standalone, controller } : null);
        },
      );
      return () => controller.abort();
    }
    const resolve = async () => {
      const reader = await openGeneratedReportReader(
        () => !signal.aborted && ownsData() && reportOwned(),
      );
      // A replaced report owner refuses before any lookup in the new reader.
      if (signal.aborted || !ownsData() || !reportOwned()) return settle(null);
      if (isStandaloneReportSourceTarget(target)) {
        const standalone = await loadStandaloneReportSource(
          reader,
          selection,
          signal,
          () => canAccess() && reportOwned() && pending.current === controller,
        );
        return settle(standalone ? { standalone, controller } : null);
      }
      const archive = reader.archivedSources;
      if (!archive) return settle(null);
      const citation = await archive.resolve(target, ordinal, signal);
      if (
        citation?.kind === 'detail' &&
        citation.reference.sourceKind === 'personal_record' &&
        pending.current === controller &&
        !signal.aborted &&
        ownsData() &&
        reader.catalogOwnerCurrent?.()
      )
        archiveOwner.current = reader.catalogOwnerCurrent;
      settle(
        citation?.kind === 'detail' &&
          citation.reference.sourceKind === 'personal_record'
          ? { citation, archive, controller }
          : null,
      );
    };
    resolve().catch(() => settle(null));
    return () => controller.abort();
  }, [canAccess, ownsData, reportOwned, selection, visitActive]);
  type EvidenceReader = Pick<
    ComponentProps<typeof EvidenceSourceDetailScreen>,
    'reference' | 'sourceOwner' | 'readSource' | 'readColdSource'
  >;
  const source = useMemo<EvidenceReader | null>(() => {
    if (!result) return null;
    const { controller } = result;
    const owns = () =>
      pending.current === controller &&
      !controller.signal.aborted &&
      ownsData() &&
      reportOwned() &&
      (archiveOwner.current?.() ?? true);
    if ('standalone' in result) {
      const { standalone } = result;
      return {
        reference: standalone.reference,
        readSource: async (reference, signal) => {
          if (!owns() || reference !== standalone.reference) return unavailable;
          const document = await standalone.read(signal);
          if (!owns() || signal.aborted || !standalone.ownerCurrent())
            return unavailable;
          if (document.status === 'available') {
            archiveOwner.current = standalone.ownerCurrent;
            visitNotice.current = standalone.unrelatedNotice;
          }
          return document;
        },
      };
    }
    const { citation, archive } = result;
    return {
      reference: citation.reference,
      sourceOwner: citation.owner,
      readSource: denyGenericRead,
      readColdSource: async (owner, reference, signal) => {
        if (
          !owns() ||
          signal.aborted ||
          owner !== citation.owner ||
          reference !== citation.reference
        )
          return unavailable;
        // A native pop revokes route ownership before the viewer's effect
        // cleanup. Either owner must stop admission to later archive reads.
        const ownerSignal = controller.signal;
        const read = new AbortController();
        const abortRead = () => read.abort();
        ownerSignal.addEventListener('abort', abortRead, { once: true });
        signal.addEventListener('abort', abortRead, { once: true });
        try {
          const document = await archive.read(owner, reference, read.signal);
          return owns() && !read.signal.aborted ? document : unavailable;
        } finally {
          ownerSignal.removeEventListener('abort', abortRead);
          signal.removeEventListener('abort', abortRead);
        }
      },
    };
  }, [ownsData, reportOwned, result]);
  if (!active || ownership?.isCurrent() === false) return null;
  if (archiveOwner.current?.() === false || !reportOwned() || result === null)
    return (
      <AppText
        accessibilityRole="alert"
        testID="generated-report-source-unavailable"
      >
        {t('aiFeatures.source.unavailable')}
      </AppText>
    );
  if (!source)
    return (
      <AppText accessibilityLiveRegion="polite">
        {t('aiFeatures.source.loading')}
      </AppText>
    );

  return (
    <EvidenceSourceDetailScreen
      {...source}
      pageHeading
      navigationRouteKey={routeKey}
      onBack={onBack}
    />
  );
}
