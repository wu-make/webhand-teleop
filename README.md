# WebHand Teleop

**[Play a round](https://wu-make.github.io/webhand-teleop/?scene=claw-arcade&lang=en) · [Drive an arm](https://wu-make.github.io/webhand-teleop/?mode=control&lang=en) · [Record a demonstration](https://wu-make.github.io/webhand-teleop/?mode=research&scene=bimanual-coop&dof=7&lang=en)** &nbsp; / &nbsp; [简体中文](README_CN.md)

There's a gold star worth 300 points right under the claw. Pick it up, move over the pink tray and let go. You have a minute.

[![Cosmic Claw running in the browser. A six-axis arm reaches over five capsules and a gold star.](public/cover.jpg)](https://wu-make.github.io/webhand-teleop/?scene=claw-arcade&lang=en)

The same robot runs in all three workspaces. Arcade helps you land a grab with a tap. Control gives you the wrist, the elbow and individual joints. Studio records the scene, including what each wrist camera saw when the gripper closed.

WebGL 2 is required. A mouse or touchscreen is enough. The webcam is optional.

## Four ways to spend a minute

| Challenge | First move |
| --- | --- |
| [Cosmic Claw](https://wu-make.github.io/webhand-teleop/?scene=claw-arcade&lang=en) | Tap a capsule, then the pink tray. Wait for the object to settle. Quick consecutive deliveries earn a combo. |
| [Stack Attack](https://wu-make.github.io/webhand-teleop/?scene=tower&lang=en) | Drop a block on the mint pad. Aim the next one at the top face of the first. A stable three-storey stack scores 600. |
| [Color Rush](https://wu-make.github.io/webhand-teleop/?scene=sort&lang=en) | Match boxes to the pink tray and cylinders to the mint tray before they loop around. |
| [Air Relay](https://wu-make.github.io/webhand-teleop/?scene=relay&lang=en) | Lift a baton on the left and move to the gold ring. Wait for the second arm to take it before dropping it on the right. |

Try a move in practice, then press **Start run**. Share sends a link with the scene, seed, arm configuration and score to beat. Your personal best and its ghost trail stay in this browser. A daily seed fixes the starting layout, not the exact outcome of a physics simulation.

## Drive it yourself

Open [Control](https://wu-make.github.io/webhand-teleop/?mode=control&scene=kitchen-vla&lang=en). Choose **Mouse** to steer in X/Y, scroll or use the Z slider to change depth, and hold Space to grip. This differs from the two-tap arcade controls.

With **Start Camera**, move a hand left, right, up, down, near and far during the 10-second fit. Finish with an open hand and a pinch. Press **R** at a comfortable centre. Hold **Shift** to reposition your hand without dragging the arm with it. For single-arm tabletop tasks, the two-hand option assigns depth and roll to the left hand. Pinch with that hand for fine X/Y adjustments.

Try [seven-axis elbow control](https://wu-make.github.io/webhand-teleop/?scene=office-vla&dof=7&mode=control&lang=en), [the dexterous hand](https://wu-make.github.io/webhand-teleop/?scene=dexterous-hand&mode=control), [a factory bench](https://wu-make.github.io/webhand-teleop/?scene=factory-vla&mode=control), [air writing](https://wu-make.github.io/webhand-teleop/?scene=digit-studio&digit=8), [the piano](https://wu-make.github.io/webhand-teleop/?scene=piano-stage) or [the dance stage](https://wu-make.github.io/webhand-teleop/?scene=gesture-dance). The four arcade scenes also open in Control and Studio.

**Simulation limits.** Monocular depth is inferred from apparent palm size. The arm geometry is educational. Rapier simulates free props with approximate colliders. Held props follow a grasp constraint. A successful lift here does not establish force closure, collision clearance or transfer to real hardware.

## Datasets

[![Studio with two seven-axis arms, recording controls and camera options](docs/studio-en.jpg)](https://wu-make.github.io/webhand-teleop/?mode=research&scene=bimanual-coop&dof=7&lang=en)

1. Open [Studio](https://wu-make.github.io/webhand-teleop/?mode=research&scene=bimanual-coop&dof=7&lang=en). Pick an input and a task. Auto Demo produces scripted examples. The bundle records the input mode.
2. Start with 30 Hz state and 15 Hz RGB. **Record Episode**, stop, then replay. Check the actual rate and missing-image count. If frames are missing, lower the image resolution or rate.
3. Save a **WebHand V5 ZIP**. It contains the images, per-step JSON Lines, NumPy arrays and metadata. NPZ, CSV and JSONL alone do not include image bytes. Mixed schemas produce an outer ZIP of independent bundles. Extract it first.

For longer runs, choose a writable folder in a supporting browser and enable segmented saves. Completed ZIP files survive a reload. A pending segment and unsaved in-memory recordings can be lost. Use **Pause** to end a segment cleanly. Resuming opens another one.

### From a recording to a training example

Use Python 3.11 in a separate environment. Replace `demo.zip` with a recording and choose unused output paths.

```bash
python -m pip install -r scripts/requirements-v5.txt
python scripts/dataset_v5.py check demo.zip
python scripts/dataset_v5.py lerobot demo.zip --out local-dataset
python scripts/dataset_v5.py hdf5 demo.zip --out demo.h5
python scripts/dataset_v5.py zarr demo.zip --out demo.zarr
python scripts/dataset_v5.py train demo.zip --out policy.pt
```

The LeRobot command writes a v3 dataset through the official library and reopens it locally. The tiny behaviour-cloning example predicts the next command from the current state. It reports training loss only. It does not train a vision-language policy or evaluate a rollout.

[Recording conventions, camera calibration, missing frames and verification](docs/datasets.md)

## Run locally

Use Node 22.12+ or Node 24. The install step copies the MediaPipe runtime into the local site. Serve the app over localhost or HTTPS.

```bash
git clone https://github.com/wu-make/webhand-teleop.git
cd webhand-teleop
npm ci
npm run dev
```

For a production build and regression checks, install NumPy in the Python environment on PATH.

```bash
npm run build
npm test
npm run test:soak
npx playwright install chromium
npm run test:browser
```

The optional [WebSocket receiver](scripts/ws_bridge_receiver.py) prints telemetry on localhost. Run `python -m pip install websockets`, then `python scripts/ws_bridge_receiver.py` and connect from Control. It is a starting point for simulator adapters. It contains no hardware driver.

Camera frames are processed locally. The recorder saves simulated views. The [MediaPipe notice](https://wu-make.github.io/webhand-teleop/licenses/mediapipe-notice.txt) describes SDK metrics. Connecting the optional bridge sends telemetry to the address you choose.

If you find a bad grasp, [open an issue](https://github.com/wu-make/webhand-teleop/issues) with the scene link, input mode and what you expected to happen. A reproducible two-second failure is especially useful.

[MIT](LICENSE) · [Third-party notices](public/licenses/README.txt)
