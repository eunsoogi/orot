import { t } from '../i18n';
import { useRef, useState } from 'react';
import { AccessibilityInfo } from 'react-native';
import {
  cancelledInline,
  idleUi,
  phaseUi,
  resolveDayBatchOutcome,
  type DayInlineOutcome,
  type DayScanInfo,
  type DayUiState,
} from './dayClassificationState';
import {
  prepareDayClassification,
  runDayPhotoBatches,
} from './dayClassificationSteps';
import type { DietRouteActions } from './dietRouteActions';
import { localDateKey, useDietRepository, useDietSession } from './dietSession';
import type { SupportedPhotoInput } from './mealMenuRecognitionGate';
import { useDayImport } from './useDayImport';
import { useDayLifecycle } from './useDayLifecycle';

export type { DayPhotoVerdict } from './dayClassificationState';

type FlowData = {
  scan?: DayScanInfo;
  target?: SupportedPhotoInput;
};
const emptyData: FlowData = {};

/**
 * Manages inline day-photo classification on Diet home: immediate scan and batched
 * send with live progress, inline outcomes, and
 * conditional candidate selection or download-retry sheets.
 */
export function useDayClassification(day: string, actions: DietRouteActions) {
  const repository = useDietRepository();
  const [, session] = useDietSession();
  const [data, setData] = useState<FlowData>(emptyData);
  const [ui, setUi] = useState<DayUiState>(idleUi);
  const [progress, setProgress] = useState({ count: 0, total: 0 });
  // A transition that has not left this screen yet is not an exit.
  const active = () =>
    (actions.ownership?.isRouteActive?.() ?? actions.ownership?.isCurrent()) !==
      false && session.getState().date === day;
  const isToday = day === localDateKey();

  const discardRef = useRef(() => {});
  const { controller, locked, withJob, access, halt } = useDayLifecycle(
    actions,
    active,
    () => {
      discardRef.current();
      setData(emptyData);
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
    setUi(idleUi);
  }

  const imports = useDayImport({
    day,
    repository,
    access,
    halt,
    session,
    close: () => {
      setData(emptyData);
      setUi(idleUi);
    },
    active,
    withJob,
    saving: () =>
      setUi(prev => ({ ...prev, phase: 'saving', sheetMessage: '' })),
    finished: (error: boolean) => {
      if (!error) return setUi(phaseUi('result', true));
      finishInline({ kind: 'error', message: t('diet.day.saveError') });
    },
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
      run: (task, settled) => access.run(signal, task, settled),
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
      setData(prev => ({ ...prev, scan: undefined }));
      return finishInline(resolved.outcome);
    }
    if (resolved.kind === 'sheet') {
      const foodIds = new Set(resolved.foodIds);
      await imports.prepare(
        info.fresh.filter(photo => foodIds.has(photo.assetLocalId)),
        signal,
        info.registered,
        resolved.incompleteClassification,
      );
      return;
    }
    finishInline(resolved.outcome);
  }
  const run = (again = false, extend = false) =>
    withJob(
      async job => {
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
          run: (task, settled) => access.run(job.signal, task, settled),
        });
        if (!active()) return;
        if (prepared.status === 'aborted') return finishInline(cancelledInline);
        if (prepared.status === 'stop') {
          setData({
            scan: prepared.info,
            target: prepared.model,
          });
          return finishInline(prepared.stop);
        }
        setData({
          scan: prepared.info,
          target: prepared.model,
        });
        setProgress({ count: 0, total: prepared.info.fresh.length });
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

  return {
    run,
    closeSheet,
    cancel: () => {
      if (locked.current && !controller.current.signal.aborted)
        controller.current.abort();
    },
    imports,
    scan: data.scan,
    target: data.target,
    phase: ui.phase,
    sheetOpen: ui.sheetOpen,
    inlineKind: ui.inline.kind,
    errorReason: ui.inline.reason,
    message: ui.sheetMessage || ui.inline.message,
    count: progress.count,
    total: progress.total,
  };
}
