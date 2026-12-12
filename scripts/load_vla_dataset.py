#!/usr/bin/env python3
"""
Inspect and load VLA training episodes exported from WebHand-Teleop.
Supports .npz, .jsonl, and LeRobot v2.1-compatible .zip bundles (with dual-view
exterior + wrist RGB cameras, 5/6/7-DOF proprioception, absolute & delta actions).

CLI Usage:
    python scripts/load_vla_dataset.py path/to/episode.npz
    python scripts/load_vla_dataset.py path/to/episode.zip
    python scripts/load_vla_dataset.py path/to/episode.jsonl

PyTorch / VLA Training Import Example:
    from scripts.load_vla_dataset import load_lerobot_zip_episode
    ep = load_lerobot_zip_episode("webhand_kitchen-vla_7dof_30hz_episode_000001.zip")
    # ep["observation.state"]: (T, D_state) float32
    # ep["action"]:            (T, D_action) float32
    # ep["action_delta"]:      (T, N_arms * 7) float32  # OpenVLA / Octo format
    # ep["images_exterior"]:   list[bytes] (JPEG frames)
    # ep["images_wrist"]:      list[bytes] (JPEG frames)
"""

from __future__ import annotations

import io
import json
import sys
import zipfile
from pathlib import Path
from typing import Any

import numpy as np


def load_lerobot_zip_episode(zip_path: str | Path) -> dict[str, Any]:
    """Load a full multi-modal VLA episode bundle directly into memory."""
    path = Path(zip_path)
    with zipfile.ZipFile(path, "r") as zf:
        info = json.loads(zf.read("meta/info.json").decode("utf-8"))
        task_line = zf.read("meta/tasks.jsonl").decode("utf-8").strip().splitlines()[0]
        task_instruction = json.loads(task_line)["task"]

        npz_name = next(n for n in zf.namelist() if n.endswith(".npz"))
        with np.load(io.BytesIO(zf.read(npz_name)), allow_pickle=False) as arrays:
            out: dict[str, Any] = {
                "info": info,
                "language_instruction": task_instruction,
                "observation.state": arrays["observation_state"],
                "action": arrays["action"],
                "action_delta": arrays["action_delta"],
                "joint_positions": arrays["joint_positions"],
                "ee_poses": arrays["ee_poses"],
                "rewards": arrays["rewards"],
                "timestamps_ms": arrays["timestamps_ms"],
            }

        ext_names = sorted(n for n in zf.namelist() if "observation.images.exterior/" in n and n.endswith(".jpg"))
        wrist_names = sorted(n for n in zf.namelist() if "observation.images.wrist/" in n and n.endswith(".jpg"))
        out["images_exterior"] = [zf.read(n) for n in ext_names]
        out["images_wrist"] = [zf.read(n) for n in wrist_names]
        return out


def inspect_npz(path: Path) -> None:
    with np.load(path, allow_pickle=False) as data:
        print(f"=== NPZ Episode: {path.name} ===")
        for key in data.files:
            if key == "metadata.json":
                raw = data[key]
                text = raw.decode("utf-8") if isinstance(raw, (bytes, bytearray)) else raw.tobytes().decode("utf-8")
                meta = json.loads(text)
                print(f"  scene_id:      {meta.get('sceneId')} ({meta.get('dof')}-DOF)")
                print(f"  embodiment:    {meta.get('embodiment')}")
                print(f"  target_hz:     {meta.get('targetHz')} Hz (effective: {meta.get('effectiveHz')} Hz)")
                print(f"  task_success:  {meta.get('taskSuccess')} (final_reward={meta.get('finalReward')})")
                print(f"  instruction:   {meta.get('languageInstruction')}")
            else:
                arr = data[key]
                print(f"  {key:20s} shape={str(arr.shape):16s} dtype={arr.dtype}")

        ts = data["timestamps_ms"]
        if len(ts) > 1:
            dt = np.diff(ts)
            print(f"  mean dt:       {dt.mean():.2f} ms (std={dt.std():.2f} ms)")


def inspect_zip(path: Path) -> None:
    ep = load_lerobot_zip_episode(path)
    info = ep["info"]
    print(f"=== LeRobot VLA Bundle: {path.name} ===")
    print(f"  robot_type:       {info.get('robot_type')} ({info.get('dof')}-DOF)")
    print(f"  fps:              {info.get('fps')} Hz (effective: {info.get('effective_fps')} Hz)")
    print(f"  total_frames:     {info.get('total_frames')}")
    print(f"  task_success:     {info.get('task_success')}")
    print(f"  instruction:      {ep['language_instruction']}")
    print(f"  obs.state shape:  {ep['observation.state'].shape}")
    print(f"  action shape:     {ep['action'].shape}")
    print(f"  action_delta:     {ep['action_delta'].shape}")
    print(f"  exterior RGBs:    {len(ep['images_exterior'])}")
    print(f"  wrist RGBs:       {len(ep['images_wrist'])}")


def inspect_jsonl(path: Path) -> None:
    rows = [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]
    print(f"=== RLDS JSONL Episode: {path.name} ({len(rows)} steps) ===")
    if rows:
        r0 = rows[0]
        print(f"  dof:           {r0.get('dof')}-DOF")
        print(f"  instruction:   {r0.get('language_instruction')}")
        print(f"  state_dim:     {len(r0['observation']['state'])}")
        print(f"  action_dim:    {len(r0['action'])}")
        print(f"  delta_dim:     {len(r0['action_delta'])}")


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
