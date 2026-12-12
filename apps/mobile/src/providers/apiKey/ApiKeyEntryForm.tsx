import { useState } from 'react';
import { TextInput, View } from 'react-native';
import { t } from '../../i18n';
import { AppButton as Button } from '../../layout/AppButton';
import { appColors } from '../../layout/appColors';
import { apiKeyPanelStyles as styles } from '../../voiceSettings/apiKeyPanelStyles';

/** Masked key field with one primary action. The draft lives only here until it is
 * submitted, then it is cleared whatever the result, so a key is never kept in view
 * state after the owner has stored or rejected it. */
export function ApiKeyEntryForm({
  provider,
  testID,
  disabled,
  busy,
  onSubmit,
  onCancel,
}: {
  readonly provider: string;
  readonly testID: string;
  /** Busy or unreadable storage; every control is blocked. */
  readonly disabled: boolean;
  readonly busy: boolean;
  readonly onSubmit: (key: string) => Promise<unknown>;
  /** Present only while replacing a connected key. */
  readonly onCancel?: () => void;
}) {
  const [draft, setDraft] = useState('');
  const submit = async () => {
    if (disabled || !draft.trim()) return;
    const key = draft;
    setDraft('');
    await onSubmit(key);
  };
  return (
    <>
      <View style={styles.field}>
        <TextInput
          // The section heading names the provider on screen; this label names it
          // for screen readers, which reach the field without the heading.
          accessibilityLabel={t('apiKeyProvider.apiKey', { provider })}
          testID={`${testID}-key`}
          value={draft}
          onChangeText={setDraft}
          editable={!disabled}
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="off"
          textContentType="none"
          maxLength={4096}
          placeholder={t('apiKeyCard.placeholder')}
          placeholderTextColor={appColors.secondary}
          style={styles.input}
        />
      </View>
      <Button
        title={t('apiKeyCard.connect')}
        busy={busy}
        disabled={disabled || !draft.trim()}
        testID={`${testID}-connect`}
        onPress={() => {
          submit();
        }}
      />
      {onCancel ? (
        <Button
          title={t('apiKeyCard.cancel')}
          variant="text"
          disabled={disabled}
          testID={`${testID}-cancel`}
          onPress={() => {
            setDraft('');
            onCancel();
          }}
        />
      ) : null}
    </>
  );
}
