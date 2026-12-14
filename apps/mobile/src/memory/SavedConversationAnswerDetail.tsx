import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { appTypography } from '../layout/appTypography';
import { reportReadingLayout } from '../layout/reportReadingLayout';
import { AppText as Text } from '../layout/AppText';
import { useRetryUnsettledMemoryRead } from './useRetryUnsettledMemoryRead';
import { t } from '../i18n';
import { openSavedGeneratedReportReferences } from './openSavedGeneratedReportReferences';

/** Load the protected original only after selecting its identity-only pin. */
export function SavedConversationAnswerDetail({
  artifactId,
  isReadCurrent,
  canDisplay = isReadCurrent,
  blocked = false,
}: {
  readonly artifactId: string;
  readonly isReadCurrent: () => boolean;
  readonly canDisplay?: () => boolean;
  readonly blocked?: boolean;
}) {
  const [value, setValue] = useState<{
    artifactId: string;
    answer: string | null;
  }>();
  const settled = useRef(false);
  const attempt = useRetryUnsettledMemoryRead(blocked, settled);
  useEffect(() => {
    settled.current = false;
    let mounted = true;
    const current = () => mounted && isReadCurrent();
    const publish = (answer: string | null) => {
      if (!current()) return;
      settled.current = true;
      setValue({ artifactId, answer });
    };
    if (current())
      openSavedGeneratedReportReferences(current)
        .then(storage => {
          const owns = () =>
            current() && storage.isCurrentDatabase?.() !== false;
          return owns()
            ? storage.readSavedConversationAnswer(artifactId, owns)
            : null;
        })
        .then(publish, () => publish(null));
    return () => {
      mounted = false;
    };
  }, [artifactId, attempt, isReadCurrent]);
  if (!canDisplay()) return null;
  if (value?.artifactId !== artifactId)
    return <Text>{t('savedMemory.loading')}</Text>;
  return (
    <View style={reportReadingLayout.sections}>
      <Text accessibilityRole="header" style={appTypography.title3}>
        {t('historyDisplay.answerMemoryTitle')}
      </Text>
      <Text selectable style={appTypography.body}>
        {value.answer ?? t('savedMemory.notFound')}
      </Text>
    </View>
  );
}
