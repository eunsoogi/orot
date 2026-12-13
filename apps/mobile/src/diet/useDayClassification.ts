import { t } from '../i18n';
import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import {
  classifyDay,
  dayConsent,
  dayModel,
  type Verdicts,
} from './classifyDayPhotos';
import { filterDay, scanDay, stageDay } from './dayPhotoLibrary';
import type { SupportedPhotoInput } from './mealMenuRecognitionGate';
import { mealPhotoNative } from './mealPhotoNative';
import { useDietRepository, useDietSession } from './dietSession';
import type { DietRouteActions } from './dietRouteActions';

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
    'loading' | 'confirm' | 'sending' | 'result' | 'saving'
  >('loading');
  const [message, setMessage] = useState('');
  const [checked, setChecked] = useState(new Set<string>());
  const withheld = useRef(new Set<string>());
  const [results, setResults] = useState<Verdicts>();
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
    load(false);
    const sub = AppState.addEventListener('change', s => {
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
      const verdicts = outcome.results;
      if (outcome.reason === 'accessChanged') {
        setScan(undefined);
        setChecked(new Set());
        setMessage(problems.accessChanged!);
        setPhase('confirm');
        return;
      }
      for (const p of photos)
        if (!checked.has(p.assetLocalId))
          verdicts.set(p.assetLocalId, 'unsure');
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
  async function review() {
    if (!results || locked.current || !active()) return;
    locked.current = true;
    setPhase('saving');
    const { signal } = controller.current;
    try {
      const staged = await stageDay(
        day,
        photos.filter(p => results.has(p.assetLocalId)),
        checked,
        repository,
        signal,
      );
      if (signal.aborted || !active()) {
        await repository.discardPhotos(staged.ids);
        return;
      }
      if (staged.failed && !staged.drafts.length) throw new Error();
      close();
      if (staged.drafts.length) {
        session.update({
          review: {
            drafts: staged.drafts,
            registered: (scan?.registered ?? 0) + staged.registered,
            failures: Array(staged.failed).fill('failed'),
          },
        });
        if (!actions.push('diet-review')) {
          session.update({
            review: null,
            homeNotice: t('diet.day.selectAgain'),
          });
          await repository.discardPhotos(staged.ids);
        }
      } else
        session.update({
          homeNotice: staged.registered
            ? t('diet.review.registered', { count: staged.registered })
            : t('diet.day.excluded'),
        });
    } catch {
      setMessage(t('diet.day.saveError'));
      setPhase('result');
    } finally {
      locked.current = false;
    }
  }
  return {
    load,
    start,
    review,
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
