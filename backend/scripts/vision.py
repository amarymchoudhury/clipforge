#!/usr/bin/env python3
"""Frame analysis for ClipForge (OpenCV only, runs on CPU, one frame in memory at a time).

Two commands, both write JSON to --out and print "PROGRESS <0-100>" lines on stderr:

  vision.py scan  VIDEO --out FILE [--step 2.0]
      Sample the whole video every STEP seconds and measure, per sample:
      motion (change since the previous sample), cut (a scene change happened since the previous sample),
      faces (count), face_area (largest face as a share of the frame), smiles (faces with a smile), luma.

  vision.py track VIDEO --start S --end E --out FILE [--fps 5]
      Sample one clip at FPS frames per second and report each face with its tracked id and mouth activity
      (how much the mouth region changed since the previous sample, with head and camera movement removed).
      Used to decide who is speaking.

Face and smile detection use OpenCV Haar cascades. They are fast but simple: they find frontal faces and
give a weak smile signal. They do not recognise emotions or identities. If the cascade files are missing
the commands still run and report faces_available = false.
"""
import argparse
import json
import os
import sys

import cv2
import numpy as np

SCAN_WIDTH = 640  # working width for face detection


def log_progress(pct):
    print(f"PROGRESS {int(pct)}", file=sys.stderr, flush=True)


# --------------------------------------------------------------------------------------------- detectors
def _cascade(name):
    base = getattr(getattr(cv2, "data", None), "haarcascades", None)
    if not base:
        return None
    path = os.path.join(base, name)
    if not os.path.exists(path):
        return None
    c = cv2.CascadeClassifier(path)
    return None if c.empty() else c


def load_detectors():
    return _cascade("haarcascade_frontalface_default.xml"), _cascade("haarcascade_smile.xml")


def detect_faces(gray, cascade):
    """Return [(x, y, w, h)] in pixels of `gray`."""
    if cascade is None:
        return []
    g = cv2.equalizeHist(gray)
    min_size = max(24, int(g.shape[1] * 0.05))
    found = cascade.detectMultiScale(g, scaleFactor=1.1, minNeighbors=6, minSize=(min_size, min_size))
    return [tuple(int(v) for v in f) for f in found]


def has_smile(gray, box, smile_cascade):
    if smile_cascade is None:
        return False
    x, y, w, h = box
    roi = gray[y + int(h * 0.55): y + h, x: x + w]
    if roi.size == 0:
        return False
    found = smile_cascade.detectMultiScale(roi, scaleFactor=1.6, minNeighbors=22, minSize=(int(w * 0.3), int(h * 0.12)))
    return len(found) > 0


# ------------------------------------------------------------------------------------------- measurements
def _norm_patch(p):
    p = p.astype(np.float32)
    return (p - p.mean()) / (p.std() + 1.0)


def _patch(gray, box, fx0, fx1, fy0, fy1, size):
    x, y, w, h = box
    x0, x1 = max(0, x + int(w * fx0)), min(gray.shape[1], x + int(w * fx1))
    y0, y1 = max(0, y + int(h * fy0)), min(gray.shape[0], y + int(h * fy1))
    if x1 - x0 < 4 or y1 - y0 < 4:
        return None
    return _norm_patch(cv2.resize(gray[y0:y1, x0:x1], size, interpolation=cv2.INTER_AREA))


def mouth_activity(prev_gray, prev_box, cur_gray, cur_box):
    """How much the mouth region changed between two samples of the same face.

    The upper face (eyes and forehead) is compared the same way and subtracted, so whole-head movement,
    camera shake and lighting changes do not look like speech.
    """
    m0 = _patch(prev_gray, prev_box, 0.2, 0.8, 0.62, 0.96, (24, 12))
    m1 = _patch(cur_gray, cur_box, 0.2, 0.8, 0.62, 0.96, (24, 12))
    u0 = _patch(prev_gray, prev_box, 0.15, 0.85, 0.12, 0.45, (24, 12))
    u1 = _patch(cur_gray, cur_box, 0.15, 0.85, 0.12, 0.45, (24, 12))
    if m0 is None or m1 is None or u0 is None or u1 is None:
        return 0.0
    mouth = float(np.mean(np.abs(m1 - m0)))
    upper = float(np.mean(np.abs(u1 - u0)))
    return max(0.0, mouth - 0.7 * upper)


def hist_corr(a, b):
    ha = cv2.calcHist([a], [0], None, [32], [0, 256])
    hb = cv2.calcHist([b], [0], None, [32], [0, 256])
    cv2.normalize(ha, ha)
    cv2.normalize(hb, hb)
    return float(cv2.compareHist(ha, hb, cv2.HISTCMP_CORREL))


def motion_between(a, b):
    return float(np.mean(cv2.absdiff(a, b))) / 255.0


# ------------------------------------------------------------------------------------------------- scan
def scan_video(path, step=2.0, progress=log_progress):
    cap = cv2.VideoCapture(path)
    if not cap.isOpened():
        raise RuntimeError("cannot open video")
    fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
    total = cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0
    step_frames = max(1, int(round(step * fps)))
    face_c, smile_c = load_detectors()

    samples = []
    prev_small = None
    idx = 0
    last_pct = -1
    while True:
        if not cap.grab():
            break
        if idx % step_frames == 0:
            ok, frame = cap.retrieve()
            if ok and frame is not None:
                h0, w0 = frame.shape[:2]
                scale = SCAN_WIDTH / w0 if w0 > SCAN_WIDTH else 1.0
                work = cv2.resize(frame, (int(w0 * scale), int(h0 * scale)), interpolation=cv2.INTER_AREA) if scale != 1.0 else frame
                gray = cv2.cvtColor(work, cv2.COLOR_BGR2GRAY)
                small = cv2.resize(gray, (160, 90), interpolation=cv2.INTER_AREA)
                motion = 0.0
                cut = False
                if prev_small is not None:
                    motion = motion_between(prev_small, small)
                    cut = hist_corr(prev_small, small) < 0.6 or motion > 0.4
                faces = detect_faces(gray, face_c)
                sh, sw = gray.shape[:2]
                area = max([(f[2] * f[3]) / float(sw * sh) for f in faces], default=0.0)
                smiles = sum(1 for f in faces if has_smile(gray, f, smile_c))
                samples.append({
                    "t": round(idx / fps, 2),
                    "motion": round(motion, 4),
                    "cut": bool(cut),
                    "faces": len(faces),
                    "face_area": round(area, 4),
                    "smiles": int(smiles),
                    "luma": round(float(np.mean(small)) / 255.0, 3),
                })
                prev_small = small
        idx += 1
        if total > 0:
            pct = int(idx * 100 / total)
            if pct != last_pct and pct % 2 == 0:
                last_pct = pct
                progress(pct)
    cap.release()
    return {
        "fps": round(fps, 3),
        "duration": round(idx / fps, 2),
        "step": step,
        "faces_available": face_c is not None,
        "smiles_available": smile_c is not None,
        "samples": samples,
    }


# ------------------------------------------------------------------------------------------------ track
class FaceTracker:
    """Greedy nearest-neighbour tracker that gives each face an id and a mouth activity value."""

    def __init__(self, max_dist=0.12):
        self.prev = []  # [(id, box_px, cx_norm, cy_norm)]
        self.prev_gray = None
        self.next_id = 1
        self.max_dist = max_dist

    def update(self, gray, boxes):
        sh, sw = gray.shape[:2]
        out = []
        used = set()
        cur = []
        for (x, y, w, h) in boxes:
            cx, cy = (x + w / 2.0) / sw, (y + h / 2.0) / sh
            best, best_d = None, self.max_dist
            for pid, pbox, pcx, pcy in self.prev:
                if pid in used:
                    continue
                d = ((cx - pcx) ** 2 + (cy - pcy) ** 2) ** 0.5
                if d < best_d:
                    best, best_d = (pid, pbox), d
            if best is None:
                fid, act = self.next_id, 0.0
                self.next_id += 1
            else:
                fid = best[0]
                used.add(fid)
                act = mouth_activity(self.prev_gray, best[1], gray, (x, y, w, h)) if self.prev_gray is not None else 0.0
            cur.append((fid, (x, y, w, h), cx, cy))
            out.append([round(cx, 4), round(cy, 4), round(w / sw, 4), round(h / sh, 4), round(act, 4), fid])
        self.prev, self.prev_gray = cur, gray
        return out


def track_clip(path, start, end, fps_out=5.0, progress=log_progress):
    cap = cv2.VideoCapture(path)
    if not cap.isOpened():
        raise RuntimeError("cannot open video")
    face_c, _ = load_detectors()
    tracker = FaceTracker()
    samples = []
    width = height = 0
    step = 1.0 / fps_out
    n = max(1, int((end - start) / step))
    t = start
    k = 0
    while t < end:
        cap.set(cv2.CAP_PROP_POS_MSEC, t * 1000.0)
        ok, frame = cap.read()
        if ok and frame is not None:
            h0, w0 = frame.shape[:2]
            width, height = w0, h0
            scale = SCAN_WIDTH / w0 if w0 > SCAN_WIDTH else 1.0
            work = cv2.resize(frame, (int(w0 * scale), int(h0 * scale)), interpolation=cv2.INTER_AREA) if scale != 1.0 else frame
            gray = cv2.cvtColor(work, cv2.COLOR_BGR2GRAY)
            samples.append({"t": round(t - start, 2), "faces": tracker.update(gray, detect_faces(gray, face_c))})
        t += step
        k += 1
        if k % 10 == 0:
            progress(min(100, k * 100 // n))
    cap.release()
    return {"width": width, "height": height, "faces_available": face_c is not None, "samples": samples}


def main():
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("scan")
    s.add_argument("video")
    s.add_argument("--out", required=True)
    s.add_argument("--step", type=float, default=2.0)
    t = sub.add_parser("track")
    t.add_argument("video")
    t.add_argument("--start", type=float, required=True)
    t.add_argument("--end", type=float, required=True)
    t.add_argument("--out", required=True)
    t.add_argument("--fps", type=float, default=5.0)
    a = ap.parse_args()
    try:
        if a.cmd == "scan":
            result = scan_video(a.video, max(0.5, a.step))
        else:
            result = track_clip(a.video, a.start, a.end, min(10.0, max(1.0, a.fps)))
    except Exception as e:  # report cleanly so the caller can fall back
        print(str(e), file=sys.stderr)
        return 3
    with open(a.out, "w", encoding="utf-8") as f:
        json.dump(result, f)
    return 0


if __name__ == "__main__":
    sys.exit(main())
