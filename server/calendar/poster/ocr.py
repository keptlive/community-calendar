#!/usr/bin/env python3
"""Bounded in-memory photo OCR. Never writes submitted images or text to disk."""
import io
import json
import math
import os
import subprocess
import sys
import time
import warnings
from PIL import Image, ImageOps, ImageFilter

Image.MAX_IMAGE_PIXELS = 16_000_000
warnings.simplefilter('error', Image.DecompressionBombWarning)
started = time.monotonic()


def recognize(image, psm=11):
    if time.monotonic() - started > 34:
        raise TimeoutError('OCR time budget exhausted')
    stream = io.BytesIO()
    image.save(stream, format='PNG')
    proc = subprocess.run(['tesseract', 'stdin', 'stdout', '-l', 'eng', '--psm', str(psm), 'tsv'],
                          input=stream.getvalue(), stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                          timeout=min(12, max(1, 38 - (time.monotonic() - started))),
                          env={**os.environ, 'OMP_THREAD_LIMIT': '1'}, check=True)
    if len(proc.stdout) > 3_000_000:
        raise ValueError('OCR output too large')
    groups = {}
    scores = []
    for row in proc.stdout.decode('utf-8', 'replace').splitlines()[1:]:
        c = row.split('\t', 11)
        if len(c) != 12 or c[0] != '5' or not c[11].strip():
            continue
        confidence = float(c[10])
        if confidence < 25:
            continue
        base = tuple(c[1:5])
        segment = 0
        key = (*base, segment)
        while key in groups and int(c[6]) - groups[key]['right'] > max(60, 2 * int(c[9])):
            segment += 1
            key = (*base, segment)
        line = groups.setdefault(key, {'text': '', 'height': 0, 'top': int(c[7]), 'left': int(c[6]), 'right': int(c[6]), 'confidence': []})
        line['text'] += (' ' if line['text'] else '') + c[11]
        line['height'] = max(line['height'], int(c[9]))
        line['right'] = max(line['right'], int(c[6]) + int(c[8]))
        line['confidence'].append(confidence)
        if any(ch.isalpha() for ch in c[11]):
            scores.append((confidence, min(12, len(c[11]))))
    lines = sorted(groups.values(), key=lambda line: (line['top'], line['left']))
    # Recover newspaper-style two-column reading order instead of alternating rows.
    middle = image.width / 2
    left = [line for line in lines if line['right'] < middle * 1.08]
    right = [line for line in lines if line['left'] > middle * 0.92]
    spanning = [line for line in lines if line not in left and line not in right]
    if len(left) >= 3 and len(right) >= 3 and len(spanning) <= len(lines) * 0.25:
        column_top = min(min(line['top'] for line in left), min(line['top'] for line in right))
        headers = [line for line in lines if line['top'] < column_top or line not in left and line not in right]
        lines = list({id(line): line for line in headers + left + right}.values())
    for line in lines:
        line['confidence'] = round(sum(line['confidence']) / len(line['confidence']), 1)
    # Low-confidence rotated gibberish must not beat a shorter legible reading.
    weight = sum(length for confidence, length in scores)
    confidence = sum(conf * length for conf, length in scores) / max(1, weight)
    quality = sum(length * max(0, conf - 55) for conf, length in scores) / 100
    return {'lines': lines, 'confidence': round(confidence, 1), 'quality': round(quality, 1)}


def deskew(image):
    sample = image.copy()
    sample.thumbnail((700, 700))
    sample = sample.crop((0, int(sample.height * 0.08), sample.width, int(sample.height * 0.94)))
    binary = sample.point(lambda x: 1 if x < 150 else 0)
    def score(angle):
        rotated = binary.rotate(angle, expand=True, fillcolor=0)
        data = rotated.tobytes()
        width = rotated.width
        return sum(sum(data[i:i+width]) ** 2 for i in range(0, len(data), width))
    baseline = score(0)
    candidates = [(score(angle), angle) for angle in range(-12, 13)]
    best, angle = max(candidates)
    if angle and best > baseline * 1.15:
        return image.rotate(angle, expand=True, fillcolor=255), angle
    return image, 0


def main():
    raw = sys.stdin.buffer.read(5 * 1024 * 1024 + 1)
    if not raw or len(raw) > 5 * 1024 * 1024:
        raise ValueError('Image size limit exceeded')
    original = Image.open(io.BytesIO(raw))
    if original.format not in ('JPEG', 'PNG', 'WEBP'):
        raise ValueError('Unsupported image format')
    if getattr(original, 'n_frames', 1) != 1:
        raise ValueError('Animated images are not supported')
    image = ImageOps.exif_transpose(original).convert('RGB')
    image.thumbnail((2200, 2200))
    if min(image.size) < 160:
        raise ValueError('Image is too small to read')
    if max(image.size) < 1400:
        image = image.resize(tuple(round(x * 1400 / max(image.size)) for x in image.size))
    image = ImageOps.autocontrast(ImageOps.grayscale(image), cutoff=1)
    image, skew = deskew(image)
    first = recognize(image)
    if len(first['lines']) > 30:
        # Dense brochures and registration sheets benefit from page segmentation.
        candidate = recognize(image, 3)
        if candidate['quality'] >= first['quality'] * 0.85 and candidate['confidence'] >= first['confidence'] - 4:
            first = candidate
    best, rotation = first, 0
    # OSD often fails on short flyers; compare actual recognition at all orientations
    # only when the first reading lacks enough high-confidence text.
    if first['confidence'] < 83 or first['quality'] < 25:
        for angle in (90, 180, 270):
            try:
                candidate = recognize(image.rotate(angle, expand=True))
                if candidate['quality'] > best['quality'] * 1.08:
                    best, rotation = candidate, angle
            except (subprocess.TimeoutExpired, TimeoutError):
                break
    if best['confidence'] < 72 or best['quality'] < 15:
        try:
            enhanced = image.rotate(rotation, expand=True).filter(ImageFilter.UnsharpMask(radius=1.5, percent=170, threshold=3))
            candidate = recognize(enhanced, 6)
            if candidate['quality'] > best['quality'] * 1.15:
                best = candidate
        except (subprocess.TimeoutExpired, TimeoutError):
            pass
    best.update(rotation=rotation, deskew=skew, elapsed_ms=round((time.monotonic() - started) * 1000))
    print(json.dumps(best))


try:
    main()
except Exception as exc:
    # No stderr content, paths, or submitted text leaks into API errors/logs.
    print(json.dumps({'error': type(exc).__name__}))
    sys.exit(1)
