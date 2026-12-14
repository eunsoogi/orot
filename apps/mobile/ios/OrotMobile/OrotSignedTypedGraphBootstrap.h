#pragma once

// Private typed-device runtime startup. The capsule is an app-signed source
// resource, not model data and never a downloaded or dev-server script.
#import <Foundation/Foundation.h>
#include <CommonCrypto/CommonDigest.h>
#include <jsi/jsi.h>
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>

#include <array>
#include <cerrno>
#include <cstring>
#include <memory>
#include <optional>
#include <string>
#include <string_view>

namespace orot::typed_graph_bootstrap {
namespace jsi = facebook::jsi;

inline constexpr char kReceipt[] = "OrotTypedGraphMain.json";
inline constexpr size_t kMaxInput = 32 * 1024 * 1024;
inline constexpr size_t kMaxReceipt = 4096;

struct File {
    int fd;
    ~File() {
        if (fd >= 0)
            close(fd);
    }
};

inline bool SameDescriptor(const struct stat &a, const struct stat &b) noexcept {
    return a.st_dev == b.st_dev && a.st_ino == b.st_ino && a.st_size == b.st_size &&
           a.st_mtimespec.tv_sec == b.st_mtimespec.tv_sec &&
           a.st_mtimespec.tv_nsec == b.st_mtimespec.tv_nsec &&
           a.st_ctimespec.tv_sec == b.st_ctimespec.tv_sec &&
           a.st_ctimespec.tv_nsec == b.st_ctimespec.tv_nsec;
}

// Read the fixed resource from the actual signed enclosing app directory.
// Directory and file symlinks, shrink/replace and extra bytes fail closed.
inline std::optional<std::string> ReadFile(int root, const char *name, size_t limit) {
    File file{openat(root, name, O_RDONLY | O_CLOEXEC | O_NOFOLLOW)};
    struct stat first{}, last{}, entry{};
    if (file.fd < 0 || fstat(file.fd, &first) || !S_ISREG(first.st_mode) || first.st_size <= 0 ||
        static_cast<uint64_t>(first.st_size) > limit)
        return {};
    std::string data(static_cast<size_t>(first.st_size), '\0');
    for (size_t read = 0; read < data.size();) {
        const ssize_t count = ::read(file.fd, data.data() + read, data.size() - read);
        if (count < 0 && errno == EINTR)
            continue;
        if (count <= 0)
            return {};
        read += static_cast<size_t>(count);
    }
    char extra;
    if (::read(file.fd, &extra, 1) != 0 || fstat(file.fd, &last) ||
        fstatat(root, name, &entry, AT_SYMLINK_NOFOLLOW) || !S_ISREG(entry.st_mode) ||
        !SameDescriptor(first, last) || !SameDescriptor(first, entry))
        return {};
    return data;
}

inline std::string SHA256(std::string_view bytes) {
    std::array<unsigned char, CC_SHA256_DIGEST_LENGTH> digest{};
    if (!CC_SHA256(bytes.data(), static_cast<CC_LONG>(bytes.size()), digest.data()))
        return {};
    constexpr char hex[] = "0123456789abcdef";
    std::string result(digest.size() * 2, '\0');
    for (size_t i = 0; i < digest.size(); ++i) {
        result[2 * i] = hex[digest[i] >> 4];
        result[2 * i + 1] = hex[digest[i] & 15];
    }
    return result;
}

inline bool IsOriginalMainURL(NSBundle *app, NSURL *sourceURL) {
    NSURL *expected = [app.bundleURL URLByAppendingPathComponent:@"main.jsbundle"];
    return app == NSBundle.mainBundle && app.bundleIdentifier.length && sourceURL.isFileURL &&
           [sourceURL.path isEqualToString:expected.path] && !sourceURL.query &&
           !sourceURL.fragment;
}

inline bool AuthenticatesOriginalMain(NSBundle *app, const jsi::Buffer &buffer) noexcept {
    @autoreleasepool {
        try {
            if (!app || app != NSBundle.mainBundle || !app.bundleIdentifier.length ||
                !buffer.size() || buffer.size() > kMaxInput || !buffer.data())
                return false;
            NSURL *url = app.bundleURL.URLByResolvingSymlinksInPath;
            const char *path = url.fileSystemRepresentation;
            if (!path || !url.isFileURL)
                return false;
            File root{open(path, O_DIRECTORY | O_RDONLY | O_CLOEXEC | O_NOFOLLOW)};
            if (root.fd < 0)
                return false;
            const auto typed = ReadFile(root.fd, "OrotLLGuidanceSignedRuntime.json", kMaxReceipt);
            if (!typed)
                return false;
            NSData *typedBytes = [NSData dataWithBytes:typed->data() length:typed->size()];
            NSDictionary *profile = [NSJSONSerialization JSONObjectWithData:typedBytes
                                                                    options:0
                                                                      error:NULL];
            if (![profile isKindOfClass:NSDictionary.class] || ![profile[@"schema"] isEqual:@2] ||
                ![profile[@"profile"] isEqual:@"llguidance-cpu-typed-receiver-v2"] ||
                ![profile[@"typedProductAdmission"] isEqual:@YES] ||
                ![profile[@"appBundleID"] isEqual:app.bundleIdentifier] ||
                ![profile[@"typedHeaderSHA256"]
                    isEqual:@"3a9d5824f784677e6dadc8c4c33f73c32d1c33bf316f0f89c845682af8009a2b"])
                return false;
            const auto manifest = ReadFile(root.fd, kReceipt, kMaxReceipt);
            const std::string_view source(reinterpret_cast<const char *>(buffer.data()),
                                          buffer.size());
            if (!manifest || source.find('\0') != std::string_view::npos)
                return false;
            NSData *bytes = [NSData dataWithBytes:manifest->data() length:manifest->size()];
            NSDictionary *receipt = [NSJSONSerialization JSONObjectWithData:bytes
                                                                    options:0
                                                                      error:NULL];
            if (![receipt isKindOfClass:NSDictionary.class] || receipt.count != 6 ||
                ![receipt[@"schema"] isEqual:@2] ||
                ![receipt[@"profile"] isEqual:@"orot-typed-graph-single-realm-v1"] ||
                ![receipt[@"entry"] isEqual:@"main.jsbundle"] ||
                ![receipt[@"appBundleID"] isEqual:app.bundleIdentifier] ||
                ![receipt[@"sourceByteLength"] isEqual:@(buffer.size())])
                return false;
            NSString *digest = receipt[@"sourceSHA256"];
            if (![digest isKindOfClass:NSString.class] || digest.length != 64 ||
                !digest.UTF8String || SHA256(source) != digest.UTF8String)
                return false;
            return true;
        } catch (...) {
            return false;
        }
    }
}

struct Capsule final {
    jsi::Function runSelected;
    jsi::Function verify;
};

// The prepared RN observer supplies the result of the one original bundle evaluation.
inline std::unique_ptr<Capsule> ReadEvaluationResult(jsi::Runtime &runtime,
                                                     const jsi::Value &result) noexcept {
    try {
        if (!result.isObject())
            return {};
        auto capsule = result.getObject(runtime);
        const auto abi = capsule.getProperty(runtime, "abi");
        if (!abi.isString() ||
            abi.getString(runtime).utf8(runtime) != "orot-typed-graph-capsule-v1")
            return {};
        return std::make_unique<Capsule>(
            Capsule{capsule.getPropertyAsFunction(runtime, "runSelected"),
                    capsule.getPropertyAsFunction(runtime, "verifyCanonicalOffer")});
    } catch (...) {
        return {};
    }
}
} // namespace orot::typed_graph_bootstrap
