import { t } from '../i18n';
import { useRef, useState } from 'react';
import { AccessibilityInfo } from 'react-native';
import { dayConsent } from './classifyDayPhotos';
import {
  cancelledInline,
  idleUi,
  phaseUi,
  prepareDayClassification,
  resolveDayBatchOutcome,
  runDayPhotoBatches,
  unavailableInline,
  type DayInlineOutcome,
  type DayPhotoVerdict,
  type DayScanInfo,
  type DayUiState,
} from './dayClassificationState';
import type { DietRouteActions } from './dietRouteActions';
import { localDateKey, useDietRepository, useDietSession } from './dietSession';
import type { SupportedPhotoInput } from './mealMenuRecognitionGate';
import { useDayImport } from './useDayImport';
import { useDayLifecycle } from './useDayLifecycle';

export type { DayPhotoVerdict } from './dayClassificationState';

type PendingSend = {
  model: SupportedPhotoInput;
  info: DayScanInfo;
  again: boolean;
};
type FlowData = {
  scan?: DayScanInfo;
  target?: SupportedPhotoInput;
  results?: Map<string, DayPhotoVerdict>;
  checked: Set<string>;
};
const emptyData: FlowData = { checked: new Set() };

/**
 * Manages inline day-photo classification on Diet home: immediate scan and batched
 * send with live progress, first-time consent gating, inline outcomes, and
 * conditional candidate selection or download-retry sheets.
 */
export function useDayClassification(day: string, actions: DietRouteActions) {
  const repository = useDietRepository();
  const [, session] = useDietSession();
  const [data, setData] = useState<FlowData>(emptyData);
  const [ui, setUi] = useState<DayUiState>(idleUi);
  const [progress, setProgress] = useState({ count: 0, total: 0 });
  const pendingSend = useRef<PendingSend | null>(null);
  const active = () =>
    actions.ownership?.isCurrent() !== false && session.getState().date === day;
  const photos = data.scan?.fresh ?? [];
  const isToday = day === localDateKey();

  const discardRef = useRef(() => {});
  const { controller, locked, withJob } = useDayLifecycle(
    actions,
    active,
    () => {
      pendingSend.current = null;
      discardRef.current();
      setUi(idleUi);
    },
  );

  function finishInline(inline: DayInlineOutcome) {
    setUi({ phase: 'idle', sheetOpen: false, inline, sheetMessage: '' });
    if (inline.message)
      AccessibilityInfo.announceForAccessibility(inline.message);
  }

  function closeSheet() {
    if (ui.phase === 'saving') return;
    imports.discard();
    setUi(prev => ({ ...prev, phase: 'idle', sheetOpen: false }));
  }

  const imports = useDayImport({
    day,
    repository,
    actions,
    session,
    close: () => setUi(idleUi),
    active,
    controller,
    locked,
    registered: data.scan?.registered ?? 0,
    saving: () =>
      setUi(prev => ({ ...prev, phase: 'saving', sheetMessage: '' })),
    finished: (error: boolean) =>
      setUi(phaseUi('result', true, error ? t('diet.day.saveError') : '')),
  });
  discardRef.current = imports.discard;

  async function executeSend(
    model: SupportedPhotoInput,
    info: DayScanInfo,
    again: boolean,
    job: AbortController,
  ) {
    const { signal } = job;
    setProgress({ count: 0, total: info.fresh.length });
    setUi(phaseUi('sending'));
    const batch = await runDayPhotoBatches({
      day,
      model,
      info,
      again,
      signal,
      active,
      onTotal: total => setProgress(prev => ({ ...prev, total })),
      onCount: count => setProgress(prev => ({ ...prev, count })),
    });
    if (signal.aborted && controller.current.signal === signal)
      controller.current = new AbortController();
    if (!active()) return;
    // A provider can resolve after the button requested cancellation; never open review then.
    if (signal.aborted) return finishInline(cancelledInline);
    const resolved = resolveDayBatchOutcome(batch, isToday);
    if (resolved.kind === 'accessChanged') {
      setData(prev => ({ ...prev, scan: undefined, checked: new Set() }));
      return finishInline(resolved.outcome);
    }
    if (resolved.kind === 'sheet') {
      setData(prev => ({
        ...prev,
        results: resolved.verdicts,
        checked: new Set(resolved.foodIds),
      }));
      setUi(phaseUi('result', true, resolved.message));
      return;
    }
    if (resolved.verdicts) {
      setData(prev => ({
        ...prev,
        results: resolved.verdicts,
        checked: new Set(),
      }));
    }
    finishInline(resolved.outcome);
  }
  const run = (again = false, extend = false) =>
    withJob(
      async job => {
        pendingSend.current = null;
        imports.discard();
        setProgress({ count: 0, total: 0 });
        setData(emptyData);
        setUi(phaseUi('loading'));
        const prepared = await prepareDayClassification({
          day,
          isToday,
          again,
          extend,
          signal: job.signal,
        });
        if (!active()) return;
        if (prepared.status === 'aborted') return finishInline(cancelledInline);
        if (prepared.status === 'stop') {
          setData({
            scan: prepared.info,
            target: prepared.model,
            checked: new Set(),
          });
          return finishInline(prepared.stop);
        }
        setData({
          scan: prepared.info,
          target: prepared.model,
          checked: new Set(),
        });
        setProgress({ count: 0, total: prepared.info.fresh.length });
        if (!prepared.hasConsent) {
          pendingSend.current = {
            model: prepared.model,
            info: prepared.info,
            again,
          };
          setUi(phaseUi('consent'));
          return;
        }
        await executeSend(prepared.model, prepared.info, again, job);
      },
      job =>
        finishInline(
          job.signal.aborted
            ? cancelledInline
            : {
                kind: 'error',
                message: t('diet.day.scanError'),
                reason: 'scanError',
              },
        ),
    );

  const acceptConsent = () => {
    const pending = pendingSend.current;
    if (!pending) return;
    return withJob(
      async job => {
        pendingSend.current = null;
        const digest = await dayConsent().grant(pending.model);
        if (!digest || job.signal.aborted || !active()) {
          if (active()) finishInline(unavailableInline);
          return;
        }
        await executeSend(pending.model, pending.info, pending.again, job);
      },
      () => finishInline(unavailableInline),
    );
  };

  const declineConsent = () => {
    pendingSend.current = null;
    setUi(idleUi);
  };
  return {
    run,
    acceptConsent,
    declineConsent,
    openAllResults: () => data.results?.size && setUi(phaseUi('result', true)),
    closeSheet,
    cancel: () => {
      if (ui.phase === 'consent') return declineConsent();
      if (locked.current && !controller.current.signal.aborted)
        controller.current.abort();
    },
    imports,
    review: () =>
      data.results &&
      imports.prepare(
        photos.filter(p => data.results?.has(p.assetLocalId)),
        data.checked,
      ),
    scan: data.scan,
    target: data.target,
    results: data.results,
    checked: data.checked,
    setChecked: (checked: Set<string>) =>
      setData(prev => ({ ...prev, checked })),
    phase: ui.phase,
    sheetOpen: ui.sheetOpen,
    inlineKind: ui.inline.kind,
    errorReason: ui.inline.reason,
    message: ui.sheetOpen ? ui.sheetMessage : ui.inline.message,
    count: progress.count,
    total: progress.total,
  };
}
