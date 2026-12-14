# WebHand Teleop　/　V6

**[Play a round](https://wu-make.github.io/webhand-teleop/?lang=en&mode=play) · [Drive an arm](https://wu-make.github.io/webhand-teleop/?lang=en&mode=control) · [Record a demonstration](https://wu-make.github.io/webhand-teleop/?lang=en&mode=research&scene=bimanual-coop&dof=7)**　 / 　[简体中文](README_CN.md)

Tap the gold star. Move over the pink tray. Tap again. When the star settles, you have your first 300 points.

[![A six-axis claw above the gold star and eight playable challenges](public/cover.jpg)](https://wu-make.github.io/webhand-teleop/?lang=en&scene=claw-arcade)

Keep the same arm and switch workspaces. In Control you can turn the wrist, swing the elbow or drive individual joints. In Studio you can scrub back to the instant the gripper closed and see what the wrist camera saw.

Requires WebGL 2. A mouse or touchscreen is enough. The webcam is optional.

## Eight ways to spend a minute

| Challenge | First move |
| --- | --- |
| [Cosmic Claw](https://wu-make.github.io/webhand-teleop/?lang=en&scene=claw-arcade) | The star pays 300. A capsule pays 100. Drop both in the pink tray. |
| [Stack Attack](https://wu-make.github.io/webhand-teleop/?lang=en&scene=tower) | Seat the first cube on the mint pad. Three stable layers are worth 600. |
| [Color Rush](https://wu-make.github.io/webhand-teleop/?lang=en&scene=sort) | Match each moving parcel to a tray. A wrong delivery costs 25. |
| [Air Relay](https://wu-make.github.io/webhand-teleop/?lang=en&scene=relay) | Take a baton across the hoop. Wait for the handoff before releasing. |
| [Pinpoint](https://wu-make.github.io/webhand-teleop/?lang=en&scene=precision) | The colour gets you into the right target. The centre gets you bonus points. |
| [Orbit Diner](https://wu-make.github.io/webhand-teleop/?lang=en&scene=chef) | Serve tomato, carrot and pepper in that order. Pick up early deliveries again. |
| [Gravity Lab](https://wu-make.github.io/webhand-teleop/?lang=en&scene=gravity) | Intercept five small planets as they orbit the left side of the table. |
| [Factory Rush](https://wu-make.github.io/webhand-teleop/?lang=en&scene=factory) | Pick moving cargo with the left arm. Deliver it to a matching dock with the right. |

Try a move in practice, then press **Start run**. Chain deliveries within 6.5 seconds. Clear the table to finish early. **Download flight card** saves a trace of your run with a QR code for a friend. Links carry the layout seed, scene, joint count, input, physics, speed and score to beat. A camera challenge still requires an explicit webcam click. Personal records and ghost trails stay in your browser. A seed fixes the starting layout. Physics can vary with timing.

## Drive it yourself

[![Seven-axis office arm and control panel](docs/control-en.jpg)](https://wu-make.github.io/webhand-teleop/?lang=en&mode=control&scene=office-vla&dof=7)

- **Mouse** — Steer across and up, scroll for depth and hold Space to grip. Arcade uses two taps instead.
- **Webcam** — Run the ten-second fit with one hand at a time. Move across, up, closer and farther away, then open and pinch. Press R to recenter. Hold Shift to reposition your hand.
- **Fine control** — Lock depth or enable two-hand control on a single arm. Steer with the right hand. Use the left for depth and roll, and pinch it to move at quarter scale. Optional open-palm hold engages after 350 ms. Close your left palm with both hands in view to resume.
- **Seven axes** — Keep the tip in place and try tilt, roll and elbow swivel. Strict grasp requires closing after alignment. Manual and strict modes check table and selected link clearances.

Try the [dexterous hand](https://wu-make.github.io/webhand-teleop/?lang=en&scene=dexterous-hand), [cooperative lift](https://wu-make.github.io/webhand-teleop/?lang=en&mode=control&scene=bimanual-coop), [air writing](https://wu-make.github.io/webhand-teleop/?lang=en&scene=digit-studio&digit=8), [piano](https://wu-make.github.io/webhand-teleop/?lang=en&scene=piano-stage) or [dance stage](https://wu-make.github.io/webhand-teleop/?lang=en&scene=gesture-dance).

Monocular depth comes from projected palm size. Rapier uses approximate free-body colliders and held props follow a grasp constraint. This teaching model cannot establish physical grip forces or collision clearance on hardware.

## Datasets

[![Dual seven-axis arms lifting a bar with recording controls on the right](docs/studio-en.jpg)](https://wu-make.github.io/webhand-teleop/?lang=en&mode=research&scene=bimanual-coop&dof=7)

1. Choose a scene and input in Studio. Auto Demo is a scripted source labelled demo in the recording.
2. Start at 30 Hz state and 15 Hz RGB. Stop, press **QC** and scrub through tracking error, reward and camera views. Press ▶ for 3D replay.
3. Download **WebHand V6 ZIP**. Standalone NPZ, CSV and JSONL exports omit image bytes. Unzip the outer archive first for mixed batches.
4. For longer runs, select a local folder in a browser with directory access and enable segmentation. Completed files survive a reload. Pending saves and the memory queue can be lost.

Webcam recordings include tracking state and confidence. Raw hand landmarks are opt-in. Simulation advances at 100 Hz. Vision and simulated images have separate clocks. Read the [recording contract](docs/datasets.md) before training.

### Convert a run

Use a separate Python 3.11 environment. Replace demo.zip with a recording and choose unused output paths.

```bash
python -m pip install -r scripts/requirements-v5.txt
python scripts/dataset_v6.py check demo.zip
python scripts/dataset_v6.py lerobot demo.zip --out local-dataset
python scripts/dataset_v6.py hdf5 demo.zip --out demo.h5
python scripts/dataset_v6.py zarr demo.zip --out demo.zarr
python scripts/dataset_v6.py train demo.zip --out policy.pt
```

[Additional exports](docs/datasets.md#additional-exports) include low-dimensional robomimic HDF5, RLDS TFRecords and ROS 2 MCAP. The training example predicts the next command from the current state. It checks the pipeline. See [measurements and limits](docs/verification.md).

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
