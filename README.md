# WebHand-Teleop

**Browser-based real-time hand-gesture teleoperation for selectable 5 / 6 / 7-DOF 3D robotic arms, 16-DOF dexterous hands, and real-world Kitchen / Office / Factory VLA dataset collection.**

[English](./README.md) | [简体中文](./README_CN.md)

[![Live Demo](https://img.shields.io/badge/Live_Demo-GitHub_Pages-0ea5e9?style=flat-square)](https://wu-make.github.io/webhand-teleop/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-3178c6?style=flat-square)](https://www.typescriptlang.org/)
[![Three.js](https://img.shields.io/badge/Three.js-WebGL-000000?style=flat-square)](https://threejs.org/)
[![MediaPipe](https://img.shields.io/badge/MediaPipe-21--Keypoint_Hands-10b981?style=flat-square)](https://developers.google.com/mediapipe)
[![License: MIT](https://img.shields.io/badge/License-MIT-64748b?style=flat-square)](./LICENSE)

Open the **[Live Web Studio](https://wu-make.github.io/webhand-teleop/)** directly in Chrome, Edge, or Safari — no Python environment, no ROS installation, and no server required. All hand landmark inference, inverse kinematics, and dataset serialization run locally in your browser; camera frames never leave your machine.

![WebHand-Teleop 7-DOF Kitchen VLA Studio](./docs/preview.png)

| Office Desk Tidy (6-DOF VLA) | Factory Assembly Cell (7-DOF VLA) | Multi-Stroke Digits (0–9) & Dexterous Hand |
| :---: | :---: | :---: |
| ![Office VLA](./docs/office.png) | ![Factory VLA](./docs/factory.png) | ![Digit Studio](./docs/digits.png) |

---

## Key Capabilities

- **Selectable 5-DOF, 6-DOF, and 7-DOF Manipulators**: Switch kinematic configurations on the fly — from compact 5-DOF educational arms, to standard 6-DOF cobots, to **7-DOF redundant arms with an articulated upper-arm swivel joint (`J3`)** solved via exact analytic null-space decomposition (verified `< 5e-16 m` FK/IK round-trip error across all three configurations).
- **Free-Angle Tilted Grasping & Extended Forward Reach**: Adaptive approach-pitch scheduling smoothly transitions from top-down grasping near the base to angled forward reach (`90°–180°` manual override also supported), letting the gripper reach naturally across the full tabletop (`Z` up to `+0.57 m`) instead of locking vertically.
- **Grounded Real-World VLA Environments**: Built-in daylight **Kitchen**, **Office**, and **Factory** tabletop scenes with recognizable everyday props (vegetables, utensils, ceramic bowls, coffee mugs, laptops, gears, PCBs, battery packs, conveyors, and CNC fixtures), alongside **5-Finger Dexterous Hand**, **Bimanual Dual-Arm**, **Choreography**, and **Multi-Stroke Digit 0–9** modes.
- **Trainable Multi-View VLA Dataset Pipeline**: Records **dual-camera RGB observations** (a fixed third-person exterior camera + a wrist-mounted eye-in-hand camera attached to the flange), variable-DOF proprioception, absolute joint commands, **7-DOF delta end-effector actions (`action_delta`)** for OpenVLA / Octo, natural-language task instructions, and per-step `reward` / `task_success` labels at **5–100 Hz**.
- **Self-Hosted Zero-CDN Runtime**: MediaPipe WASM and `hand_landmarker.task` are hosted on the same origin as the site for reliable loading worldwide. Works with **Webcam Hand**, **Mouse Teleop**, or **Auto Demo**.

---

## Seven Built-in Scenes

| Scene | Environment & Props | Embodiment | Purpose |
| :--- | :--- | :--- | :--- |
| **1. Kitchen VLA** | Oak countertop, cutting board, carrot, tomato, pepper, ceramic mug, steel spoon, ceramic bowl | 5/6/7-DOF + Gripper + Wrist Cam | Household pick-and-place VLA collection |
| **2. Office VLA** | Birch desk, felt mat, laptop, coffee mug, cork coaster, wireless mouse, pen, notebook, organizer tray | 5/6/7-DOF + Gripper + Wrist Cam | Desk tidying & manipulation VLA tasks |
| **3. Factory VLA** | Steel bench, conveyor belt, 10-tooth steel gear, brass shaft, battery cell, PCB, CNC fixture | 5/6/7-DOF + Gripper + Wrist Cam | Industrial sorting & kitting VLA tasks |
| **4. 5-Finger Dexterous** | Lab bench, pedestal, tomato, mug, gear, bowl | 5/6/7-DOF + 16-DOF 5-Finger Hand | Real-time 21-landmark finger retargeting & wrap grasp |
| **5. Bimanual Dual-Arm** | Dual bench, collaborative lift bar, sorting parts, L/R bins | Dual 5/6/7-DOF Arms (L/R Hand) | Independent Left/Right hand mapping & bimanual lift |
| **6. Gesture Choreography** | Stage spotlights, floor ring, neon trails, optional synth beat | Dual 5/6/7-DOF + Light Wands | Rhythmic gesture-driven arm motion |
| **7. Digit Pose & Air-Write** | Translucent glass grid board + stencil readout | Left 16-DOF Hand + Right Pen Arm | 0–9 gesture pose mirror + pen-up/pen-down multi-stroke writing |

---

## Architecture & Control Pipeline

```mermaid
flowchart LR
    A["Webcam (21x2 3D Landmarks) / Mouse / Demo"] --> B["Handedness & Gesture Retargeting<br/>(Pinch, 16-DOF Fingers, Digits 0-9)"]
    B --> C["Adaptive One-Euro Filter<br/>+ Adaptive/Manual Grasp Pitch"]
    C --> D["Analytic 5 / 6 / 7-DOF IK Solver<br/>(7-DOF Rodrigues Elbow Swivel)"]
    D --> E["Three.js Real-World Studio<br/>(Kitchen / Office / Factory / Bimanual)"]
    E --> F["Fixed-Hz VLA Recorder (5-100 Hz)<br/>Fixed Exterior Cam + Wrist Eye-in-Hand Cam"]
    F --> G["Exporters<br/>(LeRobot v2.1 ZIP / NumPy NPZ / RLDS JSONL / CSV)"]
    G --> H["Local Folder (File System Access API)<br/>or Browser Download"]
```

---

## VLA Dataset Specification & Python Loading

Before recording, configure:
- **Arm DOF**: `5-DOF`, `6-DOF`, or `7-DOF` (recorded tensors and `meta/info.json` adapt automatically).
- **Sampling Frequency**: `10 / 20 / 30 / 50 / 60 Hz` presets or custom `5–100 Hz`.
- **Save Location**: Click **Choose Local Folder** (Chrome / Edge File System Access API) to write directly to disk, or use standard browser downloads.
- **Dual-View RGB**: Captures synchronized `320×180` JPEG streams from both the canonical fixed third-person camera (`observation.images.exterior`) and the flange-mounted wrist camera (`observation.images.wrist`).

### Export Formats

| Format | Extension | Contents | Target Frameworks |
| :--- | :---: | :--- | :--- |
| **LeRobot v2.1 Bundle** | `.zip` | `meta/{info.json, tasks.jsonl, episodes.jsonl}`, `data/chunk-000/episode_*.{npz,jsonl}`, `images/observation.images.{exterior,wrist}/*.jpg` | LeRobot, OpenVLA, Octo, Pi0, ACT, Diffusion Policy |
| **NumPy VLA** | `.npz` | `observation_state`, `action`, `action_delta` (`(T, N*7)`), `joint_positions` (`(T, N, dof)`), `joint_velocities`, `ee_poses`, `gripper_commands`, `rewards`, `timestamps_ms`, `metadata.json` | Direct PyTorch / JAX / NumPy training |
| **RLDS Steps** | `.jsonl` | Step-by-step records with `is_first`, `is_last`, `is_terminal`, `reward`, `task_success`, `observation`, `action`, `action_delta`, `language_instruction` | Open-X / HuggingFace `datasets` |
| **Tabular** | `.csv` | Flat headered time-series including joint states, delta actions, rewards, and image refs | Pandas, MATLAB, Excel |

### Loading in Python

Inspect or import directly using [`scripts/load_vla_dataset.py`](./scripts/load_vla_dataset.py):

```bash
python scripts/load_vla_dataset.py path/to/webhand_kitchen-vla_7dof_50hz_episode_000001.zip
python scripts/load_vla_dataset.py path/to/webhand_kitchen-vla_7dof_50hz_episode_000001.npz
```

```python
from scripts.load_vla_dataset import load_lerobot_zip_episode

ep = load_lerobot_zip_episode("webhand_kitchen-vla_7dof_50hz_episode_000001.zip")
print("Instruction:", ep["language_instruction"])
print("State:", ep["observation.state"].shape)   # (T, 22) for 7-DOF
print("Delta Action:", ep["action_delta"].shape) # (T, 7)  [dx,dy,dz,dr,dp,dy,grip]
print("Exterior / Wrist RGBs:", len(ep["images_exterior"]), len(ep["images_wrist"]))
```

---

## Quick Controls

- **Webcam Mode**: Click **Start Camera**, hold your hand ~40–60 cm from the lens, and press **`R`** to set your comfortable resting position as workspace center.
- **Mouse Teleop Mode**: Move cursor over the 3D viewport to guide TCP X/Y, scroll mouse wheel to reach forward/back along Z, hold **`Space`** (or the green Grasp button) to close the gripper/hand.
- **URL Deep Links**: Open any configuration directly, e.g. `?scene=factory-vla&dof=7` or `?scene=digit-studio&digit=4`.
- **Keyboard Shortcuts**: `1`–`7` switch scenes · `0`–`9` write digits (inside Digit Studio) · `R` recenter · `Space` hold to grasp.

---

## Local Development

Requires Node.js 20+.

```bash
git clone https://github.com/wu-make/webhand-teleop.git
cd webhand-teleop
npm install
npm run dev
```

Build and run automated verification (5/6/7-DOF IK/FK precision + Python VLA loader):

```bash
npm run build
```

## License

MIT License — see [LICENSE](./LICENSE).
