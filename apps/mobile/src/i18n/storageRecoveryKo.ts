// Shown at startup when the stored records themselves cannot be opened.
// The copy never claims data was deleted by the app: it was not.
export const storageRecoveryKo = {
  'storageRecovery.fileMissing.title': '저장된 기록을 찾을 수 없어요.',
  'storageRecovery.fileMissing.body':
    '이 iPhone에 오롯 기록 파일이 없어요. 앱을 삭제했다가 다시 설치했거나 기기 백업 복원이 아직 끝나지 않았을 때 이렇게 보여요. 기록을 여는 암호 키는 지우지 않고 그대로 두었어요.',
  'storageRecovery.keyMissing.title': '저장된 기록을 열 수 없어요.',
  'storageRecovery.keyMissing.body':
    '기록을 여는 암호 키를 찾을 수 없어요. 기존 기록을 지키려고 새 기록을 만들지 않았어요. 기기 백업 복원이 끝났는지 확인한 뒤 다시 확인해 주세요.',
  'storageRecovery.partial.title': '기록 파일 일부만 남아 있어요.',
  'storageRecovery.partial.body':
    '기록 파일 일부만 남아 있어요. 기존 기록을 지키려고 새 기록을 만들지 않았어요. 기기 백업 복원이 끝났는지 확인한 뒤 다시 확인해 주세요.',
  'storageRecovery.backup.title': '백업에서 복구',
  'storageRecovery.backup.body':
    '오롯 안에서는 백업을 복구할 수 없어요. iCloud 기기 백업은 iPhone을 초기화한 뒤 처음 설정할 때만 복원할 수 있어요. 복원이 진행 중이라면 끝난 뒤 다시 확인을 눌러 주세요.',
  'storageRecovery.checkAgain': '다시 확인',
  'storageRecovery.startFresh': '새로 시작',
  'storageRecovery.confirm.title': '새로 시작할까요?',
  'storageRecovery.confirm.body':
    '기록이 없는 상태로 시작해요. 새로 시작하면 되돌릴 수 없어요. 이전 기록은 iCloud 기기 백업으로 iPhone 전체를 복원할 때만 돌아와요.',
  'storageRecovery.confirm.action': '새로 시작하기',
  'storageRecovery.cancel': '취소',
  'storageRecovery.startFreshFailed':
    '새로 시작하지 못했어요. 기록 파일 상태가 바뀌었을 수 있어요. 다시 확인해 주세요.',
} as const;
