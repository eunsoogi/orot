#pragma once
#include <stdbool.h>
#include <stdint.h>
#ifdef __cplusplus
extern "C" {
#endif
// Private app-owned Settings bridge; native ticket only, no caller path,
// model ID, asset bytes, credentials, engine handle or provider mutation.
enum {
    OrotLocalMedGemmaCapacityUnavailable = 0,
    OrotLocalMedGemmaCapacityInsufficient = 1,
    OrotLocalMedGemmaCapacitySufficient = 2,
};
int32_t OrotLocalMedGemmaGetPreparationCapacity(bool includesDownload);
bool OrotLocalMedGemmaHasPreparedIdentity(void);
enum {
    OrotLocalMedGemmaPrepareRejected = 0,
    OrotLocalMedGemmaPrepareRetired = 1,
    OrotLocalMedGemmaPrepareLowSpace = 2,
    OrotLocalMedGemmaPrepareInstalled = 3,
    OrotLocalMedGemmaPrepareNeedsRecheck = 4,
    OrotLocalMedGemmaPrepareStorageUnavailable = 5,
};
int32_t OrotLocalMedGemmaPrepareReceived(uint64_t ticketHigh, uint64_t ticketLow);
#ifdef __cplusplus
}
#endif
