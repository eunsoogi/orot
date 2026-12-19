import { PillTextInput } from '../layout/PillTextInput';
import { useLayoutEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { AppSymbol } from '../layout/AppSymbol';
import { AppText } from '../layout/AppText';
import { AccentCheckboxIndicator } from '../layout/CheckboxIndicator';
import { appColors } from '../layout/appColors';
import type { ComposedControl } from './conversationA2UIComposedControlState';
import type { ConversationA2UITabSelections } from './conversationA2UITabSelectionLifetime';
import { appSpacing } from '../layout/appSpacing';
import { appRadii } from '../layout/appRadii';

const maxQueryUnits = 128;
const matches = (label: string, query: string) =>
  label.toLowerCase().includes(query.toLowerCase());

/** Read only model-authored labels. The query is per mounted panel; only
 * existing selections can be retained by the owning Tabs map. */
export function ConversationA2UIComposedChoice({
  control,
  owns,
  subscribe,
  tabSelections,
}: {
  control: Extract<ComposedControl, { kind: 'choice' }>;
  owns: () => boolean;
  subscribe?: (listener: () => void) => () => void;
  tabSelections?: ConversationA2UITabSelections;
}) {
  const [selected, setSelected] = useState<readonly string[]>(() => {
    const saved = tabSelections?.read(control);
    return Array.isArray(saved) ? saved : [];
  });
  const pendingSelection = useRef(selected);
  const [query, setQuery] = useState('');
  const queryRef = useRef(query);
  useLayoutEffect(() => {
    if (!control.filterable || !subscribe) return;
    let listening = true;
    // Ownership can disappear and return without React committing an
    // inactive snapshot. Clear entered text on the actual owner notification.
    const retireQuery = () => {
      if (!listening || owns() || !queryRef.current) return;
      queryRef.current = '';
      setQuery('');
    };
    const stop = subscribe(retireQuery);
    retireQuery();
    return () => {
      listening = false;
      stop();
    };
  }, [control.filterable, owns, subscribe]);
  const visible = control.filterable
    ? control.options.filter(option => matches(option.label, query))
    : control.options;
  // Chip pickers and radio rows keep their own selection treatment.
  const squareCheckbox = control.multiple && !control.chips;
  const queryLabel = t('ragConversation.a2ui.filterChoices', {
    label: control.label,
  });
  return (
    <>
      {control.filterable && (
        <PillTextInput
          containerTestID="a2ui-choice-filter-pill"
          accessibilityLabel={queryLabel}
          autoComplete="off"
          autoCorrect={false}
          clearButtonMode="while-editing"
          maxLength={maxQueryUnits}
          placeholder={queryLabel}
          spellCheck={false}
          textContentType="none"
          value={query}
          onChangeText={next => {
            if (!owns() || typeof next !== 'string') return;
            // Update synchronously so a queued press cannot select an option hidden by this query.
            queryRef.current = next.slice(0, maxQueryUnits);
            setQuery(queryRef.current);
          }}
        />
      )}
      {visible.length === 0 && (
        <AppText allowFontScaling accessibilityLiveRegion="polite">
          {t('ragConversation.a2ui.noMatchingChoice')}
        </AppText>
      )}
      <View
        accessibilityRole={control.multiple ? undefined : 'radiogroup'}
        accessibilityLabel={control.label}
        style={control.chips ? styles.wrapping : undefined}
      >
        {visible.map(option => {
          const chosen = selected.includes(option.value);
          return (
            <Pressable
              key={option.value}
              accessibilityLabel={option.label}
              accessibilityRole={control.multiple ? 'checkbox' : 'radio'}
              accessibilityState={{ checked: chosen }}
              style={
                control.chips
                  ? [styles.option, styles.chip, chosen && styles.chipChosen]
                  : [
                      styles.option,
                      squareCheckbox && styles.checkboxRow,
                      chosen && styles.chosen,
                    ]
              }
              onPress={() => {
                if (!owns() || !matches(option.label, queryRef.current)) return;
                const previous = pendingSelection.current;
                const next = previous.includes(option.value)
                  ? previous.filter(value => value !== option.value)
                  : control.multiple
                    ? [...previous, option.value]
                    : [option.value];
                pendingSelection.current = next;
                tabSelections?.write(control, next);
                setSelected(next);
              }}
            >
              {control.chips && chosen ? <AppSymbol name="checkmark" /> : null}
              <AppText
                allowFontScaling
                style={
                  control.chips || squareCheckbox
                    ? styles.wrappingLabel
                    : undefined
                }
              >
                {option.label}
              </AppText>
              {squareCheckbox ? (
                <AccentCheckboxIndicator checked={chosen} compact />
              ) : null}
            </Pressable>
          );
        })}
      </View>
    </>
  );
}
const styles = StyleSheet.create({
  wrapping: { flexDirection: 'row', flexWrap: 'wrap', gap: appSpacing.sm },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 1,
    maxWidth: '100%',
    paddingVertical: appSpacing.tight,
    gap: appSpacing.tight,
    borderWidth: 1,
    borderColor: appColors.border,
    borderRadius: appRadii.xxl,
  },
  wrappingLabel: { flexShrink: 1 },
  chipChosen: {
    borderRadius: appRadii.full,
    borderColor: appColors.primaryText,
    backgroundColor: appColors.primarySoft,
  },
  option: {
    minHeight: 44,
    paddingHorizontal: appSpacing.md,
    justifyContent: 'center',
  },
  checkboxRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: appSpacing.tight,
  },
  chosen: { backgroundColor: appColors.primarySoft, borderRadius: appRadii.sm },
});
