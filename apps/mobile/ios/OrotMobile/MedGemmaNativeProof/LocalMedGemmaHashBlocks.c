#include "LocalMedGemmaHashBlocks.h"

#include <errno.h>
#include <string.h>
#include <unistd.h>

bool orot_local_medgemma_hash_fd_in_blocks(int fd, unsigned char output[32], void *hash,
                                           OrotModelHashUpdate update, OrotModelHashFinish finish,
                                           void *owner,
                                           OrotModelHashShouldContinue shouldContinue) {
    if (fd < 0 || !output || !hash || !update || !finish || !shouldContinue)
        return false;
    unsigned char block[OROT_MODEL_HASH_BLOCK_BYTES];
    for (;;) {
        if (!shouldContinue(owner))
            return false;
        const ssize_t count = read(fd, block, sizeof(block));
        const int readError = errno;
        if (!shouldContinue(owner))
            return false;
        if (count < 0 && readError == EINTR)
            continue;
        if (count < 0)
            return false;
        if (count == 0)
            break;
        if (!update(hash, block, (size_t)count))
            return false;
    }
    unsigned char digest[32];
    if (!shouldContinue(owner) || !finish(hash, digest) || !shouldContinue(owner))
        return false;
    memcpy(output, digest, sizeof(digest));
    return true;
}
