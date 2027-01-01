#pragma once

#include <algorithm>
#include <cmath>

// Continuous UI controls emit values on the requested finite discrete grid.
// Recording uses a zero step and separately controls when a seek is emitted.
struct AppSliderRange {
    double minimum;
    double maximum;
    double step;

    AppSliderRange(double lower, double upper, double interval)
        : minimum(std::isfinite(lower) ? lower : 0),
          maximum(std::isfinite(upper) ? std::max(minimum, upper) : minimum),
          step(std::isfinite(interval) && interval > 0 ? interval : 0) {}

    bool usable() const { return maximum > minimum; }

    double quantize(double input) const {
        if (!std::isfinite(input))
            return minimum;
        double bounded = std::clamp(input, minimum, maximum);
        if (step > 0) {
            bounded = minimum + std::round((bounded - minimum) / step) * step;
        }
        return std::clamp(bounded, minimum, maximum);
    }
};
