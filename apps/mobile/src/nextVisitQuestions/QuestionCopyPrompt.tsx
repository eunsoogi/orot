import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { appLocaleTag, t } from '../i18n';
import { formatLocaleDate } from '../i18n/dateDisplay';
import { AppButton } from '../layout/AppButton';
import { AppText } from '../layout/AppText';
import { CheckboxIndicator } from '../layout/CheckboxIndicator';
import { appColors } from '../layout/appColors';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';
import { appTypography } from '../layout/appTypography';
import { NavigationModal } from '../navigation/NavigationModal';
import type {
  CopyChoice,
  QuestionCopies,
} from '../storage/visitQuestionCopies';
import { confirmDialog } from '../ui/confirmDialog';

/**
 * Build the deletion confirmation body for either the Review or Records path,
 * including only the sections that have non-zero matches.
 */
export function removalBody(
  records: boolean,
  { reports, memories, calls, answers }: QuestionCopies,
) {
  return [
    records
      ? t('visitQuestions.removeSaved.records')
      : t('visitQuestions.removeSaved.body'),
    t('visitQuestions.removeSaved.reworded'),
    reports && memories
      ? t('visitQuestions.removeSaved.both', {
          reportCount: reports,
          memoryCount: memories,
        })
      : reports
        ? t('visitQuestions.removeSaved.reports', { count: reports })
        : memories
          ? t('visitQuestions.removeSaved.memories', { count: memories })
          : null,
    calls && t('visitQuestions.removeSaved.calls', { count: calls }),
    answers.length &&
      t('visitQuestions.removeSaved.answers', { count: answers.length }),
  ]
    .filter(Boolean)
    .join('\n\n');
}

export function showSkipped(choice: CopyChoice | true) {
  if (choice !== true && choice.skipped) {
    Alert.alert(
      t('visitQuestions.removeSaved.skipped', { count: choice.skipped }),
    );
  }
}

type Prompt = {
  readonly notice: QuestionCopies;
  readonly title: string;
  readonly cancelLabel: string;
  readonly confirmLabel: string;
  readonly records: boolean;
  readonly signal?: AbortSignal;
};

type Pending = Prompt & { readonly finish: (choice?: CopyChoice) => void };
export type AskCopies = (prompt: Prompt) => Promise<CopyChoice | undefined>;

/**
 * Present either a native alert (when no later ordinary answers match) or a
 * selectable sheet listing matching later answers, kept local to the owning route.
 */
export function useQuestionCopyPrompt() {
  const [pending, setPending] = useState<Pending>();
  const active = useRef<Pending | undefined>(undefined);
  useLayoutEffect(() => () => active.current?.finish(), []);

  const ask = useCallback<AskCopies>(async prompt => {
    const { notice, signal, records, ...labels } = prompt;
    if (signal?.aborted || active.current) return;
    if (!notice.answers.length) {
      if (
        await confirmDialog({
          ...labels,
          signal,
          message: removalBody(records, notice),
          tone: 'destructive',
        })
      ) {
        return { notice, selected: new Set<string>(), skipped: 0 };
      }
      return;
    }
    return new Promise<CopyChoice | undefined>(resolve => {
      const cancel = () => entry.finish();
      const entry: Pending = {
        ...prompt,
        finish(choice) {
          if (active.current !== entry) return;
          signal?.removeEventListener('abort', cancel);
          active.current = undefined;
          setPending(undefined);
          resolve(choice);
        },
      };
      signal?.addEventListener('abort', cancel, { once: true });
      active.current = entry;
      setPending(entry);
    });
  }, []);

  return {
    ask,
    sheet: pending ? <QuestionCopyPrompt {...pending} /> : null,
  };
}

export function QuestionCopyPrompt({
  notice,
  records,
  title,
  cancelLabel,
  confirmLabel,
  finish,
}: Pending) {
  // Nothing is preselected so coincidental short-question matches are never removed unseen.
  const [selected, setSelected] = useState(() => new Set<string>());
  const cancel = () => finish();

  return (
    <NavigationModal
      presentationStyle="pageSheet"
      onRequestClose={cancel}
      contentBackgroundColor={appColors.surface}
    >
      <ScrollView
        accessibilityViewIsModal
        contentContainerStyle={styles.content}
      >
        <AppText accessibilityRole="header" style={styles.title}>
          {title}
        </AppText>
        <AppText style={styles.body}>{removalBody(records, notice)}</AppText>
        {notice.answers.map(({ id, date, text }) => {
          const checked = selected.has(id);
          const trimmed = text.trim();
          const excerpt = Array.from(trimmed).slice(0, 100).join('');
          const preview =
            excerpt + (excerpt.length < trimmed.length ? '…' : '');
          const formattedDate = formatLocaleDate(
            new Date(date),
            appLocaleTag(),
          );
          const label = `${formattedDate} · ${preview}`;
          return (
            <Pressable
              key={id}
              testID={`question-copy-option-${id}`}
              accessibilityRole="checkbox"
              accessibilityState={{ checked }}
              accessibilityLabel={label}
              style={[styles.row, checked && styles.checked]}
              onPress={() =>
                setSelected(previous => {
                  const next = new Set(previous);
                  if (next.has(id)) next.delete(id);
                  else next.add(id);
                  return next;
                })
              }
            >
              <CheckboxIndicator checked={checked} compact />
              <View style={styles.rowText}>
                <AppText style={styles.date}>{formattedDate}</AppText>
                <AppText style={styles.excerpt}>{preview}</AppText>
              </View>
            </Pressable>
          );
        })}
        <AppText style={styles.note}>
          {t('visitQuestions.removeSaved.mine')}
        </AppText>
        <AppButton
          testID="question-copy-confirm"
          variant="destructive"
          title={
            selected.size
              ? t('visitQuestions.removeSaved.together', {
                  count: selected.size,
                })
              : confirmLabel
          }
          onPress={() => finish({ notice, selected, skipped: 0 })}
        />
        <AppButton
          testID="question-copy-cancel"
          variant="cancel"
          title={cancelLabel}
          onPress={cancel}
        />
      </ScrollView>
    </NavigationModal>
  );
}

const styles = StyleSheet.create({
  content: {
    padding: appSpacing.xxl,
    gap: appSpacing.lg,
    paddingBottom: appSpacing.wide,
  },
  title: {
    ...appTypography.title2,
  },
  body: {
    ...appTypography.body,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: appSpacing.md,
    minHeight: 44,
    padding: appSpacing.md,
    borderRadius: appRadii.md,
    backgroundColor: appColors.background,
  },
  checked: {
    backgroundColor: appColors.primarySoft,
  },
  rowText: {
    flex: 1,
    gap: appSpacing.xs,
    minWidth: 0,
  },
  date: {
    ...appTypography.footnote,
    color: appColors.secondary,
  },
  excerpt: {
    ...appTypography.body,
  },
  note: {
    ...appTypography.footnote,
    color: appColors.secondary,
  },
});
