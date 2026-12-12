"""Score the synthetic circle edit against its actual generated PNG in normalized coordinates."""
import json
import sys
from pathlib import Path
import numpy as np
from PIL import Image

directory = Path(sys.argv[1])
before = Image.open(directory / "create.png").convert("RGB")
after = Image.open(directory / "edit.png").convert("RGB")

def pixels(im):
    return np.asarray(im.resize((256, 256), Image.Resampling.LANCZOS), dtype=np.int32)

def masks(im):
    r, g, b = im.transpose(2, 0, 1)
    teal = (g - r > 35) & (g > 50) & (b - r > 20)
    purple = (b - g > 32) & (r - g > 12) & (b > 75)
    dark = (im.max(axis=2) < 110) & (im.max(axis=2) - im.min(axis=2) < 25)
    return teal, purple, dark

def iou(first, second):
    return float((first & second).sum() / max((first | second).sum(), 1))

def bbox(mask):
    y, x = np.where(mask)
    return [int(x.min()), int(y.min()), int(x.max()), int(y.max())] if len(x) else None

left, right = pixels(before), pixels(after)
original_circle, _, original_bar = masks(left)
residual_teal, variant_circle, variant_bar = masks(right)
corner = np.zeros((256, 256), bool)
corner[:16, :16] = corner[-16:, :16] = corner[:16, -16:] = corner[-16:, -16:] = True
distance = int(np.abs(np.median(left[corner], axis=0) - np.median(right[corner], axis=0)).max())
circle_iou = iou(original_circle, variant_circle)
bar_iou = iou(original_bar, variant_bar)
retained_teal = float(residual_teal.sum() / max(original_circle.sum(), 1))
area_delta = abs(float(variant_circle.sum() / max(original_circle.sum(), 1)) - 1)
checks = dict(square=before.width == before.height and after.width == after.height,
              circle_overlap=circle_iou >= .70, circle_area=area_delta <= .30,
              original_color_removed=retained_teal <= .10,
              bar_retained=bar_iou >= .60, background_preserved=distance <= 20)
report = dict(input=before.size, output=after.size, normalizedGrid=[256, 256],
              originalCircle=bbox(original_circle), violetCircle=bbox(variant_circle),
              originalBar=bbox(original_bar), variantBar=bbox(variant_bar),
              circleIntersectionOverUnion=round(circle_iou, 4), barIntersectionOverUnion=round(bar_iou, 4),
              circleRelativeAreaChange=round(area_delta, 4), remainingTealFraction=round(retained_teal, 4),
              backgroundMaxChannelMedianDelta=distance, checks=checks, passed=all(checks.values()))
(directory / 'visual-report.json').write_text(json.dumps(report, ensure_ascii=False, indent=2))
print(json.dumps(report))
sys.exit(0 if report["passed"] else 1)
