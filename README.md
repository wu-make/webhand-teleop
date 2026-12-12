# WebHand-Teleop

**Zero-install browser teleoperation for 5 / 6 / 7-DOF 3D robotic arms, 16-DOF dexterous hands, dual-camera VLA dataset collection, and MuJoCo / ROS2 WebSocket streaming.**

[English](./README.md) | [简体中文](./README_CN.md)

[![Live Studio](https://img.shields.io/badge/Live_Studio-GitHub_Pages-0ea5e9?style=flat-square)](https://wu-make.github.io/webhand-teleop/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-3178c6?style=flat-square)](https://www.typescriptlang.org/)
[![Three.js](https://img.shields.io/badge/Three.js-WebGL-000000?style=flat-square)](https://threejs.org/)
[![MediaPipe](https://img.shields.io/badge/MediaPipe-Dual_Hand_21--LM-10b981?style=flat-square)](https://developers.google.com/mediapipe)
[![VLA Ready](https://img.shields.io/badge/Dataset-LeRobot_v2.1_%7C_NPZ_%7C_RLDS-f59e0b?style=flat-square)](#vla-dataset-format--python-loading)
[![License: MIT](https://img.shields.io/badge/License-MIT-64748b?style=flat-square)](./LICENSE)

Open **[wu-make.github.io/webhand-teleop](https://wu-make.github.io/webhand-teleop/)** in Chrome, Edge, or Safari to start teleoperating immediately. No Python environment, VR headset, or ROS installation is required — all hand-landmark inference, analytic kinematics, and dataset serialization run locally in your browser, and webcam frames never leave your machine.

![WebHand-Teleop 7-DOF Kitchen VLA Studio with Wrist Eye-in-Hand PiP](./docs/preview.png)

| Office Desk VLA (6-DOF) | Factory Assembly VLA (7-DOF) | 60s Claw Machine Arcade |
| :---: | :---: | :---: |
| ![Office VLA](./docs/office.png) | ![Factory VLA](./docs/factory.png) | ![Claw Arcade](./docs/claw.png) |

| Dual-Arm 3D Air-Piano | Multi-Stroke Digits (0–9) | 5-Finger Dexterous Hand (16-DOF) |
| :---: | :---: | :---: |
| ![3D Piano](./docs/piano.png) | ![Digit Studio](./docs/digits.png) | ![Dexterous Hand](./docs/dexterous.png) |

---

## Why Use WebHand-Teleop?

| Need | Traditional Teleop / Sim Setup | WebHand-Teleop |
| :--- | :--- | :--- |
| **Setup time** | Hours of CUDA / Isaac / ROS / VR driver config | **0 seconds** — open a single static URL |
| **Input hardware** | Quest VR, SpaceMouse, or leader-follower arm | **Any laptop webcam** (dual-hand 21-point) or mouse |
| **VLA training data** | Custom scripts per simulator | **Dual-camera RGB (Exterior + Wrist)** + `action_delta` + `reward` exported straight to **LeRobot v2.1 `.zip` / `.npz` / RLDS `.jsonl`** |
| **External sim / hardware** | Separate hand-tracking stack | **Built-in WebSocket stream (`ws://127.0.0.1:8765`)** for MuJoCo, Isaac Lab, ROS2, or SO-100 / UR5 |
| **Reliability offline / in CN** | External CDN failures on WASM/models | **Self-hosted MediaPipe WASM + `hand_landmarker.task`** on the same origin |

---

## For Embodied AI & Robotics Researchers

- **Selectable 5-DOF, 6-DOF, and 7-DOF Kinematics**: Switch on the fly between compact 5-DOF arms, standard 6-DOF cobots, and **7-DOF redundant arms with an articulated upper-arm swivel joint (`J3`)** solved via exact analytic Rodrigues null-space decomposition (automated test suite verifies `< 5e-16 m` FK/IK round-trip error across 140 poses per DOF).
- **Free-Angle Tilted Grasping + Extended Reach + Clutch**: Adaptive approach-pitch scheduling smoothly transitions from top-down grasping near the base to forward-tilted side grasping (reaching out to `Z = +0.57 m`), with a `90°–180°` manual pitch slider and **`Shift` teleop clutch** to reposition your hand without disturbing the arm.
- **Live Wrist Eye-in-Hand Camera PiP (Zero-Copy WebGL)**: Toggle a native GPU `setScissor` Picture-in-Picture feed from the tool-flange camera — zero GPU→CPU readback stall, plus a **3D vertical laser drop-line**, **green target-lock halo**, and optional **WebAudio tactile grasp SFX** for effortless depth alignment.
- **Tilt-Invariant Hand Depth & 250 ms Dropout Grace**: Estimates hand depth from the palm length/width/area envelope (`< 0.2%` drift even at 55° forward pitch), holds smoothly across momentary motion-blur frames, and supports **multi-webcam switching**.
- **Multi-Episode Dataset Queue, 3D Replay & Domain Randomization**:
  - Record batches of episodes at **5–100 Hz** with **48× faster `320×180` offscreen `WebGLRenderTarget` RGB capture**, independent RGB frame-rate decoupling (`10 / 15 / 30 / Sync Hz`), live RAM footprint telemetry, and automatic trajectory smoothness scoring (`0–100`).
  - Click **▶ Replay** on any queued episode to scrub and inspect the 3D trajectory, drop bad demonstrations, or **Export All** into one unified multi-episode LeRobot v2.1 `.zip` written directly into a chosen local folder via the **File System Access API**.
  - Click **Randomize** (or enable **Auto Domain-Randomize per Episode**) to perturb tabletop object placements, yaw angles, drawer states, and lighting temperature between demonstrations.
- **Built for Long Sessions & Any Hardware**: Recursive Three.js geometry/material/texture disposal across scene switches (zero GPU memory leak), `webglcontextlost` recovery, one-click **Fast GPU** mode for weak laptops/mobile, and a touch/trackpad **Depth Z slider**.
- **Articulated Kitchen Objects**: Beyond free rigid bodies, the Kitchen VLA bench includes a sliding **pull-out drawer** (grasp silver handle and pull along `+Z`) and a **tactile power button** for multi-step LIBERO/RLBench-style tasks.
- **Real-Time WebSocket Bridge (`MuJoCo / Isaac Lab / ROS2`)**: Connect to `ws://127.0.0.1:8765` to stream live joint positions, target commands, EE poses, 7-DOF delta actions, and 16-DOF finger angles directly into local simulators or physical arms.

---

## Nine Interactive Scenes

| # | Scene | Deep Link | Highlights |
| :-: | :--- | :--- | :--- |
| 1 | **Kitchen VLA** | [`?scene=kitchen-vla&dof=7`](https://wu-make.github.io/webhand-teleop/?scene=kitchen-vla&dof=7) | Oak counter, carrot, tomato, pepper, mug, spoon, bowl, **pull-out drawer**, **power button**, Wrist PiP |
| 2 | **Office Desk VLA** | [`?scene=office-vla`](https://wu-make.github.io/webhand-teleop/?scene=office-vla) | Birch desk, laptop, coffee mug, cork coaster, wireless mouse, pen, notebook, organizer tray |
| 3 | **Factory Assembly VLA** | [`?scene=factory-vla&dof=7`](https://wu-make.github.io/webhand-teleop/?scene=factory-vla&dof=7) | Steel bench, conveyor belt, 10-tooth steel gear, brass shaft, battery cell, PCB, CNC fixture |
| 4 | **5-Finger Dexterous Hand** | [`?scene=dexterous-hand`](https://wu-make.github.io/webhand-teleop/?scene=dexterous-hand) | 16-DOF bionic hand retargeted in real time from 21 hand landmarks; power wrap-grasp & individual curl |
| 5 | **Bimanual Dual-Arm** | [`?scene=bimanual-coop`](https://wu-make.github.io/webhand-teleop/?scene=bimanual-coop) | Simultaneous Left/Right hand mapping to dual 5/6/7-DOF arms; sorting & two-arm bar lifting |
| 6 | **60s Claw Machine Arcade** | [`?scene=claw-arcade`](https://wu-make.github.io/webhand-teleop/?scene=claw-arcade) | Arcade cabinet with blind-box capsules (+100), Golden Trophy (+300), countdown timer & S/A/B smoothness grade |
| 7 | **3D Air-Piano Stage** | [`?scene=piano-stage`](https://wu-make.github.io/webhand-teleop/?scene=piano-stage) | Dual arms striking 8 glowing octave keys (`C4–C5`) with WebAudio polyphonic synthesis |
| 8 | **Gesture Choreography** | [`?scene=gesture-dance`](https://wu-make.github.io/webhand-teleop/?scene=gesture-dance) | Dual neon light-wands, 3D ribbon trails, stage spotlights & optional procedural synth beat |
| 9 | **Multi-Stroke Digits 0–9** | [`?scene=digit-studio&digit=4`](https://wu-make.github.io/webhand-teleop/?scene=digit-studio&digit=4) | Real-time `0–9` gesture recognition: left dexterous hand poses digit while right pen-arm writes clean multi-stroke numerals with pen-up lifting |

Need a clip to share? Click **Video** in the top-right viewport bar to record a `.webm` demo straight from the WebGL canvas.

---

## Architecture

```mermaid
flowchart LR
    A["Webcam (21x2 3D Landmarks) / Mouse / Demo"] --> B["Handedness & Gesture Retargeting<br/>(Pinch, 16-DOF Fingers, Digits 0-9)"]
    B --> C["Adaptive One-Euro Filter<br/>+ Clutch (Shift) + Grasp Pitch"]
    C --> D["Analytic 5 / 6 / 7-DOF IK Solver<br/>(7-DOF Rodrigues Elbow Swivel)"]
    D --> E["Three.js Studio<br/>(9 Scenes + Articulated Props + Wrist PiP)"]
    E --> F["Multi-Episode VLA Recorder (5-100 Hz)<br/>Fixed Exterior + Wrist Eye-in-Hand RGB"]
    E --> G["WebSocket Teleop Bridge<br/>(MuJoCo / Isaac Lab / ROS2)"]
    F --> H["3D Trajectory Replay & QC<br/>-> LeRobot v2.1 ZIP / NPZ / RLDS JSONL / CSV"]
```

---

## VLA Dataset Format & Python Loading

Each recorded episode captures synchronized multi-modal tuples `(exterior_rgb, wrist_rgb, observation.state, action, action_delta, reward, language_instruction)`:

| Export Format | Extension | Contents | Best For |
| :--- | :---: | :--- | :--- |
| **LeRobot v2.1 Bundle** (Single or Multi-Episode) | `.zip` | `meta/{info.json, tasks.jsonl, episodes.jsonl}`, `data/chunk-000/episode_*.{npz,jsonl}`, `images/*/observation.images.{exterior,wrist}/*.jpg` | LeRobot, OpenVLA, Octo, Pi0, ACT, Diffusion Policy |
| **NumPy VLA Tensors** | `.npz` | `observation_state`, `action`, `action_delta` (`(T, N*7)`), `joint_positions` (`(T, N, dof)`), `joint_velocities`, `ee_poses`, `gripper_commands`, `rewards`, `timestamps_ms`, `metadata.json` | Direct PyTorch / JAX / NumPy training |
| **RLDS Steps** | `.jsonl` | Step-by-step JSON records with `is_first`, `is_last`, `is_terminal`, `reward`, `task_success`, `articulated`, `observation`, `action`, `action_delta` | Open-X Embodiment / HuggingFace `datasets` |
| **Tabular** | `.csv` | Headered flat time-series for all joints, delta actions, rewards & image paths | Pandas, MATLAB, Excel |

### Load in Python

```bash
python scripts/load_vla_dataset.py path/to/webhand_dataset_kitchen-vla_7dof_5eps.zip
```

```python
from scripts.load_vla_dataset import load_lerobot_zip_episode

ep = load_lerobot_zip_episode("webhand_dataset_kitchen-vla_7dof_5eps.zip", episode_idx=0)
print("Task:", ep["language_instruction"])
print("State:", ep["observation.state"].shape)   # (T, 22) for 7-DOF single arm
print("Action (joint):", ep["action"].shape)     # (T, 8)
print("Action (delta EE):", ep["action_delta"].shape)  # (T, 7) [dx,dy,dz,dr,dp,dy,grip]
print("RGBs (exterior / wrist):", len(ep["images_exterior"]), len(ep["images_wrist"]))
```

---

## Stream to Local MuJoCo / Isaac Lab / ROS2 (WebSocket Bridge)

1. Start the included local Python receiver:
   ```bash
   pip install websockets
   python scripts/ws_bridge_receiver.py --port 8765
   ```
2. In the web app sidebar under **WebSocket Bridge**, keep `ws://127.0.0.1:8765` and click **Connect**.
3. Move your hand (or run Auto Demo) — live `5/6/7-DOF` joint commands, EE poses, `delta_ee`, and 16-DOF finger vectors stream at your selected Hz (`10–100 Hz`) straight into Python.

---

## Local Development & Verification

Requires Node.js 20+.

```bash
git clone https://github.com/wu-make/webhand-teleop.git
cd webhand-teleop
npm install
npm run dev
```

Build production assets (copies MediaPipe WASM automatically via `postinstall`):

```bash
npm run build
npm run preview
```

## License

MIT License — see [LICENSE](./LICENSE).
