# WebHand-Teleop

**Browser-based real-time hand-gesture teleoperation for 3D robotic arms, 16-DOF dexterous hands, and bimanual tasks — with configurable-Hz VLA dataset export.**

[English](./README.md) | [简体中文](./README_CN.md)

[![Live Demo](https://img.shields.io/badge/Live_Demo-GitHub_Pages-0ea5e9?style=flat-square)](https://wu-make.github.io/webhand-teleop/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-3178c6?style=flat-square)](https://www.typescriptlang.org/)
[![Three.js](https://img.shields.io/badge/Three.js-WebGL-000000?style=flat-square)](https://threejs.org/)
[![MediaPipe](https://img.shields.io/badge/MediaPipe-21--Keypoint_Hands-10b981?style=flat-square)](https://developers.google.com/mediapipe)
[![License: MIT](https://img.shields.io/badge/License-MIT-64748b?style=flat-square)](./LICENSE)

Open the **[Live Web Studio](https://wu-make.github.io/webhand-teleop/)** directly in Chrome, Edge, or Safari — no Python environment, no ROS installation, and no server required. All hand landmark inference and inverse kinematics run locally in your browser; camera frames never leave your machine.

![WebHand-Teleop Studio Overview](./docs/preview.png)

| 5-Finger Dexterous Hand (16-DOF) | Bimanual Dual-Arm Cooperation | Digit Pose (0–9) & Air-Write |
| :---: | :---: | :---: |
| ![Dexterous Hand](./docs/dexterous.png) | ![Bimanual Arms](./docs/bimanual.png) | ![Digit Studio](./docs/digits.png) |

---

## Why This Exists

Collecting robot teleoperation demonstrations for Vision-Language-Action (VLA) policies or teaching 6-DOF kinematics usually requires either expensive VR hardware, multi-gigabyte simulators, or fragile local setups.

`WebHand-Teleop` packs a responsive 6-DOF kinematic studio, dual-hand webcam tracking, five manipulation/interaction scenes, and structured VLA trajectory recording into a single static web app:

- **Zero-install access**: Runs straight from GitHub Pages. MediaPipe WASM and `hand_landmarker.task` are self-hosted on the same origin so tracking initializes reliably without external CDN hiccups.
- **Low-latency tracking**: Combines MediaPipe 21-point 3D hand tracking, adaptive **One-Euro filtering** (steady at rest, minimal lag during fast motion), and **exact analytic 6-DOF IK** (verified `< 1e-15 m` FK/IK round-trip error).
- **VLA-ready data pipeline**: Record synchronized proprioception, joint commands, end-effector poses, object poses, natural-language task prompts, and optional 3D RGB viewport frames at **5–100 Hz**, then save directly into a chosen local folder in **LeRobot Bundle (`.zip`)**, **NumPy (`.npz`)**, **RLDS (`.jsonl`)**, or **CSV (`.csv`)**.
- **Works with or without a webcam**: Switch seamlessly between **Webcam Hand**, **Mouse Teleop**, and **Auto Demo** modes.

---

## Five Built-in Scenes

| Scene | Embodiment | DOF | Hand / Input Mapping |
| :--- | :--- | :---: | :--- |
| **1. Gripper Pick & Place** | Single 6-DOF cobot + parallel jaw gripper | 6 + 1 | Palm XYZ → TCP position, wrist roll → J5, thumb-index pinch → continuous jaw closure |
| **2. 5-Finger Dexterous Hand** | Single 6-DOF arm + articulated 5-finger hand | 6 + 16 | 21 landmarks retargeted in real time to thumb CMC/MCP/IP + 4 fingers × 3 joints + splay; fist wrap-grasp |
| **3. Bimanual Dual-Arm** | Left & Right 6-DOF arms + collaborative bar | 12 + 2 | Simultaneous Left/Right handedness detection mapped independently to L/R arms for sorting and two-arm lifting |
| **4. Gesture Choreography** | Dual 6-DOF arms + luminous wands + stage lighting | 12 | Hand elevation, wave speed, palm openness, and roll modulate rhythmic arcs, 3D neon trails, and optional synth beat |
| **5. Digit Pose & Air-Write** | Left dexterous hand + right pen arm + glass board | 6+16 & 6 | Recognizes `0–9` gestures (including single-hand 6–9); left hand mirrors pose while right arm traces 3D glyphs (or free air-write) |

---

## Architecture & Control Pipeline

```mermaid
flowchart LR
    A["Webcam (21x2 3D Landmarks) / Mouse / Auto Demo"] --> B["Handedness & Gesture Retargeting<br/>(Pinch, 16-DOF Fingers, Digits 0-9)"]
    B --> C["Adaptive One-Euro Filter<br/>(Workspace Gain & Recenter)"]
    C --> D["Analytic 6-DOF IK Solver<br/>(Radial TCP Compensation)"]
    D --> E["Three.js 3D Studio<br/>(Arms, Dexterous Hand, Contact Physics)"]
    E --> F["Fixed-Hz VLA Recorder<br/>(5-100 Hz + Optional 320x180 RGB)"]
    F --> G["Exporters<br/>(LeRobot ZIP / NumPy NPZ / JSONL / CSV)"]
    G --> H["Local Folder (File System Access API)<br/>or Browser Download"]
```

---

## VLA Dataset Format & Python Loading

When you click **Start Recording** and **Save Episode**, you can choose:
- **Sampling Rate**: Presets (`10 / 20 / 30 / 50 / 60 Hz`) or any custom rate (`5–100 Hz`).
- **Save Location**: Bind any local directory directly via the browser **File System Access API** (Chrome / Edge), with automatic fallback to standard downloads.
- **Language Instruction**: Editable natural-language task prompt attached to every step and episode metadata entry.
- **RGB Observations**: Toggle synchronized `320×180` JPEG capture from the 3D scene camera.

### Exported Formats

| Format | Extension | Contents | Best For |
| :--- | :---: | :--- | :--- |
| **LeRobot Bundle** | `.zip` | `meta/info.json`, `meta/tasks.jsonl`, `meta/episodes.jsonl`, `data/chunk-000/episode_*.{npz,jsonl}`, `images/observation.images.top/*.jpg` | LeRobot / OpenVLA / ACT / Diffusion Policy training pipelines |
| **NumPy VLA** | `.npz` | Genuine `.npy` v1.0 binary arrays (`observation_state`, `action`, `joint_positions`, `joint_velocities`, `ee_poses`, `gripper_commands`, `timestamps_ms`) + `metadata.json` | Direct PyTorch / JAX / NumPy loading without conversion |
| **RLDS Steps** | `.jsonl` | One JSON object per timestep with full nested `observation`, `action`, `objects`, and `language_instruction` | HuggingFace `datasets` / streaming inspection |
| **Tabular** | `.csv` | Flat headered time-series of all joint states, velocities, EE poses, and commands | Quick plotting in Pandas, MATLAB, or Excel |

### Loading in Python

A standalone verification script is included at [`scripts/load_vla_dataset.py`](./scripts/load_vla_dataset.py):

```bash
python scripts/load_vla_dataset.py path/to/webhand_bimanual-coop_50hz_episode_000001.npz
python scripts/load_vla_dataset.py path/to/webhand_gripper-pick_30hz_episode_000001.zip
```

Or load `.npz` tensors directly in PyTorch / NumPy:

```python
import json
import numpy as np

with np.load("webhand_bimanual-coop_50hz_episode_000001.npz") as ep:
    obs_state = ep["observation_state"]   # (T, D_state), float32
    actions = ep["action"]                # (T, D_action), float32
    ee_poses = ep["ee_poses"]             # (T, N_arms, 7), [x,y,z,qx,qy,qz,qw]
    timestamps = ep["timestamps_ms"]      # (T,), float64
    meta = json.loads(ep["metadata.json"].decode("utf-8"))

print(meta["languageInstruction"], obs_state.shape, actions.shape)
```

---

## Quick Controls

- **Camera Mode**: Click **Start Camera**, hold your hand ~40–60 cm from the lens, and press **`R`** to set your comfortable resting hand pose as the workspace center.
- **Mouse Teleop Mode**: Move cursor over the 3D viewport to guide TCP X/Y, scroll mouse wheel for depth Z, hold **`Space`** (or the green Grasp button) to close the gripper/hand.
- **Keyboard Shortcuts**:
  - `1`–`5`: Switch between the 5 scenes (outside Digit Studio)
  - `0`–`9`: Trigger digit pose & 3D glyph trace (inside Digit Studio)
  - `R`: Recenter hand workspace origin
  - `Space`: Hold to grasp in Mouse Teleop mode

---

## Local Development

Requires Node.js 20+.

```bash
git clone https://github.com/wu-make/webhand-teleop.git
cd webhand-teleop
npm install
npm run dev
```

Build for production:

```bash
npm run build
npm run preview
```

> `npm install` automatically runs `scripts/copy-mediapipe-assets.mjs` to place the `@mediapipe/tasks-vision` WASM runtime into `public/mediapipe/wasm/`.

---

## Project Structure

```text
webhand-teleop/
├── public/mediapipe/          # Self-hosted hand_landmarker.task + WASM runtime
├── scripts/
│   ├── load_vla_dataset.py    # Python inspector for NPZ / LeRobot ZIP / JSONL
│   └── verify-all.ts          # Automated IK/FK, One-Euro & VLA exporter checks
├── src/
│   ├── core/
│   │   ├── filters.ts         # Adaptive One-Euro filter
│   │   ├── kinematics.ts      # Analytic 6-DOF IK / FK solver
│   │   ├── gestureRecognition.ts  # 16-DOF finger retargeting + 0-9 digit classifier
│   │   └── handTracker.ts     # Dual-hand MediaPipe webcam pipeline + 2D overlay
│   ├── robotics/
│   │   ├── RobotArm.ts        # Procedural 6-DOF arm with swappable end-effectors
│   │   ├── ParallelGripper.ts # 2-finger parallel jaw gripper
│   │   ├── DexterousHand.ts   # 16-DOF 5-finger bionic hand
│   │   └── WorkspaceObjects.ts# Tabletop props, target bins & bimanual bar physics
│   ├── scenes/SceneManager.ts # 5 complete 3D robotics scenes + RGB frame capture
│   └── data/
│       ├── npyWriter.ts       # Pure-JS NumPy .npy v1.0 / .npz binary writer
│       ├── dataRecorder.ts    # Configurable 5–100 Hz VLA episode sampler
│       └── exporters.ts       # File System Access API & multi-format exporters
└── docs/                      # Real studio screenshots
```

## License

MIT License — see [LICENSE](./LICENSE).
