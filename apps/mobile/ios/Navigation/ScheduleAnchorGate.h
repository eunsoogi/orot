#pragma once
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <optional>

// One value packet belonging to one already-mounted Calendar row and one Fabric commit.
namespace orot {
struct AnchorSample {
    uint64_t generation;
    double rowTop, rowHeight, targetY;
};
struct AnchorGeometry {
    double rowTop, rowHeight, currentY, minY, maxY;
    bool exactOwner, idleScroll, asyncScrollState;
};
class ScheduleAnchorGate {
    uint64_t consumed = 0;
    std::optional<uint64_t> transaction;
    std::optional<AnchorSample> pending;

  public:
    void willMount(uint64_t number) {
        transaction = number;
        pending.reset();
    }
    void stage(AnchorSample sample, uint64_t number) {
        if (!transaction || *transaction != number || sample.generation <= consumed ||
            (pending && sample.generation <= pending->generation) ||
            !std::isfinite(sample.rowTop) || !std::isfinite(sample.rowHeight) ||
            !std::isfinite(sample.targetY) || sample.rowHeight <= 0)
            return;
        pending = sample;
    }
    struct Commit {
        uint64_t generation;
        double y;
    };
    std::optional<Commit> didMount(uint64_t number, AnchorGeometry geometry) {
        if (!transaction || *transaction != number)
            return {};
        transaction.reset();
        const auto selected = pending;
        pending.reset();
        if (!selected)
            return {};
        consumed = selected->generation; // Failed proof cannot replay in a later mount.
        if (!geometry.exactOwner || !geometry.idleScroll || !geometry.asyncScrollState ||
            !std::isfinite(geometry.rowTop) || !std::isfinite(geometry.rowHeight) ||
            !std::isfinite(geometry.currentY) || !std::isfinite(geometry.minY) ||
            !std::isfinite(geometry.maxY) || geometry.minY > geometry.maxY ||
            std::abs(geometry.rowTop - selected->rowTop) > 1.0 ||
            std::abs(geometry.rowHeight - selected->rowHeight) > 0.5)
            return {};
        // The pinned Yoga row is authoritative within the separately bounded
        // spacer-rounding tolerance. Preserve the anchor inside that measured row.
        const auto correction = geometry.rowTop - selected->rowTop;
        const auto y = std::clamp(selected->targetY + correction, geometry.minY, geometry.maxY);
        return Commit{selected->generation, y};
    }
    void retire() {
        if (pending)
            consumed = std::max(consumed, pending->generation);
        transaction.reset();
        pending.reset();
    }
};
} // namespace orot
