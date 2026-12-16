jest.mock('@react-native-community/datetimepicker', () => {
  const React = jest.requireActual('react');
  const { Pressable, Text } = jest.requireActual('react-native');
  return {
    __esModule: true,
    default: ({
      onChange,
      value,
    }: {
      onChange: (event: { type: string }, value?: Date) => void;
      value: Date;
    }) =>
      React.createElement(
        Pressable,
        {
          onPress: () => {
            const selected = new Date(value);
            selected.setHours(20, 15, 0, 0);
            onChange({ type: 'set' }, selected);
          },
          testID: 'mock-daily-reminder-time-change',
        },
        React.createElement(Text, null, 'Choose time'),
      ),
  };
});

export {};
