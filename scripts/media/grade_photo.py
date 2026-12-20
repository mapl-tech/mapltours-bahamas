"""The one grade every photo on the site gets, so a set from several sources reads as one.

Not part of the build. Run it on the original (the `source` in lib/partner-media.json), never on a graded file,
and record the edit there (`edit`). Needs python3 with numpy, opencv-python and Pillow.

Measured from each photo, so one recipe gives a consistent set without flattening any of them:
  1. levels: luminance 0.3rd/99.7th percentiles to 0.015/0.975, R, G and B scaled together so hues hold, the black point
     lifted by at most 0.1 and the white point stretched by at most 1.25x;
  2. midtones: a gamma moving the median luminance 60% of the way to 0.46, kept within 0.82..1.18;
  3. contrast: a gentle S-curve on lightness (30%);
  4. clarity: a wide unsharp mask on lightness, midtones only (no halos on skies or highlights);
  5. vibrance: chroma raised more where it is low, half as much on skin tones;
  6. sharpening: a fine unsharp mask on lightness with a threshold (noise and JPEG blocks left alone), stronger on
     softer photos (by the Laplacian variance at 960 px wide: 0.9 at 100 or less, 0.3 at 2000 or more).
The site's files are saved as WebP at quality 90 (next/image makes the sizes it serves from them).

usage: python3 scripts/media/grade_photo.py ORIGINAL OUT.webp [--q 90]
"""
import sys
import numpy as np, cv2
from PIL import Image

def smoothstep(x):
    return x * x * (3 - 2 * x)

def usm(L, sigma, amount, threshold=0.0):
    blur = cv2.GaussianBlur(L, (0, 0), sigma)
    d = L - blur
    if threshold:
        d = np.where(np.abs(d) < threshold, d * (np.abs(d) / threshold), d)
    return L + amount * d

def grade(rgb8, strength=1.0):
    a = rgb8.astype(np.float32) / 255.0
    h, w = a.shape[:2]
    lum = 0.2126 * a[..., 0] + 0.7152 * a[..., 1] + 0.0722 * a[..., 2]
    lo, hi = (float(v) for v in np.percentile(lum, [0.3, 99.7]))
    lo = min(lo, 0.10)                      # never lift the black point by more than 0.1
    hi = max(hi, 0.80)                      # never stretch the white point by more than 1.25x
    a = np.clip((a - lo) / (hi - lo) * (0.975 - 0.015) + 0.015, 0, 1).astype(np.float32)
    lum = 0.2126 * a[..., 0] + 0.7152 * a[..., 1] + 0.0722 * a[..., 2]
    med = float(np.median(lum))
    target = med + (0.46 - med) * 0.6
    gamma = float(np.clip(np.log(target) / np.log(max(med, 1e-3)), 0.82, 1.18))
    a = np.power(a, gamma).astype(np.float32)
    lab = cv2.cvtColor(a, cv2.COLOR_RGB2LAB)  # L 0..100, a/b about -128..127
    L = lab[..., 0] / 100.0
    # contrast: S-curve, 30%
    L = L + 0.30 * strength * (smoothstep(L) - L)
    # clarity: wide USM on midtones only
    sigma_c = max(w, h) * 0.012
    mid = np.clip(4 * L * (1 - L), 0, 1)
    Lc = usm(L, sigma_c, 0.22 * strength)
    L = L + (Lc - L) * mid
    # sharpening, by softness
    small = cv2.resize(rgb8, (960, round(h * 960 / w)), interpolation=cv2.INTER_AREA) if w > 960 else rgb8
    g = cv2.cvtColor(small, cv2.COLOR_RGB2GRAY).astype(np.float32)
    lap = cv2.Laplacian(g, cv2.CV_32F).var()
    amt = float(np.clip(np.interp(lap, [100, 600, 2000], [0.9, 0.6, 0.3]), 0.3, 0.9)) * strength
    L = usm(L, max(0.7, max(w, h) / 2400), amt, threshold=0.012)
    lab[..., 0] = (np.clip(L, 0, 1) * 100).astype(np.float32)
    # vibrance
    A, B = lab[..., 1], lab[..., 2]
    C = np.sqrt(A * A + B * B)
    hue = (np.degrees(np.arctan2(B, A)) + 360) % 360
    skin = ((hue > 25) & (hue < 75) & (C > 8) & (C < 45)).astype(np.float32)
    skin = cv2.GaussianBlur(skin, (0, 0), 3)
    boost = 0.28 * strength * np.clip(1 - C / 70.0, 0, 1) * (1 - 0.5 * skin)
    lab[..., 1] = A * (1 + boost)
    lab[..., 2] = B * (1 + boost)
    out = cv2.cvtColor(lab, cv2.COLOR_LAB2RGB)
    return (np.clip(out, 0, 1) * 255 + 0.5).astype(np.uint8), {'lo': round(float(lo), 3), 'hi': round(float(hi), 3), 'gamma': round(gamma, 3), 'sharpen': round(amt, 2), 'lap960': round(float(lap))}

if __name__ == '__main__':
    src, dst = sys.argv[1], sys.argv[2]
    q = int(sys.argv[sys.argv.index('--q') + 1]) if '--q' in sys.argv else 90
    im = Image.open(src).convert('RGB')
    out, info = grade(np.asarray(im))
    o = Image.fromarray(out)
    if dst.endswith('.webp'):
        o.save(dst, 'WEBP', quality=q, method=6)
    else:
        o.save(dst, quality=q)
    print(src.split('/')[-2:], info)
