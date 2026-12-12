# WebHand-Teleop

**纯浏览器端多自由度（5 / 6 / 7-DOF）3D 机械臂隔空手势遥操作与真实场景 VLA 数据采集平台——内置厨房、办公室、工厂产线、16 自由度五指灵巧手、双臂协同与多笔画数字书写。**

[English](./README.md) | [简体中文](./README_CN.md)

[![在线体验](https://img.shields.io/badge/在线体验-GitHub_Pages-0ea5e9?style=flat-square)](https://wu-make.github.io/webhand-teleop/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-3178c6?style=flat-square)](https://www.typescriptlang.org/)
[![Three.js](https://img.shields.io/badge/Three.js-WebGL-000000?style=flat-square)](https://threejs.org/)
[![MediaPipe](https://img.shields.io/badge/MediaPipe-双手21关键点-10b981?style=flat-square)](https://developers.google.com/mediapipe)
[![License: MIT](https://img.shields.io/badge/License-MIT-64748b?style=flat-square)](./LICENSE)

打开 **[在线地址](https://wu-make.github.io/webhand-teleop/)** 即可直接使用，无需配置 Python、ROS 或安装任何客户端。所有手部追踪、逆运动学求解与数据集序列化都在本地浏览器完成，摄像头画面不会上传到任何服务器。

![WebHand-Teleop 7-DOF 厨房 VLA 采集界面](./docs/preview.png)

| 办公桌面整理（6-DOF VLA） | 工业产线装配（7-DOF VLA） | 0–9 多笔画数字书写 & 灵巧手 |
| :---: | :---: | :---: |
| ![办公室 VLA](./docs/office.png) | ![工厂产线 VLA](./docs/factory.png) | ![摆数字光板](./docs/digits.png) |

---

## 核心特性

- **5 / 6 / 7 自由度机械臂实时切换**：支持 5-DOF 轻量臂、6-DOF 标准协作臂以及 **7-DOF 冗余机械臂（含真实大臂冗余自转关节 `J3` 与 Rodrigues 零空间解析求解）**，三种构型 140 组三维空间位姿 IK↔FK 实测闭环误差均 `< 5e-16 m`。
- **自由倾斜抓取与大前伸工作空间**：取消垂直抓取锁定，支持 **自适应前倾抓取**（近处偏顶抓、前伸自动前倾至侧斜抓，前伸距离拓展至 `+0.57 m`）及 **手动倾角滑块（`90°` 水平侧抓 ~ `180°` 垂直顶抓）**，同时叠加手腕自然俯仰。
- **贴近真实物理世界的 VLA 场景**：内置自然光 **厨房桌面**（胡萝卜、番茄、青椒、马克杯、不锈钢勺、砧板与陶瓷碗）、**办公室桌面**（笔记本电脑、咖啡杯、杯垫、鼠标、签字笔、笔记本与收纳盒）、**工厂产线**（传送带、10 齿金属齿轮、精密轴销、电池模组、PCB 板与 CNC 治具），同时保留 **五指灵巧手**、**双臂协同**、**机械臂跳舞** 与 **多笔画 0–9 摆数字写字** 场景。
- **可直接用于训练 VLA 的双视角多模态数据管线**：
  - 同步采集 **固定第三人称外相机（`observation.images.exterior`）** 与 **腕部手眼相机（`observation.images.wrist`）** 双视角 `320×180` RGB 图像帧；
  - 同步记录 `5/6/7-DOF` 本体关节状态与速度、绝对关节指令、**7-DOF 末端增量动作 `action_delta`（对齐 OpenVLA / Octo）**、自然语言任务指令以及每步 `reward / task_success`；
  - 支持 **5–100 Hz 自定义采样频率**、**本地保存文件夹直选**（Chrome / Edge File System Access API）及 `LeRobot v2.1 (.zip)` / `NumPy (.npz)` / `RLDS (.jsonl)` / `CSV` 四种导出格式。
- **国内访问稳定、无摄像头也能用**：MediaPipe WASM 与 `hand_landmarker.task` 模型直接随站点同源部署，不依赖外部 Google CDN；支持 **摄像头手势**、**鼠标遥操作** 与 **自动演示** 三种控制方式。

---

## 内置 7 个场景一览

| 场景 | 环境与真实工件 | 机械构型 | 主要用途 |
| :--- | :--- | :--- | :--- |
| **1. 厨房 VLA** | 实木操作台、砧板、胡萝卜、番茄、青椒、马克杯、金属勺、陶瓷碗 | 5/6/7-DOF + 夹爪 + 腕部相机 | 家居桌面抓取与放置 VLA 数据采集 |
| **2. 办公室 VLA** | 桦木办公桌、桌垫、笔记本电脑、咖啡杯、软木杯垫、无线鼠标、签字笔、笔记本 | 5/6/7-DOF + 夹爪 + 腕部相机 | 办公桌面整理 VLA 数据采集 |
| **3. 工厂产线 VLA** | 不锈钢工位、传送带、金属齿轮、黄铜轴销、电池模组、PCB 板、CNC 治具 | 5/6/7-DOF + 夹爪 + 腕部相机 | 工业件抓取分拣与装配 VLA 数据采集 |
| **4. 五指灵巧手** | 实验台、番茄、马克杯、齿轮、陶瓷碗 | 5/6/7-DOF + 16 自由度五指仿生手 | 21 关键点实时映射单指屈伸与包络抓取 |
| **5. 双臂协同** | 双臂工位、协同抬升长杆、分拣工件与双色收纳盒 | 左右双 5/6/7-DOF 臂 | 左右手独立映射、双臂分拣与协同抬杆 |
| **6. 机械臂跳舞** | 舞台光效、律动光环、霓虹尾迹、可选节拍伴奏 | 双臂 + 发光棒末端 | 手势挥动驱动的双臂律动表演 |
| **7. 摆数字 0–9** | 玻璃网格光板 + 目标数字参考虚线 | 左臂五指灵巧手 + 右臂画笔 | 0–9 手势摆姿同步 + 抬笔/落笔多笔画标准数字书写 |

---

## 系统架构与信号流

```mermaid
flowchart LR
    A["摄像头双手21点 / 鼠标 / 自动演示"] --> B["左右手判别与手势重定向<br/>(捏合、16-DOF五指、0-9数字)"]
    B --> C["One-Euro 自适应滤波<br/>+ 自适应/手动抓取倾角"]
    C --> D["解析 5 / 6 / 7-DOF 逆运动学<br/>(7-DOF Rodrigues 零空间自转)"]
    D --> E["Three.js 真实桌面仿真工作室<br/>(厨房 / 办公室 / 工厂 / 双臂)"]
    E --> F["固定频率 VLA 录制器 (5-100 Hz)<br/>固定外相机 + 腕部手眼相机双视角"]
    F --> G["多格式导出<br/>(LeRobot v2.1 ZIP / NumPy NPZ / JSONL / CSV)"]
    G --> H["自定义本地目录写入<br/>或浏览器自动下载"]
```

---

## VLA 数据集格式与 Python 加载

仓库内置检查与加载模块 [`scripts/load_vla_dataset.py`](./scripts/load_vla_dataset.py)，支持命令行一键校验或直接在 PyTorch 训练脚本中导入：

```bash
python scripts/load_vla_dataset.py path/to/webhand_kitchen-vla_7dof_50hz_episode_000001.zip
python scripts/load_vla_dataset.py path/to/webhand_kitchen-vla_7dof_50hz_episode_000001.npz
```

```python
from scripts.load_vla_dataset import load_lerobot_zip_episode

ep = load_lerobot_zip_episode("webhand_kitchen-vla_7dof_50hz_episode_000001.zip")
print("任务指令:", ep["language_instruction"])
print("状态张量:", ep["observation.state"].shape)   # 7-DOF 单臂为 (T, 22)
print("增量动作:", ep["action_delta"].shape)        # OpenVLA/Octo 标准 (T, 7)
print("双视角图像帧:", len(ep["images_exterior"]), len(ep["images_wrist"]))
```

---

## 快捷操作与直达链接

* **URL 参数直达**：支持 `?scene=factory-vla&dof=7`、`?scene=office-vla`、`?scene=digit-studio&digit=4` 等参数直接分享指定场景与自由度。
* **快捷键**：`1`–`7` 切换 7 个场景 · `0`–`9` 在摆数字场景下直接书写指定数字 · `R` 重新校准工作空间中心 · `Space` 鼠标模式下按住抓取。

## 本地运行与开源协议

需要 Node.js 20+：

```bash
git clone https://github.com/wu-make/webhand-teleop.git
cd webhand-teleop
npm install
npm run dev
```

基于 [MIT License](./LICENSE) 开源，欢迎用于具身智能科研、课程实验与二次开发。
