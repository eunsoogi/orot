import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

// Host composition of the shared title blur (#3176) with the recipe and taper
// stops the app compiles. All content is synthetic; UIKit's own blur and the
// owner's device capture are outside this oracle.
const oracle = String.raw`import Foundation
typealias R = TitleBlurRecipe

struct Caller { let name: String; let host: Double; let reach: Double; let solidInset: Double }
let safeTop = 60.0
// TitleBlurSurface callers: FloatingAssistantSurface (At a Glance and conversation
// profile) and both medical document library titles, with their reach and inset.
let callers = [
    Caller(name: "profile", host: 116, reach: 40, solidInset: 40),
    Caller(name: "library pinned", host: 66, reach: 52, solidInset: 40),
    Caller(name: "library scrolling", host: 66, reach: 52, solidInset: 40),
]
// Screen canvases of appColors.background, sRGB 0...1, per channel.
let canvases: [(String, [Double])] = [
    ("dark", [0, 0, 0]),
    ("light", [0xF2 / 255.0, 0xF4 / 255.0, 0xF6 / 255.0]),
]

// The same linear gradient interpolation CAGradientLayer draws.
func mask(_ caller: Caller, row: Double, reduceTransparency: Bool) -> Double {
    let height = safeTop + caller.host + caller.reach
    let start = max(0, 1 - (caller.host + caller.reach) / height)
    let end = reduceTransparency ? max(0, 1 - caller.solidInset / height) : 1
    let locations = R.taperLocations(start: min(start, end), end: end, solid: reduceTransparency)
    let alphas = R.taperAlphas(solid: reduceTransparency)
    let y = row / height
    for index in 0 ..< locations.count - 1 where y >= locations[index] && y <= locations[index + 1] {
        let span = locations[index + 1] - locations[index]
        let t = span > 0 ? (y - locations[index]) / span : 0
        return alphas[index] + (alphas[index + 1] - alphas[index]) * t
    }
    return y < locations[0] ? alphas[0] : alphas[alphas.count - 1]
}

func rows(_ caller: Caller) -> [Double] {
    Array(stride(from: 0.0, through: safeTop + caller.host + caller.reach, by: 1))
}

func luminance(_ rgb: [Double]) -> Double {
    let linear = rgb.map { $0 <= 0.04045 ? $0 / 12.92 : pow(($0 + 0.055) / 1.055, 2.4) }
    return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]
}

func contrast(_ a: [Double], _ b: [Double]) -> Double {
    let (x, y) = (luminance(a), luminance(b))
    return (max(x, y) + 0.05) / (min(x, y) + 0.05)
}

var report: [String] = []
for caller in callers {
    for (appearance, canvas) in canvases {
        for reduce in [false, true] {
            // 1. Empty canvas: every row keeps the canvas color exactly; no band.
            var worst = 0.0
            for row in rows(caller) {
                let m = mask(caller, row: row, reduceTransparency: reduce)
                for c in 0 ..< 3 {
                    let out = R.composite(content: canvas[c], blurred: canvas[c], canvas: canvas[c],
                                          mask: m, reduceTransparency: reduce)
                    worst = max(worst, abs(out - canvas[c]) * 255)
                }
            }
            precondition(worst < 0.5, "\(caller.name) \(appearance) rt=\(reduce) band \(worst)/255")
            report.append("empty \(caller.name) \(appearance) rt=\(reduce) maxDelta=\(worst)")
        }
    }
    // 2. Control: the old system material, modelled from the owner's measured
    // 30/255 lift over black, shows a band that fades down the taper.
    var previous = Double.infinity
    var top = 0.0
    for row in rows(caller) {
        let m = mask(caller, row: row, reduceTransparency: false)
        let old = 30.0 * m
        precondition(old <= previous + 1e-9, "old band must fade downward")
        previous = old
        top = max(top, old)
    }
    precondition(top >= 29, "control must reproduce the measured band")
    report.append("control \(caller.name) oldTop=\(top)/255")

    // 3. Over content, the full-material rows show only the blur: sharp
    // synthetic stripes leave no trace beyond the blurred input.
    let stripes = (0 ..< 64).map { $0 % 8 < 4 ? 1.0 : 0.0 }
    let blurred = (0 ..< 64).map { x -> Double in
        let weights = (-24 ... 24).map { exp(-Double($0 * $0) / (2 * 64)) }
        let sum = (-24 ... 24).enumerated().reduce(0.0) { $0 + weights[$1.offset] * stripes[(x + $1.element + 64) % 64] }
        return sum / weights.reduce(0, +)
    }
    for row in rows(caller) where mask(caller, row: row, reduceTransparency: false) == 1 {
        let out = zip(stripes, blurred).map { R.composite(content: $0, blurred: $1, canvas: 0, mask: 1, reduceTransparency: false) }
        let sharp = stripes.max()! - stripes.min()!
        let seen = out.max()! - out.min()!
        precondition(seen < 0.05 * sharp, "\(caller.name) row \(row) leaks sharp content \(seen)")
    }
}

// 4. Legibility of the 34 pt library title over the worst synthetic content
// (pure white in dark, pure black in light), at its glyph rows 31...57 of the
// 24 pt inset, 42 pt line box; Reduce Transparency must stay readable too.
let library = callers[1]
let text: [String: [Double]] = [
    "dark": [0xF2 / 255.0, 0xF4 / 255.0, 0xF6 / 255.0],
    "light": [0x19 / 255.0, 0x1F / 255.0, 0x28 / 255.0],
]
for (appearance, canvas) in canvases {
    let content: [Double] = appearance == "dark" ? [1, 1, 1] : [0, 0, 0]
    for reduce in [false, true] {
        var lowest = Double.infinity
        for glyph in stride(from: 31.0, through: 57, by: 1) {
            let m = mask(library, row: safeTop + glyph, reduceTransparency: reduce)
            let out = (0 ..< 3).map { R.composite(content: content[$0], blurred: content[$0], canvas: canvas[$0],
                                                  mask: m, reduceTransparency: reduce) }
            lowest = min(lowest, contrast(text[appearance]!, out))
        }
        precondition(lowest >= 3, "library title \(appearance) rt=\(reduce) contrast \(lowest)")
        report.append("title \(appearance) rt=\(reduce) minContrast=\(String(format: "%.2f", lowest))")
    }
    // Over the empty canvas the title keeps its normal-text contrast.
    precondition(contrast(text[appearance]!, canvas) >= 4.5)
}
print(report.joined(separator: "\n"))
`;

test('the shared title blur adds no band over an empty canvas and keeps titles readable', () => {
  const directory = mkdtempSync(join(tmpdir(), 'orot-title-blur-'));
  try {
    const main = join(directory, 'main.swift');
    writeFileSync(main, oracle);
    const executable = join(directory, 'title-blur-oracle');
    execFileSync('swiftc', [
      'apps/mobile/ios/Navigation/TitleBlurRecipe.swift',
      main,
      '-o',
      executable,
    ]);
    const output = execFileSync(executable, { encoding: 'utf8' });
    process.stdout.write(output);
    assert.match(output, /empty library pinned dark rt=false maxDelta=0\.0/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('the title blur keeps only backdrop blur filters', () => {
  const directory = mkdtempSync(join(tmpdir(), 'orot-title-blur-filters-'));
  try {
    const main = join(directory, 'main.swift');
    writeFileSync(
      main,
      `precondition(TitleBlurRecipe.keepsBackdropFilter(named: "gaussianBlur"))
precondition(TitleBlurRecipe.keepsBackdropFilter(named: "variableBlur"))
precondition(TitleBlurRecipe.isBlurFilter(named: "gaussianBlur"))
// Range normalization is color-neutral and stays, but is not a blur on its own.
precondition(TitleBlurRecipe.keepsBackdropFilter(named: "sdrNormalize"))
precondition(!TitleBlurRecipe.isBlurFilter(named: "sdrNormalize"))
for name in ["colorSaturate", "colorMatrix", "luminanceCurveMap", "colorBrightness", "sourceOver"] {
    precondition(!TitleBlurRecipe.keepsBackdropFilter(named: name), name)
}
precondition(!TitleBlurRecipe.keepsBackdropFilter(named: nil))
`,
    );
    const executable = join(directory, 'title-blur-filters');
    execFileSync('swiftc', [
      'apps/mobile/ios/Navigation/TitleBlurRecipe.swift',
      main,
      '-o',
      executable,
    ]);
    assert.doesNotThrow(() => execFileSync(executable));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
