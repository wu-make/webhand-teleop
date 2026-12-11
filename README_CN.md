# WebHand-Teleop

**纯浏览器端 3D 机械臂隔空手势遥操作与 VLA 数据采集平台——支持单臂夹爪、16 自由度五指灵巧手、双臂协同、律动起舞与数字书写。**

[English](./README.md) | [简体中文](./README_CN.md)

[![在线体验](https://img.shields.io/badge/在线体验-GitHub_Pages-0ea5e9?style=flat-square)](https://wu-make.github.io/webhand-teleop/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-3178c6?style=flat-square)](https://www.typescriptlang.org/)
[![Three.js](https://img.shields.io/badge/Three.js-WebGL-000000?style=flat-square)](https://threejs.org/)
[![MediaPipe](https://img.shields.io/badge/MediaPipe-双手21关键点-10b981?style=flat-square)](https://developers.google.com/mediapipe)
[![License: MIT](https://img.shields.io/badge/License-MIT-64748b?style=flat-square)](./LICENSE)

打开 **[在线地址](https://wu-make.github.io/webhand-teleop/)** 即可直接使用，无需配置 Python、ROS 或下载客户端。所有手部关键点检测、逆运动学求解和数据打包均在本地浏览器完成，摄像头画面不会上传到任何服务器。

![WebHand-Teleop 实时仿真与 VLA 数据采集界面](./docs/preview.png)

| 16 自由度五指灵巧手 | 双臂左右手协同操作 | 0–9 摆数字与空中书写 |
| :---: | :---: | :---: |
| ![五指灵巧手](./docs/dexterous.png) | ![双臂协同](./docs/bimanual.png) | ![摆数字光板](./docs/digits.png) |

---

## 设计目标

在具身智能 / VLA（Vision-Language-Action）研究以及机器人运动学教学中，搭建一套顺手的手势遥操作与数据采集环境往往需要 VR 设备、繁琐的本地仿真依赖或复杂的通信链路。

`WebHand-Teleop` 将实时 6 自由度机械臂仿真、双手视觉追踪、5 套典型操作与互动场景以及标准 VLA 数据导出整合进一个零门槛的静态网页应用：

- **开箱即用、国内访问稳定**：MediaPipe WASM 运行时与 `hand_landmarker.task` 模型直接随站点同源部署，不依赖外部 Google CDN，任何用户点开链接即可稳定加载。
- **低延迟与高精度同步**：结合 MediaPipe 双手 21 点 3D 追踪、**One-Euro 自适应滤波**（静止稳、快动不拖尾）以及**解析 6-DOF 逆运动学**（带径向 TCP 末端补偿，实测 IK↔FK 闭环误差 `< 1e-15 m`）。
- **面向 VLA 训练的数据采集**：支持 **5–100 Hz 自定义采样频率**、自然语言任务指令（Language Prompt）、同步录制 3D 视角 RGB 图像帧，并可通过浏览器 **File System Access API 直接选择本地保存目录**，一键导出 **LeRobot 数据包（`.zip`）**、**原生 NumPy（`.npz`）**、**RLDS（`.jsonl`）** 或 **CSV**。
- **无摄像头也能玩**：支持 **摄像头手势**、**鼠标遥操作**、**自动演示** 三种控制源无缝切换。

---

## 内置 5 个交互场景

| 场景 | 机械构型 | 自由度 | 手势与交互映射 |
| :--- | :--- | :---: | :--- |
| **1. 单臂夹爪抓取** | 6-DOF 协作机械臂 + 平行夹爪 | 6 + 1 | 手掌三维移动控制末端位置，手腕旋转控 J5，拇指与食指捏合连续控制夹爪开合 |
| **2. 五指灵巧手操作** | 6-DOF 机械臂 + 16 自由度五指仿生手 | 6 + 16 | 21 关键点实时映射至拇指三关节及四指各三节屈伸与指缝张合，支持握拳包络抓取球体/圆柱 |
| **3. 双臂协同操作** | 左右双 6-DOF 机械臂 + 协同长杆工件 | 12 + 2 | 自动区分左手/右手并分别映射至左/右臂，支持双臂独立分拣与双臂协同抬升居中长杆 |
| **4. 手势律动起舞** | 双臂霓虹光棒末端 + 舞台光效 | 12 | 手掌高度、挥动速度、张开度与腕部滚转驱动流畅律动轨迹、3D 发光尾迹，可开启内置节拍伴奏 |
| **5. 摆数字 & 空中写字** | 左侧五指灵巧手 + 右侧画笔臂 + 透明光板 | 6+16 & 6 | 实时识别 `0–9` 手势数字（支持单手 6–9），左臂灵巧手同步摆出数字，右臂在空间光板上书写对应发光数字（亦支持自由空写与 0–9 快捷按钮） |

---

## 系统架构与信号流

```mermaid
flowchart LR
    A["摄像头双手21点 / 鼠标 / 自动演示"] --> B["左右手判别与手势重定向<br/>(捏合、16-DOF五指、0-9数字)"]
    B --> C["One-Euro 自适应滤波<br/>(工作空间增益与居中校准)"]
    C --> D["解析 6-DOF 逆运动学<br/>(含末端 TCP 径向补偿)"]
    D --> E["Three.js 3D 机器人工作室<br/>(机械臂、灵巧手、桌面抓取物理)"]
    E --> F["固定频率 VLA 录制器<br/>(5-100 Hz + 可选 320x180 RGB)"]
    F --> G["多格式序列化<br/>(LeRobot ZIP / NumPy NPZ / JSONL / CSV)"]
    G --> H["自定义本地文件夹保存<br/>或浏览器自动下载"]
```

---

## VLA 数据采集与 Python 读取

录制前可在右侧面板自由配置：
- **采样频率（Hz）**：内置 `10 / 20 / 30 / 50 / 60 Hz` 快捷挡位，并支持 `Custom` 输入任意 `5–100 Hz`。
- **保存目录**：在 Chrome / Edge 中点击「选择本地文件夹」可直接绑定硬盘目录写入文件；其他浏览器自动降级为标准下载。
- **任务语言指令**：自定义文本指令会写入每一帧及 `meta/tasks.jsonl`，直接对应 OpenVLA / LeRobot / Octo 等多模态策略输入。
- **同步 3D 视角图像**：勾选后按采样频率同步截取 `320×180` JPEG 观察图像打包至 `images/observation.images.top/`。

### 导出格式对照

| 格式 | 后缀 | 包含内容 | 适用场景 |
| :--- | :---: | :--- | :--- |
| **LeRobot Bundle** | `.zip` | `meta/info.json`、`meta/tasks.jsonl`、`meta/episodes.jsonl`、`data/chunk-000/episode_*.{npz,jsonl}` 及同步 RGB 图像帧 | 直接接入 LeRobot / OpenVLA / ACT / Diffusion Policy 训练管线 |
| **NumPy VLA** | `.npz` | 纯前端编码的标准 `.npy` v1.0 二进制张量（`observation_state`、`action`、`joint_positions`、`joint_velocities`、`ee_poses`、`gripper_commands`、`timestamps_ms`）+ `metadata.json` | Python / PyTorch / JAX 零转换直接 `np.load()` |
| **RLDS Steps** | `.jsonl` | 逐时间步 JSON 行记录，包含完整状态、动作、桌面工件位姿与语言指令 | HuggingFace `datasets` 流式读取或脚本批处理 |
| **Tabular** | `.csv` | 扁平化带表头的时间序列数据 | Pandas、MATLAB 或 Excel 快速画图检查 |

### Python 一键读取验证

仓库内置检查脚本 [`scripts/load_vla_dataset.py`](./scripts/load_vla_dataset.py)：

```bash
python scripts/load_vla_dataset.py path/to/webhand_bimanual-coop_50hz_episode_000001.npz
python scripts/load_vla_dataset.py path/to/webhand_gripper-pick_30hz_episode_000001.zip
```

或直接在训练脚本中加载 `.npz`：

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

## 操作提示与快捷键

- **摄像头手势模式**：点击右上角「开启摄像头」，手掌距离镜头约 40–60 cm，保持自然悬停后按 **`R`** 键即可将当前手部位置设为工作空间中心。
- **鼠标遥操作模式**：在 3D 视口移动鼠标控制末端 X/Y，滚轮调节前后深度 Z，按住 **`Space`**（或底部抓取按钮）闭合夹爪/灵巧手。
- **常用快捷键**：
  - `1`–`5`：快速切换 5 个场景（非摆数字场景下）
  - `0`–`9`：在「摆数字/写字」场景下直接触发对应数字摆姿与光板书写
  - `R`：重新校准工作空间中心
  - `Space`：鼠标模式下按住抓取

---

## 本地运行与二次开发

需要 Node.js 20+：

```bash
git clone https://github.com/wu-make/webhand-teleop.git
cd webhand-teleop
npm install
npm run dev
```

打包构建：

```bash
npm run build
npm run preview
```

## 开源协议

基于 [MIT License](./LICENSE) 开源，欢迎用于科研实验、课程演示与二次开发。
