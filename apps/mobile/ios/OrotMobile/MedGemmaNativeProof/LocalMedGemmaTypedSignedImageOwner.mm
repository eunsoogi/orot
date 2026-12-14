// This source is a no-op outside the separately admitted typed iPhoneOS mode.
#if defined(OROT_LITERT_TYPED_PRODUCT_ADMISSION) && OROT_LITERT_TYPED_PRODUCT_ADMISSION
#include <TargetConditionals.h>

#if TARGET_OS_IOS && !TARGET_OS_SIMULATOR && !TARGET_OS_MACCATALYST && defined(__arm64__)
#import <CoreFoundation/CoreFoundation.h>
#import <Foundation/Foundation.h>

#include "LocalMedGemmaTypedNativeContinuation.h"

#include "LocalMedGemmaStandaloneLoadedImage.h"
#include "LocalMedGemmaTypedReceiverLinkage.h"
#include <CommonCrypto/CommonDigest.h>
#include <algorithm>
#include <cerrno>
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>

namespace orot::litert {
namespace {
constexpr size_t kReceiptLimit = 4 * 1024;
constexpr size_t kPlistLimit = 64 * 1024;
constexpr size_t kImageLimit = 64 * 1024 * 1024;

struct File {
    int fd;
    ~File() {
        if (fd >= 0)
            (void)close(fd);
    }
};

bool SameFile(const struct stat &a, const struct stat &b) noexcept {
    return a.st_dev == b.st_dev && a.st_ino == b.st_ino && a.st_size == b.st_size &&
           a.st_mtimespec.tv_sec == b.st_mtimespec.tv_sec &&
           a.st_mtimespec.tv_nsec == b.st_mtimespec.tv_nsec &&
           a.st_ctimespec.tv_sec == b.st_ctimespec.tv_sec &&
           a.st_ctimespec.tv_nsec == b.st_ctimespec.tv_nsec;
}

template <typename Sink>
bool ReadBounded(NSURL *url, size_t limit, const TypedFinalReplayOwner &waiter,
                 Sink sink) noexcept {
    if (!url.isFileURL || !waiter.Current())
        return false;
    const char *path = url.fileSystemRepresentation;
    char canonical[PATH_MAX];
    if (!path || !realpath(path, canonical) || strcmp(path, canonical))
        return false;
    File opened{open(canonical, O_RDONLY | O_CLOEXEC | O_NOFOLLOW)};
    struct stat initial{}, after{}, entry{};
    if (opened.fd < 0 || fstat(opened.fd, &initial) || !S_ISREG(initial.st_mode) ||
        initial.st_size <= 0 || static_cast<uint64_t>(initial.st_size) > limit)
        return false;

    std::array<unsigned char, 16 * 1024> chunk{};
    size_t remaining = static_cast<size_t>(initial.st_size);
    while (remaining && waiter.Current()) {
        const size_t size = std::min(remaining, chunk.size());
        const ssize_t n = read(opened.fd, chunk.data(), size);
        if (n < 0 && errno == EINTR)
            continue;
        if (n <= 0 || !sink(chunk.data(), static_cast<size_t>(n)))
            return false;
        remaining -= static_cast<size_t>(n);
    }
    unsigned char extra = 0;
    return !remaining && read(opened.fd, &extra, 1) == 0 && !fstat(opened.fd, &after) &&
           !lstat(canonical, &entry) && S_ISREG(entry.st_mode) && SameFile(initial, after) &&
           SameFile(initial, entry) && waiter.Current();
}

NSString *Digest(NSURL *url, size_t limit, const TypedFinalReplayOwner &waiter) noexcept {
    CC_SHA256_CTX context;
    if (CC_SHA256_Init(&context) != 1 ||
        !ReadBounded(url, limit, waiter, [&context](const unsigned char *data, size_t length) {
            return CC_SHA256_Update(&context, data, static_cast<CC_LONG>(length)) == 1;
        }))
        return nil;
    unsigned char digest[CC_SHA256_DIGEST_LENGTH];
    if (CC_SHA256_Final(digest, &context) != 1)
        return nil;
    constexpr char hex[] = "0123456789abcdef";
    char result[CC_SHA256_DIGEST_LENGTH * 2 + 1]{};
    for (size_t i = 0; i < CC_SHA256_DIGEST_LENGTH; ++i) {
        result[2 * i] = hex[digest[i] >> 4];
        result[2 * i + 1] = hex[digest[i] & 15];
    }
    return [NSString stringWithUTF8String:result];
}

NSDictionary *PackageReceipt(NSURL *root, NSString *application,
                             const TypedFinalReplayOwner &waiter) noexcept {
    if (!application.length)
        return nil;
    NSMutableData *data = [NSMutableData data];
    if (!data)
        return nil;
    NSURL *marker = [root URLByAppendingPathComponent:@"OrotLLGuidanceSignedRuntime.json"];
    if (!ReadBounded(marker, kReceiptLimit, waiter, [data](const unsigned char *p, size_t n) {
            [data appendBytes:p length:n];
            return true;
        }))
        return nil;
    id parsed = [NSJSONSerialization JSONObjectWithData:data options:0 error:NULL];
    if (![parsed isKindOfClass:NSDictionary.class])
        return nil;
    NSDictionary *receipt = parsed;
    if (receipt.count != 9 || receipt[@"typedProductAdmission"] != (__bridge id)kCFBooleanTrue)
        return nil;
    if (![receipt[@"schema"] isEqual:@2] ||
        ![receipt[@"profile"] isEqual:@"llguidance-cpu-typed-receiver-v2"] ||
        ![receipt[@"upstream"] isEqual:@"5a1cfa11ddc9c46c81a9641224ab4204c1ae8f83"] ||
        ![receipt[@"appBundleID"] isEqual:application] ||
        ![receipt[@"frameworkBundleID"] isEqual:@"com.orot.validation.litertlm"] ||
        ![receipt[@"typedHeaderSHA256"]
            isEqual:@"3a9d5824f784677e6dadc8c4c33f73c32d1c33bf316f0f89c845682af8009a2b"])
        return nil;
    return receipt;
}

struct TypedImageHold {
    const std::shared_ptr<void> loaded;
    const TypedFinalReplayOwner waiter;
    const OrotLiteRTTypedReceiverV2Bindings table;

    static bool Current(const void *raw) noexcept {
        const auto &self = *static_cast<const TypedImageHold *>(raw);
        return self.loaded && self.waiter.Current();
    }

    static bool Bind(const void *raw, OrotLiteRTTypedReceiverV2Bindings *out) noexcept {
        if (!out)
            return false;
        memset(out, 0, sizeof *out);
        const auto &self = *static_cast<const TypedImageHold *>(raw);
        if (!Current(raw))
            return false;
        *out = self.table;
        if (Current(raw))
            return true;
        memset(out, 0, sizeof *out);
        return false;
    }
};
} // namespace

TypedSignedImageWitness
AcquireTypedSignedImageForWaiter(const TypedFinalReplayOwner &waiter) noexcept {
    if (!waiter.Current())
        return {};
    @autoreleasepool {
        // iOS's enclosing app signature seals the receipt; this code only checks provenance.
        // No fallback to schema 1, a user directory, replacement dylib, or unsigned framework.
        NSBundle *app = NSBundle.mainBundle;
        NSURL *root = app.bundleURL.URLByResolvingSymlinksInPath;
        NSDictionary *receipt = PackageReceipt(root, app.bundleIdentifier, waiter);
        if (!receipt)
            return {};
        NSURL *framework = [root URLByAppendingPathComponent:@"Frameworks/OrotLiteRTLM.framework"];
        NSURL *image = [framework URLByAppendingPathComponent:@"OrotLiteRTLM"];
        NSURL *plist = [framework URLByAppendingPathComponent:@"Info.plist"];
        const char *expected = image.fileSystemRepresentation;
        if (!expected || !waiter.Current())
            return {};
        char path[PATH_MAX];
        void *raw = OpenStandaloneLoadedImage(path);
        if (!raw)
            return {};
        try {
            std::shared_ptr<void> loaded(raw, [](void *handle) { (void)dlclose(handle); });
            if (strcmp(path, expected))
                return {};
            NSString *plistDigest = Digest(plist, kPlistLimit, waiter);
            NSString *imageDigest = Digest(image, kImageLimit, waiter);
            if (!plistDigest || !imageDigest || ![receipt[@"plistSHA256"] isEqual:plistDigest] ||
                ![receipt[@"imageSHA256"] isEqual:imageDigest] || !waiter.Current())
                return {};
            LoadedImage exact{loaded.get(), path};
            OrotLiteRTTypedReceiverV2Bindings table{};
            if (!OrotLiteRTSupportsTypedToolReceiverV2ABI(OwnSymbol, &exact) ||
                !ReadTypedReceiverBindings(&exact, &table) || !waiter.Current())
                return {};
            auto hold = std::make_shared<const TypedImageHold>(
                TypedImageHold{std::move(loaded), waiter, table});
            return {std::move(hold), TypedImageHold::Current, TypedImageHold::Bind};
        } catch (const std::bad_alloc &) {
            return {};
        }
    }
}
} // namespace orot::litert
#endif // iPhoneOS arm64
#endif // typed product admission
