# WebHand V6 recordings · 采集约定

[English guide](../README.md#datasets) · [中文指南](../README_CN.md)

## Check one run

A WebHand ZIP is the source of truth. Files from different scenes, arm types, camera configurations, physics modes or rates can land in separate group ZIPs. Unpack the outer container before passing the individual bundles to the tools.

```bash
python scripts/dataset_v6.py check demo.zip
python scripts/load_vla_dataset.py demo.zip
python scripts/dataset_v6.py lerobot first.zip second.zip --out converted
```

The first command checks monotonic timestamps, finite numeric arrays, dimensions, per-step image references, image sizes and consistency between observed displacement and the TCP positions. The checker rejects missing image references including held frames unless you request --state-only. The UI counts unique missing files. Inspect both before training.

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
- `action_delta[t]` contains **observed** TCP displacement from saved step t−1 to t, followed by a world-frame rotation vector and the current gripper command. Automatic disk segments carry the previous sample across the boundary. A new recording or a manual pause starts with zero displacement. Rotation uses the short relative quaternion. A closed gripper has command 1.
- One standard arm contributes 2 × DOF + 8 state values and DOF + 1 commands. The dexterous hand adds 16 to both. Arm order follows `metadata.armNames`. Each arm contributes seven delta values.
- The smoothness indicator is a heuristic based on RMS joint acceleration. Success is the built-in task predicate at the final sampled frame. Editing the instruction changes its text, not that predicate. Arcade points are independent of task success.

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

HDF5 and Zarr preserve source times, aligned image arrays, depth and per-camera calibration in one group per episode. The LeRobot 0.4.4 converter uses its official v3 writer, nearest-sample regularization, embedded RGB images, state and commands, source timestamps and next rewards. Keep the original archive for depth and richer telemetry. The converter refuses incomplete RGB and large timing gaps by default. V6 sample continuity checks run before conversion. `--state-only` explicitly omits cameras. `--allow-gaps` permits nearest-sample repetition across gaps. Re-recording is preferable.

Each completed disk segment is a separate ZIP and a separate training boundary. Folder saving uses the File System Access API when available. The app stages up to 20 simulation seconds or roughly 96 MiB of completed image buffers per segment. Compression runs in a worker. Without a folder, export the RAM queue regularly. The on-screen memory estimate excludes browser and GPU overhead. A hidden tab ends the current recording. A reload cannot recover an unwritten segment.

## V6 timing and labels

Each automatic cut preserves the state deadline, global `sample_id`, `session_time_ms`, first `dt_ms` and observed delta. Check neighbouring ZIPs in chronological order to test their boundary. A fresh image is requested for a new segment so each file is independently readable. Manual pause ends the sequence. Preserve session and segment metadata when splitting train and validation sets.

`input_time_ms` is the browser timestamp passed to hand inference. `available_ms` is the time the processed result entered the controller queue. Both are relative to the segment start and can be negative for a held pre-roll sample. Neither is a hardware exposure time. The simulation consumes only available results. A row can reuse an earlier input. Inspect `observation.hand_tracking`, `observed`, `seenMs`, `clutch` and `tracking_valid` before training. Confidence is the handedness classifier score. Optional landmarks are in normalized image and model world coordinates. The browser does not put webcam video in the bundle.

In the kitchen the correct grasp, lift, approach, placement and placement with the button on are worth 0.15, 0.30, 0.50, 0.75 and 1.0. A second object cannot replace the carrot. The bar requires distinct grips, adequate separation and a sustained lift. A final success is separate from an automatic segment cut. A free-text instruction does not redefine these predicates.

## Additional exports

Run from the repository root with a V6 ZIP. Existing V5 bundles remain readable. Use separate Python environments if TensorFlow and LeRobot need different dependency versions.

| Command after `python scripts/dataset_v6.py` | Package | Output |
| --- | --- | --- |
| `robomimic demo.zip --out bc.h5` | h5py | Low-dimensional [robomimic](https://robomimic.github.io/docs/datasets/overview.html) layout with obs/state, next_obs/state, rewards, dones and normalized next commands. Multiply actions by data.attrs["action_scale"] to recover command units. No environment adapter. |
| `rlds demo.zip --out steps.tfrecord` | TensorFlow, tested with 2.15 | One serialized example per episode. Use load_rlds to obtain nested [RLDS](https://github.com/google-research/rlds) steps with state, next command, reward and boundaries. Final action and reward are padding. |
| `mcap demo.zip --out demo.mcap` | mcap-ros2-support | [ROS 2 MCAP](https://mcap.dev/docs/python/mcap-ros2-apidoc/mcap_ros2.writer) with an embedded JointSample schema on /webhand/joints and per-step JSON in std_msgs/String on /webhand/step. Episodes use a synthetic sequential clock. No image payload or robot driver. |

```python
import sys
sys.path.insert(0, 'scripts')
from dataset_v6 import load_rlds
for episode in load_rlds('steps.tfrecord').take(1):
    print(episode['steps'].element_spec)
```

For HDF5/Zarr, read the UTF-8 byte range `step_json[step_offsets[i]:step_offsets[i+1]]` to reconstruct row i, including optional landmarks. Preserve the original ZIP for reprocessing.

## 使用提醒

- 多个状态可以引用同一张图或同一帧手势。按时间与路径关联。图像时间和输入时间分开保存，推理提交时间并非传感器曝光时间。
- 自动分卷保留全局帧号、会话时间、跨卷间隔和动作增量。手动暂停会开启新序列。按顺序传入相邻文件可以校验分卷边界。
- 单目关键点可选，摄像头原始视频不进入采集包。模型置信度描述左右手分类。训练前检查跟踪有效性、离合与缺图。
- 厨房只认指定胡萝卜，双臂抬杆要求分握两端并稳定抬起。改写语言指令不会改变成功条件。
- robomimic 和 RLDS 输出低维状态及下一步指令。MCAP 提供关节消息和步骤 JSON。三种导出都不嵌入图像。需要深度和标定时保留源 ZIP 或使用 HDF5、Zarr。
