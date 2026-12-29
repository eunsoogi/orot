import { screen } from '@testing-library/react-native';
import { t } from '../../i18n';

const hidden = { includeHiddenElements: true };
const texts = {
  muted: t('ragConversation.voice.muted'),
  ended: t('ragConversation.voice.error'),
  consent: t('ragConversation.voice.settingsConsentRequired'),
};

/** What an open call screen tells the person about the call and lets them do. */
export function callScreen() {
  const symbol = screen.queryByTestId('voice-activity-symbol', hidden);
  return {
    texts: Object.entries(texts)
      .filter(([, text]) => screen.queryAllByText(text).length > 0)
      .map(([name]) => name),
    actions: ['mute', 'resume', 'end'].filter(
      name => screen.queryByTestId(`voice-call-${name}`) !== null,
    ),
    mutedIcon: symbol
      ? symbol.queryAll(item => item.props.symbolName === 'mic.slash').length >
        0
      : false,
  };
}

/** The one state of every ended call: no trace of a mute or of a missing consent. */
export const endedCall = {
  texts: ['ended'],
  actions: ['end'],
  mutedIcon: false,
};
export const mutedCall = {
  texts: ['muted'],
  actions: ['resume', 'end'],
  mutedIcon: true,
};
/** The call screen is closed and the composer says nothing about it. */
export const closedCall = { texts: [], actions: [], mutedIcon: false };
