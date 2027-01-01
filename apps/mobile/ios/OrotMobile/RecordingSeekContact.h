#pragma once

#include <algorithm>
#include <cmath>
#include <optional>

// A recording contact owns presentation only. Playback's clock remains the
// authoritative position, including while the pointer has not moved enough
// to distinguish a scrub from a vertical scroll.
class RecordingSeekContact {
  public:
    enum class Direction { pending, scrub, scroll };

    bool start(double x, double y, bool onThumb, double thumbCenter) {
        if (active_)
            return false;
        active_ = true;
        changedRange_ = false;
        direction_ = Direction::pending;
        originX_ = x;
        originY_ = y;
        thumbHeld_ = onThumb;
        offset_ = onThumb ? x - thumbCenter : 0;
        return true;
    }

    Direction classify(double x, double y) {
        if (!active_ || direction_ != Direction::pending)
            return direction_;
        const double dx = std::abs(x - originX_);
        const double dy = std::abs(y - originY_);
        // Keep the existing eight-point directional admission. Equal motion
        // resolves horizontally, as in the existing recording control.
        if (std::max(dx, dy) >= 8) {
            direction_ = dy > dx ? Direction::scroll : Direction::scrub;
        }
        return direction_;
    }

    bool active() const { return active_; }
    void rangeChanged() {
        if (active_)
            changedRange_ = true;
    }

    std::optional<double> preview(double x, double lowerCenter, double upperCenter,
                                  double maximum) const {
        if (!active_ || changedRange_ || direction_ == Direction::scroll ||
            (thumbHeld_ && direction_ != Direction::scrub) || !std::isfinite(maximum) ||
            maximum <= 0 || lowerCenter == upperCenter)
            return std::nullopt;
        // UIKit supplies the actual endpoint thumb centers, including RTL.
        const double fraction = (x - offset_ - lowerCenter) / (upperCenter - lowerCenter);
        return std::clamp(fraction, 0.0, 1.0) * maximum;
    }

    void cancel() {
        active_ = false;
        changedRange_ = false;
        direction_ = Direction::pending;
    }

  private:
    bool active_ = false;
    bool changedRange_ = false;
    bool thumbHeld_ = false;
    Direction direction_ = Direction::pending;
    double originX_ = 0;
    double originY_ = 0;
    double offset_ = 0;
};
