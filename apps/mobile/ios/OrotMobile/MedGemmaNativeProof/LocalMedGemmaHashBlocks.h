#pragma once
#include <stdbool.h>
#include <stddef.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef bool (*OrotModelHashShouldContinue)(void *owner);
typedef bool (*OrotModelHashUpdate)(void *hash, const unsigned char *input, size_t count);
typedef bool (*OrotModelHashFinish)(void *hash, unsigned char digest[32]);

enum { OROT_MODEL_HASH_BLOCK_BYTES = 64 * 1024 };

// Owns neither the already verified fd nor either callback context. Cancellation
// cannot recall a kernel read already in progress, but no additional block may
// start once the exact caller retires. No result is acknowledged on retirement.
bool orot_local_medgemma_hash_fd_in_blocks(int fd, unsigned char output[32], void *hash,
                                           OrotModelHashUpdate update, OrotModelHashFinish finish,
                                           void *owner, OrotModelHashShouldContinue shouldContinue);

#ifdef __cplusplus
}
#endif
