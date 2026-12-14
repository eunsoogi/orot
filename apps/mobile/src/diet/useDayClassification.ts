import { t } from '../i18n';
import { useEffect, useRef, useState } from 'react';
import { subscribeToAppStateChanges } from '../appEntry/appForeground';
import { classifyDay, dayConsent, dayModel } from './classifyDayPhotos';
import { useDayImport } from './useDayImport';
import { filterDay, scanDay } from './dayPhotoLibrary';
import type { SupportedPhotoInput } from './mealMenuRecognitionGate';
import { mealPhotoNative } from './mealPhotoNative';
import { useDietRepository, useDietSession } from './dietSession';
import type { DietRouteActions } from './dietRouteActions';

export type DayPhotoVerdict = 'food' | 'other' | 'unsure' | 'notSent';

const problems: Record<string, string> = {
  accessChanged: t('diet.day.accessChanged'),
  unselected: t('diet.day.unselected'),
  unsupported: t('diet.day.unsupported'),
  unavailable: t('diet.day.unavailable'),
  offline: t('diet.day.offline'),
  auth: t('diet.day.auth'),
  quota: t('diet.day.quota'),
  cancelled: t('diet.day.cancelled'),
  complete: '',
};

export function useDayClassification(
  day: string,
  actions: DietRouteActions,
  close: () => void,
) {
  const repository = useDietRepository();
  const [, session] = useDietSession();
  const [scan, setScan] = useState<Awaited<ReturnType<typeof scanDay>>>();
  const [target, setTarget] = useState<SupportedPhotoInput>();
  const [includeExcluded, setIncludeExcluded] = useState(false);
  const [granted, setGranted] = useState(false);
  const [phase, setPhase] = useState<
    'intro' | 'loading' | 'confirm' | 'sending' | 'result' | 'saving'
  >('intro');
  const [message, setMessage] = useState('');
  const [checked, setChecked] = useState(new Set<string>());
  const withheld = useRef(new Set<string>());
  const [results, setResults] = useState<Map<string, DayPhotoVerdict>>();
  const [count, setCount] = useState(0);
  const controller = useRef(new AbortController());
  const locked = useRef(false);
  const active = () =>
    actions.ownership?.isCurrent() !== false && session.getState().date === day;
  const photos = scan?.fresh ?? [];
  const chosen = photos.filter(p => checked.has(p.assetLocalId));
  async function load(again: boolean, extend = false) {
    controller.current.abort();
    const job = new AbortController();
    controller.current = job;
    setIncludeExcluded(again);
    setPhase('loading');
    setResults(undefined);
    setScan(undefined);
    setMessage('');
    setTarget(undefined);
    try {
      if (extend) await mealPhotoNative().extendDayAccess();
      const model = await dayModel();
      if (job.signal.aborted) return;
      if (model.status !== 'supported') {
        setMessage(problems[model.status]!);
        return;
      }
      setTarget(model);
      setGranted(await dayConsent().has(model));
      if (job.signal.aborted) return;
      const info = await scanDay(day, again, job.signal);
      if (job.signal.aborted) return;
      setScan(info);
      setChecked(
        new Set(
          info.fresh
            .map(p => p.assetLocalId)
            .filter(id => !withheld.current.has(id)),
        ),
      );
    } catch {
      if (!job.signal.aborted) setMessage(t('diet.day.scanError'));
    } finally {
      if (!job.signal.aborted) setPhase('confirm');
    }
  }
  useEffect(() => {
    // Wait on the pre-permission intro step until the user explicitly starts library access (SPEC §8.3).
    const sub = subscribeToAppStateChanges(s => {
      if (s === 'background') {
        controller.current.abort();
        close();
      }
    });
    const off = actions.ownership?.subscribe(() => {
      if ((actions.ownership?.isRouteActive?.() ?? active()) === false) {
        controller.current.abort();
        close();
      }
    });
    return () => {
      controller.current.abort();
      sub.remove();
      off?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- One scan per mounted, date-keyed presentation.
  }, []);
  async function start() {
    if (!target || locked.current || !active()) return;
    locked.current = true;
    const { signal } = controller.current;
    try {
      if (!granted) {
        if (!(await dayConsent().grant(target))) throw new Error();
        setGranted(true);
        return;
      }
      setCount(0);
      setPhase('sending');
      const { fresh } = await filterDay(chosen, includeExcluded);
      if (fresh.length !== chosen.length || !active()) throw new Error();
      const outcome = await classifyDay(
        fresh,
        target,
        signal,
        setCount,
        dayModel,
        dayConsent(),
        async batch => {
          const allowed = await mealPhotoNative().dayPhotos(day);
          return (
            active() &&
            (allowed.access === 'full' || allowed.access === 'limited') &&
            batch.every(p => allowed.ids?.includes(p.assetLocalId))
          );
        },
      );
      if (signal.aborted && controller.current.signal === signal)
        controller.current = new AbortController();
      if (!active()) return;
      const verdicts = new Map<string, DayPhotoVerdict>(outcome.results);
      if (outcome.reason === 'accessChanged') {
        setScan(undefined);
        setChecked(new Set());
        setMessage(problems.accessChanged!);
        setPhase('confirm');
        return;
      }
      // Distinguish photos excluded before sending from sent photos the model could not classify.
      for (const p of photos)
        if (!checked.has(p.assetLocalId))
          verdicts.set(p.assetLocalId, 'notSent');
      setResults(verdicts);
      setChecked(
        new Set(
          [...verdicts].filter(([, v]) => v === 'food').map(([id]) => id),
        ),
      );
      const notice = problems[outcome.reason] ?? problems.unavailable!;
      setMessage(
        notice && outcome.results.size > 0
          ? t('diet.day.partial', { notice })
          : notice,
      );
      setPhase('result');
    } catch {
      setMessage(problems.unavailable!);
      setPhase('confirm');
    } finally {
      locked.current = false;
    }
  }
  const imports = useDayImport({
    day,
    repository,
    actions,
    session,
    close,
    active,
    controller,
    locked,
    registered: scan?.registered ?? 0,
    saving: () => {
      setMessage('');
      setPhase('saving');
    },
    finished: (error: boolean) => {
      setPhase('result');
      setMessage(error ? t('diet.day.saveError') : '');
    },
  });
  return {
    load,
    start,
    imports,
    review: () =>
      results &&
      imports.prepare(
        photos.filter(p => results.has(p.assetLocalId)),
        checked,
      ),
    scan,
    phase,
    message,
    checked,
    setChecked(next: Set<string>) {
      // Registration choices never change permission to send a photo.
      if (phase === 'confirm') {
        for (const { assetLocalId: id } of photos) {
          if (next.has(id)) withheld.current.delete(id);
          else withheld.current.add(id);
        }
      }
      setChecked(next);
    },
    results,
    target,
    granted,
    count,
    cancel: () => controller.current.abort(),
  };
}
