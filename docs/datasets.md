# WebHand V5 recordings · 采集约定

[English guide](../README.md#datasets) · [中文指南](../README_CN.md)

## Check one run

A WebHand ZIP is the source of truth. Files from different scenes, arm types, camera configurations, physics modes or rates can land in separate group ZIPs. Unpack the outer container before passing the individual bundles to the tools.

```bash
python scripts/dataset_v5.py check demo.zip
python scripts/load_vla_dataset.py demo.zip
python scripts/dataset_v5.py lerobot first.zip second.zip --out converted
```

The first command checks monotonic timestamps, finite numeric arrays, dimensions, per-step image references, image sizes and consistency between observed displacement and the TCP positions. The checker reports missing image references including repeated references. The UI counts unique missing files. Inspect both before training.

| File | Contents |
| --- | --- |
| `meta/info.json` | Schema identifier, arm type, feature dimensions, names, target frequency |
| `meta/episodes.jsonl` | Episode ID, task, final success, timing, session/segment ID when available, randomization seed and initial prop poses |
| `data/chunk-000/*.npz` | Millisecond timestamps, joint states and commands, TCP poses, deltas, gripper commands, reward |
| `data/chunk-000/*.jsonl` | Per-step observations including objects, articulated fixtures, input mode, image paths, timestamps and camera matrices |
| `images/` | Simulated JPEG frames and optional exterior depth buffers |

## Time and actions

- A 10 ms fixed step advances the simulation. A display refresh may run several simulation steps on the browser thread. A 30 Hz target commonly gives 30 and 40 ms intervals. The requested rate does not describe the webcam frame rate.
- Each state carries its actual simulation timestamp. A lower camera rate holds the last capture by path. Use `observation.image_refs` and `image_times_ms`. Counting JPEGs or indexing a sorted file list by state index will misalign recordings.
- `action[t]` contains commanded joint positions, gripper closure and optional finger targets at the tick. The simulated state is measured after integration. The example policy predicts `action[t+1]` given `observation.state[t]`.
- `action_delta[t]` contains **observed** TCP displacement from saved step t−1 to t, followed by a world-frame rotation vector and the current gripper command. Displacements start at zero for each segment. Rotation uses the short relative quaternion. A closed gripper has command 1.
- One standard arm contributes 2 × DOF + 8 state values and DOF + 1 commands. The dexterous hand adds 16 to both. Arm order follows `metadata.armNames`. Each arm contributes seven delta values.
- The smoothness indicator is a heuristic based on RMS joint acceleration. Success is the built-in task predicate at the final sampled frame. Editing the instruction changes its text, not that predicate. The game score is independent.

## Cameras

World coordinates are in metres with +Y up. Joint angles and rotation vectors are in radians. Quaternions use XYZW. The camera matrices in `observation.camera_poses` belong to the referenced capture, including when a frame is held.

Each entry holds `[fx, fy, cx, cy]` in pixels followed by 16 column-major elements of an OpenGL camera-to-world transform. The camera looks along local −Z. Images use top-left origin. In a two-arm scene `wrist` is the left arm and `wrist_right` the right. The exterior depth stream stores optical-axis distance in millimetres as little-endian uint16, with 0 reserved for background.

```python
from scripts.load_vla_dataset import load_lerobot_zip_episode
import numpy as np

ep = load_lerobot_zip_episode("demo.zip")  # historical function name
camera = ep["camera_poses"][0]["exterior"]
K_values = camera[:4]
camera_to_world = np.asarray(camera[4:]).reshape(4, 4, order="F")
```

## Export choices

HDF5 and Zarr preserve source times, aligned image arrays, depth and per-camera calibration in one group per episode. The LeRobot 0.4.4 converter uses its official v3 writer, nearest-sample regularization, embedded RGB images, state and commands, source timestamps and next rewards. Keep the original archive for depth and richer telemetry. The converter refuses incomplete RGB or large timing gaps by default. `--state-only` explicitly omits cameras. `--allow-gaps` permits nearest-sample repetition across gaps. Re-recording is preferable.

Each completed disk segment is a separate ZIP and a separate training boundary. Folder saving uses the File System Access API when available. The app stages up to 20 simulation seconds or roughly 96 MiB of completed image buffers per segment. Compression runs in a worker. Without a folder, export the RAM queue regularly. The on-screen memory estimate excludes browser and GPU overhead. A hidden tab ends the current recording. A reload cannot recover an unwritten segment.

## Verification notes

On the Windows development machine, a seven-axis bimanual recording contained 62 state samples, four 224 × 224 RGB streams and one depth stream. The official v3 reader returned state shape 44, action shape 16 and four image tensors of shape 3 × 224 × 224. HDF5 and Zarr arrays matched for all five streams, state, action and delta. A small next-command model trained on that recording. This is a pipeline check on scripted data, not an estimate of generalization.

The automated geometry checks compare the actual scene TCP with 36 reachable targets per arm and tool combination, including nonzero sixth-axis tilt. The 30-minute accelerated test uses synthetic image buffers. Browser checks use a virtual camera. Hardware latency, real-hand tracking accuracy and sustained physical webcam recording require device-specific measurement.

## 使用提醒

- 一条状态不一定对应一张新图片。按 JSONL 中的图像路径和图像时间关联，不能按图片文件顺序硬配。
- 位移是真实保存的相邻仿真状态之差，旋转为世界坐标系旋转向量。每个分卷的首帧位移和旋转增量归零。
- 深度使用小端 uint16，以毫米记录光轴距离。0 代表背景。相机参数依次是四个内参和列优先的相机到世界变换。
- 任务成功取最后一次采样的场景判定。修改语言指令不会改变判定逻辑。长录制的每个分卷有独立边界。
- 需要深度、物体状态或原始时间时保留源 ZIP。官方 v3 转换会按目标频率选取最近样本，并保留来源时间。
