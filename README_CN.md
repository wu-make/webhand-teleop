# WebHand-Teleop

**零安装纯浏览器 5 / 6 / 7-DOF 3D 机械臂隔空手势遥操作平台——集成真实桌面 VLA 双视角采数、腕部手眼相机画中画、多 Episode 轨迹回放、MuJoCo/ROS2 WebSocket 桥接与趣味互动玩法。**

[English](./README.md) | [简体中文](./README_CN.md)

[![在线体验](https://img.shields.io/badge/在线体验-GitHub_Pages-0ea5e9?style=flat-square)](https://wu-make.github.io/webhand-teleop/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-3178c6?style=flat-square)](https://www.typescriptlang.org/)
[![Three.js](https://img.shields.io/badge/Three.js-WebGL-000000?style=flat-square)](https://threejs.org/)
[![MediaPipe](https://img.shields.io/badge/MediaPipe-双手21关键点-10b981?style=flat-square)](https://developers.google.com/mediapipe)
[![VLA Ready](https://img.shields.io/badge/Dataset-LeRobot_v2.1_%7C_NPZ_%7C_RLDS-f59e0b?style=flat-square)](#vla-数据集规范与-python-加载)
[![License: MIT](https://img.shields.io/badge/License-MIT-64748b?style=flat-square)](./LICENSE)

打开 **[wu-make.github.io/webhand-teleop](https://wu-make.github.io/webhand-teleop/)** 即可开箱使用，无需配置 Python、ROS 或 VR 头显。所有手部 21 点视觉追踪、逆运动学求解和数据打包均在本地浏览器运行，摄像头画面不会上传到任何服务器。

![WebHand-Teleop 7-DOF 厨房 VLA 采集界面与腕部手眼相机画中画](./docs/preview.png)

| 办公桌面整理（6-DOF VLA） | 工业产线装配（7-DOF VLA） | 60 秒隔空夹娃娃盲盒机 |
| :---: | :---: | :---: |
| ![办公室 VLA](./docs/office.png) | ![工厂产线 VLA](./docs/factory.png) | ![夹娃娃机](./docs/claw.png) |

| 双臂 3D 隔空弹钢琴 | 多笔画 0–9 摆数字写字 | 16 自由度五指灵巧手 |
| :---: | :---: | :---: |
| ![3D 钢琴](./docs/piano.png) | ![摆数字光板](./docs/digits.png) | ![五指灵巧手](./docs/dexterous.png) |

---

## 面向具身智能 / 机器人科研人员

- **5 / 6 / 7 自由度机械臂实时切换**：一键切换 5-DOF 轻量臂、6-DOF 协作臂与 **7-DOF 冗余机械臂（含真实大臂中段自转关节 `J3`，采用 Rodrigues 零空间解析逆解）**，三种构型 140 组三维位姿实测 IK↔FK 闭环误差均 `< 5e-16 m`。
- **自由倾斜抓取 + 大前伸工作空间 + 遥操作离合器**：取消垂直锁死，支持**自适应前倾抓取**（近处顶抓、前伸平滑斜抓至 `Z = +0.57 m`）和 `90°–180°` 手动俯仰调节；按住 **`Shift`（离合器）** 可冻结机械臂、把真手收回镜头中央后再继续推进。
- **零拷贝腕部手眼相机画中画 + 3D 激光定位与锁定反馈**：采用 WebGL 原生 `setScissor` 直接在左下角渲染腕部相机画面（零 GPU→CPU 回读阻塞），配合夹爪垂直 **3D 激光垂线**、进入抓捕半径即亮的 **绿色锁定光环** 与可选 **抓放微音效**，单目 3D 抓取命中率大幅提升。
- **抗俯仰深度估计 + 250 ms 容错 + 多摄像头切换**：采用掌长/掌宽/掌面三角包络尺度估算手部深度 Z（前倾 55° 时深度漂移 `< 0.2%`），快速甩手丢帧时自动 250 ms 平滑保持，支持笔记本内置/外接多摄像头一键切换。
- **多 Episode 批量队列 + 3D 轨迹回放质检 + 一键域随机化**：
  - 按 **5–100 Hz** 连续采集多条 Episode；采用独立 `320×180` 离屏 `WebGLRenderTarget` 采图（像素着色开销降低 **48 倍**），支持**状态高频与图像帧率（10/15/30/Sync FPS）独立解耦**、实时内存（MB）监控与轨迹平滑度评分（`0–100`）；
  - 每条 Episode 支持一键 **▶ 3D 回放** 拖动时间轴检查、剔除坏轨迹，最后**一键打包合并为完整的 LeRobot v2.1 多集数据集（`.zip`）**，支持在 Chrome / Edge 中直接写入指定本地硬盘文件夹（File System Access API）；
  - 点击 **域随机化**（或勾选“每次新 Episode 自动随机化”）即可随机扰动桌面工件位置、朝向、抽屉状态与光照色温。
- **长时间稳定运行 & 全端适配**：场景切换全递归 GPU 显存释放（零泄漏）、WebGL 上下文丢失自动恢复、一键 **「极速画质」** 适配低配笔记本/手机，以及触控板/触屏专用的 **前后深度 Z 滑块**。
- **可交互铰链物体**：厨房场景内置可拉开的**滑动抽屉（抓银色拉手前拉）**与**按压式电源按钮**，支持多步长程具身任务采集。
- **WebSocket 实时流桥接（直连 MuJoCo / Isaac Lab / ROS2 / 实体机械臂）**：开启右侧面板 `ws://127.0.0.1:8765` 连接，即可把浏览器实时解算的 `5/6/7-DOF` 关节目标、末端增量动作和 16 自由度灵巧手关节推流到本地 Python 仿真或真实硬件。

---

## 内置 9 个交互场景（科研 + 玩乐全覆盖）

| # | 场景 | 直达链接 | 亮点说明 |
| :-: | :--- | :--- | :--- |
| 1 | **厨房 VLA** | [`?scene=kitchen-vla&dof=7`](https://wu-make.github.io/webhand-teleop/?scene=kitchen-vla&dof=7) | 实木台面、胡萝卜/番茄/青椒/马克杯/勺子/陶瓷碗、**可拉开抽屉**、**按压开关**、腕部画中画 |
| 2 | **办公室 VLA** | [`?scene=office-vla`](https://wu-make.github.io/webhand-teleop/?scene=office-vla) | 桦木办公桌、笔记本电脑、咖啡杯、杯垫、鼠标、签字笔、笔记本、收纳盒 |
| 3 | **工厂产线 VLA** | [`?scene=factory-vla&dof=7`](https://wu-make.github.io/webhand-teleop/?scene=factory-vla&dof=7) | 不锈钢工位、传送带、10 齿钢齿轮、黄铜轴销、电池模组、PCB 板、CNC 装配治具 |
| 4 | **五指灵巧手** | [`?scene=dexterous-hand`](https://wu-make.github.io/webhand-teleop/?scene=dexterous-hand) | 16 自由度五指仿生手实时映射 21 关键点，支持单指屈伸与握拳包络抓取 |
| 5 | **双臂协同** | [`?scene=bimanual-coop`](https://wu-make.github.io/webhand-teleop/?scene=bimanual-coop) | 左右手同时独立映射双 5/6/7-DOF 机械臂，支持双臂分拣与协同抬杆 |
| 6 | **隔空夹娃娃机** | [`?scene=claw-arcade`](https://wu-make.github.io/webhand-teleop/?scene=claw-arcade) | 60 秒限时挑战：抓彩色扭蛋（+100分）与金星奖杯（+300分）投入出货口，带 S/A/B 平滑度评级 |
| 7 | **3D 隔空弹钢琴** | [`?scene=piano-stage`](https://wu-make.github.io/webhand-teleop/?scene=piano-stage) | 双臂敲击 8 个发光琴键（`C4–C5`）实时 WebAudio 复音合成演奏，支持点击琴键试音 |
| 8 | **机械臂跳舞** | [`?scene=gesture-dance`](https://wu-make.github.io/webhand-teleop/?scene=gesture-dance) | 双臂霓虹光轨、舞台光环与可选节拍伴奏 |
| 9 | **摆数字 0–9** | [`?scene=digit-studio&digit=4`](https://wu-make.github.io/webhand-teleop/?scene=digit-studio&digit=4) | 0–9 手势识别：左臂灵巧手同步摆姿，右臂采用抬笔/落笔多笔画机制精准书写标准发光数字 |

点击视口右上角 **「录屏」** 可直接录制 3D 视口高清 `.webm` 短视频一键下载分享。

---

## VLA 数据集规范与 Python 加载

每条 Episode 同步记录 `(固定外相机 RGB, 腕部相机 RGB, observation.state, action, action_delta, reward, language_instruction)`：

```bash
python scripts/load_vla_dataset.py path/to/webhand_dataset_kitchen-vla_7dof_5eps.zip
```

```python
from scripts.load_vla_dataset import load_lerobot_zip_episode

ep = load_lerobot_zip_episode("webhand_dataset_kitchen-vla_7dof_5eps.zip", episode_idx=0)
print("任务指令:", ep["language_instruction"])
print("本体状态:", ep["observation.state"].shape)   # 7-DOF 单臂为 (T, 22)
print("增量动作:", ep["action_delta"].shape)        # OpenVLA/Octo 标准 (T, 7)
print("双视角图像数:", len(ep["images_exterior"]), len(ep["images_wrist"]))
```

---

## WebSocket 实时桥接本地 MuJoCo / Isaac Lab / ROS2

```bash
pip install websockets
python scripts/ws_bridge_receiver.py --port 8765
```

随后在网页右侧「WebSocket 实时桥接」点击 **连接**，即可将实时关节目标、末端增量与 16 自由度灵巧手数据以自定义频率推送到本地 Python 节点。

---

## 本地开发与部署

需要 Node.js 20+（`npm install` 会自动将 MediaPipe WASM 运行时复制到 `public/mediapipe/wasm/`，且 `hand_landmarker.task` 已内置于仓库，国内访问同样零外链依赖）：

```bash
git clone https://github.com/wu-make/webhand-teleop.git
cd webhand-teleop
npm install
npm run dev
```

基于 [MIT License](./LICENSE) 开源，欢迎 Star、Fork 与科研/教学二次开发。
