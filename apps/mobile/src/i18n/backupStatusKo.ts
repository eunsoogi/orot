/** Backup state and error copy (design DECISIONS.md §1-A, #3237 PR 3). */
export const backupStatusKo = {
  'backup.state.unavailableInBuild.title':
    '이 버전에서는 iCloud 백업을 쓸 수 없어요',
  'backup.state.unavailableInBuild.body': '기록은 이 iPhone에 그대로 있어요.',
  'backup.state.icloudSignedOut.title': 'iCloud에 로그인하면 백업할 수 있어요',
  'backup.state.icloudSignedOut.body':
    'iPhone 설정에서 Apple 계정에 로그인하고 iCloud를 켜 주세요. 기록은 이 iPhone에 그대로 있어요.',
  'backup.state.icloudRestricted.title':
    '이 iPhone에서는 iCloud를 쓸 수 없어요',
  'backup.state.icloudRestricted.body':
    '스크린 타임이나 기기 관리 설정으로 iCloud 사용이 제한돼 있어요. 기록은 이 iPhone에 그대로 있어요.',
  'backup.state.temporarilyUnavailable.title': 'iCloud에 잠시 연결할 수 없어요',
  'backup.state.temporarilyUnavailable.body': '잠시 뒤 다시 시도해요.',
  'backup.state.checking.title': '백업 상태를 확인하고 있어요',
  'backup.state.never.title': '아직 백업하지 않았어요',
  'backup.state.never.body':
    '첫 백업을 하면 이 iPhone을 잃어버리거나 앱을 다시 설치해도 기록을 되찾을 수 있어요.',
  'backup.state.firstInProgress.title': '첫 백업을 하고 있어요',
  'backup.state.firstInProgress.body':
    '파일 {total}개 중 {done}개를 올렸어요. 아직 복원할 수 있는 백업이 없어요.',
  'backup.state.firstInProgress.bodyNoProgress':
    '아직 복원할 수 있는 백업이 없어요.',
  'backup.state.preparing.title': '백업을 준비하고 있어요',
  'backup.state.uploading.title': '백업하고 있어요',
  'backup.state.uploading.body':
    '파일 {total}개 중 {done}개를 올렸어요. 화면을 닫아도 이어서 진행해요.',
  'backup.state.success.title': '백업됨',
  'backup.state.pendingChanges.title': '백업할 변경 사항이 있어요',
  'backup.state.pendingChanges.body': 'Wi-Fi에 연결되면 자동으로 백업해요.',
  'backup.state.autoOff.title': '자동 백업이 꺼져 있어요',
  'backup.state.waitingWifi.title': 'Wi-Fi에 연결되면 이어서 백업해요',
  'backup.state.waitingWifi.body':
    '셀룰러로 바로 백업하려면 지금 백업을 누르세요.',
  'backup.state.lowPower.title': '저전력 모드가 꺼지면 이어서 백업해요',
  'backup.state.lowData.title': '저데이터 모드가 꺼지면 이어서 백업해요',
  'backup.state.waitingNow.body': '바로 백업하려면 지금 백업을 누르세요.',
  'backup.state.locked.title': 'iPhone 잠금을 해제하면 이어서 백업해요',
  'backup.state.locked.body':
    '기록은 잠금 해제 중에만 읽을 수 있어서 그때 백업을 준비해요.',
  'backup.state.staleChanges.title':
    '{days}일 동안 변경 사항을 백업하지 못했어요',
  'backup.state.network.title': '네트워크에 연결되면 이어서 백업해요',
  'backup.state.accountChangedAuto.title':
    '다른 Apple 계정으로 바뀌어 자동 백업을 멈췄어요',
  'backup.state.accountChangedAuto.body':
    '이전 계정의 백업은 지우지 않았어요. 이 계정에 백업하려면 자동 백업을 다시 켜 주세요.',
  'backup.state.accountChanged.title': '이전과 다른 Apple 계정이에요',
  'backup.state.accountChanged.body':
    '이 iPhone은 지금까지 다른 Apple 계정에 백업했어요. 이전 계정의 백업은 지우지 않았어요.',
  'backup.state.quotaExceeded.title': 'iCloud 저장 공간이 부족해요',
  'backup.state.quotaExceeded.body':
    '백업하려면 약 {size}가 더 필요해요. 설정 > 사용자 이름 > iCloud에서 저장 공간을 정리하거나 늘려 주세요.',
  'backup.state.quotaExceeded.bodyNoSize':
    '백업할 공간이 부족해요. 설정 > 사용자 이름 > iCloud에서 저장 공간을 정리하거나 늘려 주세요.',
  'backup.state.deviceStorage.title': 'iPhone 저장 공간이 부족해요',
  'backup.state.deviceStorage.body':
    '백업을 준비하려면 약 {size}의 여유 공간이 필요해요. 설정 > 일반 > iPhone 저장 공간에서 확인해 주세요.',
  'backup.state.deviceStorage.bodyNoSize':
    '백업을 준비할 여유 공간이 부족해요. 설정 > 일반 > iPhone 저장 공간에서 공간을 확보해 주세요.',
  'backup.state.keyUnavailable.title': '백업 키를 준비하지 못했어요',
  'backup.state.keyUnavailable.body':
    'iPhone 잠금을 해제한 상태에서 다시 시도해 주세요. 계속 안 되면 iCloud 키체인이 켜져 있는지 확인해 주세요.',
  'backup.state.failed.title': '백업을 마치지 못했어요',
  'backup.state.failed.body':
    '이 iPhone의 기록은 그대로예요. 잠시 뒤 다시 시도해 주세요. 오류 코드: {code}',
  // Native failures carry no diagnostic number yet, so the code part is left
  // out rather than showing the word "failed" (copy review P2-1).
  'backup.state.failed.bodyNoCode':
    '이 iPhone의 기록은 그대로예요. 잠시 뒤 다시 시도해 주세요.',
  'backup.state.zoneReset.title': '이전 iCloud 백업이 삭제됐어요',
  'backup.state.zoneReset.body':
    'iCloud 설정에서 오롯 데이터가 삭제됐어요. 다음 백업부터 새로 보관해요.',
  // Shown under a successful backup that left files out (design review of #3268).
  'backup.state.skippedLarge.title':
    '파일 {count}개는 너무 커서 백업하지 못했어요',
  'backup.state.skippedLarge.body':
    '약 {limit}가 넘는 파일은 iCloud 백업에 넣을 수 없어요. 나머지 기록은 백업했어요. 이 파일은 이 iPhone에만 있어서, 백업으로 복원하면 빠져요.',
  // Used when the status holds no limit, such as an older status file.
  'backup.state.skippedLarge.bodyNoLimit':
    '너무 큰 파일은 iCloud 백업에 넣을 수 없어요. 나머지 기록은 백업했어요. 이 파일은 이 iPhone에만 있어서, 백업으로 복원하면 빠져요.',
  'backup.action.backupNow': '지금 백업',
  'backup.action.retry': '다시 시도',
  'backup.action.openSettings': 'iOS 설정 열기',
  'backup.action.enableAutoBackup': '자동 백업 켜기',
  'backup.action.adoptAccount': '이 계정에 백업',
  'backup.adoptAccount.title': '이 Apple 계정에 백업할까요?',
  'backup.adoptAccount.body':
    '이전 계정의 백업은 지우지 않아요. 이제부터 이 계정에 백업해요.',
  'backup.adoptAccount.cancel': '취소',
  'backup.adoptAccount.confirm': '이 계정에 백업',
} as const;
