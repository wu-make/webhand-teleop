#!/usr/bin/env python3
"""
Quick loader and verifier for VLA episodes exported from WebHand-Teleop.
Supports .npz, .jsonl, and LeRobot-style .zip bundles.

Usage:
    python scripts/load_vla_dataset.py path/to/webhand_episode.npz
    python scripts/load_vla_dataset.py path/to/webhand_episode.zip
"""

from __future__ import annotations

import json
import sys
import zipfile
from pathlib import Path

import numpy as np


def inspect_npz(path: Path) -> None:
    with np.load(path, allow_pickle=False) as data:
        print(f"=== NPZ Episode: {path.name} ===")
        for key in data.files:
            if key == "metadata.json":
                raw = data[key]
                text = raw.decode("utf-8") if isinstance(raw, (bytes, bytearray)) else raw.tobytes().decode("utf-8")
                meta = json.loads(text)
                print(f"  scene_id:      {meta.get('sceneId')}")
                print(f"  embodiment:    {meta.get('embodiment')}")
                print(f"  target_hz:     {meta.get('targetHz')} Hz (effective: {meta.get('effectiveHz')} Hz)")
                print(f"  instruction:   {meta.get('languageInstruction')}")
            else:
                arr = data[key]
                print(f"  {key:20s} shape={str(arr.shape):16s} dtype={arr.dtype}")

        ts = data["timestamps_ms"]
        if len(ts) > 1:
            dt = np.diff(ts)
            print(f"  mean dt:       {dt.mean():.2f} ms (std={dt.std():.2f} ms)")


def inspect_zip(path: Path) -> None:
    with zipfile.ZipFile(path, "r") as zf:
        names = zf.namelist()
        print(f"=== LeRobot Bundle: {path.name} ({len(names)} files) ===")
        if "meta/info.json" in names:
            info = json.loads(zf.read("meta/info.json").decode("utf-8"))
            print(f"  robot_type:    {info.get('robot_type')}")
            print(f"  fps:           {info.get('fps')} Hz (effective: {info.get('effective_fps')} Hz)")
            print(f"  total_frames:  {info.get('total_frames')}")
            print(f"  features:      {list(info.get('features', {}).keys())}")
        if "meta/tasks.jsonl" in names:
            print(f"  task:          {zf.read('meta/tasks.jsonl').decode('utf-8').strip()}")
        rgb_frames = [n for n in names if n.endswith(".jpg")]
        print(f"  rgb_frames:    {len(rgb_frames)}")


def inspect_jsonl(path: Path) -> None:
    rows = [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]
    print(f"=== JSONL Episode: {path.name} ({len(rows)} steps) ===")
    if rows:
        r0 = rows[0]
        print(f"  instruction:   {r0.get('language_instruction')}")
        print(f"  state_dim:     {len(r0['observation']['state'])}")
        print(f"  action_dim:    {len(r0['action'])}")


def main() -> None:
    if len(sys.argv) < 2:
        print("Usage: python scripts/load_vla_dataset.py <episode.npz | episode.zip | episode.jsonl>")
        sys.exit(1)

    target = Path(sys.argv[1])
    if not target.exists():
        print(f"File not found: {target}")
        sys.exit(1)

    if target.suffix == ".npz":
        inspect_npz(target)
    elif target.suffix == ".zip":
        inspect_zip(target)
    elif target.suffix == ".jsonl":
        inspect_jsonl(target)
    else:
        print(f"Unsupported extension: {target.suffix}")
        sys.exit(1)


if __name__ == "__main__":
    main()
