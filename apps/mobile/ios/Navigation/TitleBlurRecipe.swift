import Foundation

/// The color recipe of the shared title blur, free of UIKit so a host oracle can
/// composite it. The material only spreads what is behind it and pulls that toward
/// the screen's own canvas color. It never adds a tint of its own, so an empty
/// canvas keeps its exact color and luminance.
enum TitleBlurRecipe {
    /// Share of the canvas color laid over the blurred content for title legibility.
    /// Over the canvas itself the pull changes nothing. 0.8 keeps the 34 pt title at
    /// 3:1 over pure white (dark) or black (light) content across its glyph rows.
    static let canvasPull: Double = 0.8

    /// Taper alpha stops for the feathered material, top to bottom.
    static func taperAlphas(solid: Bool) -> [Double] {
        solid ? [1, 1, 1, 0.85, 0.45, 0, 0] : [1, 1, 0.88, 0.67, 0.34, 0]
    }

    /// Fractions of the fade span where the inner taper alphas sit.
    static func taperPoints(solid: Bool) -> [Double] {
        solid ? [0, 0.4, 0.6, 0.83, 1] : [0, 0.18, 0.4, 0.72, 1]
    }

    /// Mask locations for a fade that runs from `start` to `end` (unit height).
    static func taperLocations(start: Double, end: Double, solid: Bool) -> [Double] {
        [0] + taperPoints(solid: solid).map { start + (end - start) * $0 } + (solid ? [1] : [])
    }

    /// Filters that spread content.
    static func isBlurFilter(named name: String?) -> Bool {
        name?.lowercased().contains("blur") ?? false
    }

    /// Only filters that spread content, plus the color-neutral HDR-to-SDR range
    /// normalization, stay on the system backdrop. Its saturation, tint and
    /// luminance filters are what lift an empty black canvas.
    static func keepsBackdropFilter(named name: String?) -> Bool {
        isBlurFilter(named: name) || name == "sdrNormalize"
    }

    /// Gaussian sigma, in points, of the app-rendered fallback blur.
    static let fallbackBlurRadius: Double = 12

    /// The fallback samples content at this fraction of a point; the blur hides it.
    static let fallbackSampleScale: Double = 0.5

    /// The fallback resamples content this often while it is on screen.
    static let fallbackFramesPerSecond = 30

    /// After this many unchanged samples (half a second) the content rests and the
    /// fallback resamples at the idle rate until something changes again.
    static let fallbackIdleAfterSamples = 15
    static let fallbackIdleFramesPerSecond = 5

    /// One color channel (0...1) seen through the material at a row with taper
    /// alpha `mask`. `blurred` is the backdrop blur of `content`; Reduce
    /// Transparency replaces the blur with an opaque canvas fill.
    static func composite(content: Double, blurred: Double, canvas: Double, mask: Double,
                          reduceTransparency: Bool) -> Double
    {
        let material = reduceTransparency ? canvas : blurred + (canvas - blurred) * canvasPull
        return content + (material - content) * min(1, max(0, mask))
    }
}
