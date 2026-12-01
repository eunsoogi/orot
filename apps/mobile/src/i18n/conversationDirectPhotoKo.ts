/** UI copy for the explicitly selected image route, distinct from OCR. */
export const conversationDirectPhotoKo = {
  'ragConversation.photo.localRetentionTitle': '보낸 사진을 이 기기에 보관',
  'ragConversation.photo.localRetentionDisclosure':
    '전송을 마친 사진은 원본 대신 전송용으로 변환한 사본만 이 기기에 보관하는 데 동의해요. 사본은 기기 백업에 포함되지 않으며, 해당 대화 메시지를 삭제하면 함께 삭제돼요.',
  'ragConversation.photo.localRetentionAllow': '보관에 동의',
  'ragConversation.photo.localRetentionCancel': '취소',
  'ragConversation.photo.localRetentionRevoke': '사진 보관 동의 철회',
  'ragConversation.photo.localRetentionRevoked': '사진 보관 동의를 철회했어요.',
  'ragConversation.photo.localRetentionError':
    '사진 보관 설정을 저장하지 못했어요.',
  'ragConversation.photo.localRetentionUnavailable':
    '기기의 잠금을 풀고 현재 대화 모델의 사진 전송 동의를 확인해 주세요.',
  'ragConversation.photo.openFullScreen': '첨부 사진 전체 화면으로 보기',
  'ragConversation.photo.closeFullScreen': '사진 닫기',
  'ragConversation.photo.imageDisclosure':
    '첨부한 사진을 이미지로 보냅니다. 텍스트로 바꿔 보내지 않아요.',
  'ragConversation.photo.imageInvalid':
    '이 사진을 준비할 수 없어요. 다른 사진을 선택해 주세요.',
  'ragConversation.photo.imageUnsupported':
    '선택한 AI에서 사진을 이미지로 전송할 수 없어요. 사진을 빼거나 사진을 지원하는 모델을 선택해 주세요.',
  'ragConversation.photo.imageUnavailable':
    '사진을 전송할 수 없어요. 다른 AI나 텍스트로 자동 전송하지 않았어요.',
  'ragConversation.photo.imageSettingsRequired':
    '사진 전송에 동의하지 않았거나 동의가 변경됐어요. 대화 모델 설정에서 전송 범위를 확인해 주세요.',
  'ragConversation.photo.imageReplyNotSaved':
    '사진 답변을 안전하게 저장하지 못했어요. 다시 자동으로 전송하지 않았어요.',
  'ragConversation.photo.groupSelectHint':
    '한 번에 사진을 최대 세 장 선택해요.',
  'ragConversation.photo.groupConsentTitle':
    '{provider}로 선택한 사진을 보낼까요?',
  'ragConversation.photo.groupConsentPrompt':
    '미리보기 순서대로 사진 {count}장과 입력한 질문을 보내요.',
  'ragConversation.photo.groupConsentOnly':
    '미리보기 순서대로 사진 {count}장만 보내요.',
  'ragConversation.photo.imageSettingsConsent':
    '사진을 이미지로 보내는 경우, 선택한 사진 최대 세 장과 입력한 질문만 {recipient}의 {model}로 전송합니다. 다른 대화나 건강 기록을 자동으로 첨부하지 않습니다. 선택한 사진에 보이는 정보와 질문에 입력한 건강 정보는 전송됩니다. 사진 원본은 저장하지 않습니다. 입력한 질문과 사진에서 읽은 정보가 포함될 수 있는 답변, 사진 첨부 표시는 보호된 대화 기록에 저장하며, iOS 기기 백업에 포함될 수 있습니다. 모델 설정에서 다음 전송에 대한 동의를 철회할 수 있습니다. 저장된 질문과 답변은 대화에서 삭제할 수 있습니다.',
} as const;
