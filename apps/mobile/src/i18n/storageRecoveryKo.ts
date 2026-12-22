// Shown at startup when the stored records themselves cannot be opened.
// Restoring the iCloud device backup comes first; the copy never claims the
// app deleted anything, because it did not.
export const storageRecoveryKo = {
  'storageRecovery.fileMissing.title': '저장된 기록을 찾을 수 없어요',
  'storageRecovery.fileMissing.body':
    '이 iPhone의 오롯 저장 공간이 비어 있어요. 기록과 녹음 파일이 없지만, 기록을 여는 암호 키는 그대로 남아 있어요. 기록이 사라지기 전에 만든 iCloud 백업이 있다면 복원으로 되찾을 수 있어요.',
  'storageRecovery.keyMissing.title': '저장된 기록을 열 수 없어요',
  'storageRecovery.keyMissing.body':
    '기록을 여는 암호 키를 찾을 수 없어요. 기존 기록을 지키려고 새 기록을 만들지 않았어요. iCloud 백업을 복원하면 기록과 키가 함께 돌아와요.',
  'storageRecovery.partial.title': '기록 파일 일부만 남아 있어요',
  'storageRecovery.partial.body':
    '기록 파일 중 일부가 없어 기록을 열 수 없어요. 기존 기록을 지키려고 새 기록을 만들지 않았어요. 기록이 사라지기 전에 만든 iCloud 백업이 있다면 복원으로 되찾을 수 있어요.',
  'storageRecovery.check.title': '1. 마지막 백업 시각 확인',
  'storageRecovery.check.body':
    '설정 > 사용자 이름 > iCloud > iCloud 백업에서 마지막으로 성공한 백업 시각을 확인해 주세요. 기록이 사라지기 전 시각이어야 그 백업에 기록이 들어 있어요.',
  'storageRecovery.check.lastSeen':
    '이 iPhone에 기록이 있는 것을 마지막으로 확인한 날은 {date}이에요. 이날 이후에 만든 백업은 기록이 사라진 뒤의 것일 수 있어요.',
  'storageRecovery.restore.title': '2. iCloud 기기 백업으로 iPhone 복원',
  'storageRecovery.restore.body':
    'iPhone 전체를 iCloud 기기 백업으로 되돌리는 방법이에요. iPhone을 지운 뒤 처음 설정 화면에서 iCloud 백업을 골라야 하고, iPhone 전체가 그 백업 시점으로 돌아가요. 자세한 방법은 Apple 안내를 확인해 주세요.',
  'storageRecovery.restore.link': 'Apple 복원 안내 열기',
  'storageRecovery.restore.linkHint': 'Safari에서 Apple 지원 페이지가 열려요',
  'storageRecovery.restore.linkFailed':
    "Apple 안내를 열지 못했어요. Safari에서 support.apple.com을 열고 'iCloud 백업에서 복원'을 검색해 주세요.",
  'storageRecovery.warning':
    'iPhone 전체를 복원하기 전에는 오롯을 삭제하거나 iCloud 백업을 삭제하지 마세요. iPhone 지우기는 복원을 시작할 때만 해 주세요.',
  'storageRecovery.checkAgain': '다시 확인',
  'storageRecovery.restoreFailed':
    '복원하지 못했어요. 기존 기록과 키는 그대로 두었어요. 다시 시도해 주세요.',
  'storageRecovery.fresh.title': '복원할 백업이 없다면',
  'storageRecovery.startFresh': '기록 없이 새로 시작',
  'storageRecovery.confirm.title': '기록 없이 새로 시작할까요?',
  'storageRecovery.confirm.body':
    '빈 기록으로 새로 시작해요. 이 선택은 취소할 수 없어요. 암호 키는 그대로 두어서, 기록이 들어 있는 iCloud 백업으로 iPhone을 복원하면 그 시점의 기록을 다시 열 수 있어요. 대신 새로 시작한 뒤 남긴 기록은 복원하면 사라져요.',
  'storageRecovery.confirm.action': '새로 시작하기',
  'storageRecovery.cancel': '취소',
  'storageRecovery.startFreshFailed':
    '새로 시작하지 못했어요. 기록 파일 상태가 바뀌었을 수 있어요. 다시 확인해 주세요.',
} as const;
