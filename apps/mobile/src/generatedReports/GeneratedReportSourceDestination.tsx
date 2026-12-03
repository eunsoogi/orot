import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
} from 'react';
import { AppText } from '../layout/AppText';
import { t } from '../i18n';
import { EvidenceSourceDetailScreen } from '../aiFeatures/integration/EvidenceSourceDetailScreen';
import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';
import { hasAppointmentPreparationSnapshotSurface } from '../appointmentReminders/AppointmentPreparationSnapshotSurface';
import { useGeneratedReportAccess } from './useGeneratedReportAccess';
import type {
  GeneratedReportCitationSelection,
  GeneratedReportReader,
} from './types';
import { openGeneratedReportReader } from './readers';
import { watchSavedReportNativeProtection } from './savedReportNativeProtection';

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
>;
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
  const [blocked, setBlocked] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const archiveOwner = useRef<(() => boolean) | undefined>(undefined);
  const abort = useCallback(() => {
    pending.current?.abort();
    pending.current = null;
    archiveOwner.current = undefined;
  }, []);
  const clear = useCallback(() => {
    abort();
    setResult(null);
    setBlocked(true);
  }, [abort]);
  const keepArchive = useCallback(() => {
    if (!archiveOwner.current?.()) clear();
  }, [clear]);
  // Route blur, deletion and local clear invalidate both render and inner reads.
  const { accessVersion, canAccess } = useGeneratedReportAccess(
    active,
    ownership,
    clear,
    abort,
    true,
    keepArchive,
  );
  useLayoutEffect(() => {
    if (canAccess() && archiveOwner.current && !archiveOwner.current()) clear();
  }, [accessVersion, canAccess, clear]);
  useEffect(() => {
    if (!canAccess()) return;
    const controller = new AbortController();
    pending.current = controller;
    archiveOwner.current = undefined;
    const { signal } = controller;
    setResult(undefined);
    setBlocked(false);
    const settle = (value: SourceResult | null) => {
      if (!signal.aborted && pending.current === controller && canAccess())
        setResult(value);
    };
    async function resolve() {
      const { target, ordinal } = selection;
      {
        // The destination owns the witness through display, including after the
        // source query has finished and released its own protection watcher.
        let protection: ReturnType<typeof watchSavedReportNativeProtection>;
        protection = watchSavedReportNativeProtection(
          signal,
          () => {
            if (
              (protection || 'standaloneSummaryRevision' in target) &&
              pending.current === controller
            )
              clear();
          },
          undefined,
          () =>
            pending.current === controller && archiveOwner.current?.() === true,
        );
        if (
          (protection && !(await protection.confirm())) ||
          (!protection && 'standaloneSummaryRevision' in target) ||
          signal.aborted
        )
          return settle(null);
      }
      const reader = await openGeneratedReportReader();
      if (signal.aborted || !canAccess()) return settle(null);
      if ('standaloneSummaryRevision' in target) {
        const standalone = await reader.standaloneSummarySources?.(
          target,
          ordinal,
          signal,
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
        canAccess() &&
        reader.catalogOwnerCurrent?.()
      )
        archiveOwner.current = reader.catalogOwnerCurrent;
      settle(
        citation?.kind === 'detail' &&
          citation.reference.sourceKind === 'personal_record'
          ? { citation, archive, controller }
          : null,
      );
    }
    resolve().catch(() => settle(null));
    return () => controller.abort();
  }, [active, canAccess, clear, selection]);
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
      canAccess() &&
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
          if (
            document.status === 'available' &&
            hasAppointmentPreparationSnapshotSurface
          )
            archiveOwner.current = standalone.ownerCurrent;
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
  }, [canAccess, result]);
  if (!active || ownership?.isCurrent() === false) return null;
  if (blocked || result === null)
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
      navigationRouteKey={routeKey}
      onBack={onBack}
    />
  );
}
