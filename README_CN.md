# WebHand Teleop

**[玩一局](https://wu-make.github.io/webhand-teleop/?scene=claw-arcade&lang=zh) · [操控机械臂](https://wu-make.github.io/webhand-teleop/?mode=control&lang=zh) · [录一段双臂示范](https://wu-make.github.io/webhand-teleop/?mode=research&scene=bimanual-coop&dof=7&lang=zh)** &nbsp; / &nbsp; [English](README.md)

夹爪下面有一颗值 300 分的金星。点一下把它抓起来，移到右边的粉色奖池，再点一下松手。落稳才算数。

[![星际抓娃娃实机网页截图，金星就在五颗彩色扭蛋旁边](docs/arcade-zh.jpg)](https://wu-make.github.io/webhand-teleop/?scene=claw-arcade&lang=zh)

同一台机械臂有三种玩法。在挑战厅，点选物体就能抓取。切到遥操作，可以自己调手腕、肘部和每个关节。进入采集工作室，就能回头查看夹爪闭合那一刻，两只腕部相机各自拍到了什么。

浏览器需要支持 WebGL 2。鼠标和触屏都能玩，摄像头按需开启。

## 一分钟能做什么

| 关卡 | 试试这样玩 |
| --- | --- |
| [星际抓娃娃](https://wu-make.github.io/webhand-teleop/?scene=claw-arcade&lang=zh) | 先抓金星，再连续投放扭蛋。间隔够短可以拿连击加分。 |
| [方块高塔](https://wu-make.github.io/webhand-teleop/?scene=tower&lang=zh) | 第一块落在薄荷色垫子上。下一块瞄准它的顶面，稳定叠到三层就有 600 分。 |
| [彩色速递](https://wu-make.github.io/webhand-teleop/?scene=sort&lang=zh) | 方盒进粉色盘，圆柱进薄荷色盘。没抓住的货物会从传送带另一头回来。 |
| [空中接棒](https://wu-make.github.io/webhand-teleop/?scene=relay&lang=zh) | 左臂提起圆柱，移向黄环。等右臂接稳后，点击右侧托盘。 |

先在练习模式试手。点「开始挑战」才计时。分享链接带上关卡、初始布局种子、机械臂自由度和待超越的成绩。个人最佳成绩和轨迹留在当前浏览器。相同种子可以复用初始布局，物理仿真的过程仍会受操作影响。

## 亲手操控

打开[遥操作](https://wu-make.github.io/webhand-teleop/?mode=control&scene=kitchen-vla&lang=zh)。选择鼠标模式后，左右上下移动控制 X、Y，滚轮或 Z 滑块控制前后，按住空格抓取。挑战厅的两次点击操作有自动升降辅助。

打开摄像头后，点「校准手势范围」。用十秒钟上下左右移动、靠近和远离摄像头，最后张手、捏合。把手放在最舒服的位置按 **R** 居中。想挪一下胳膊时，按住 **Shift**，调整手的位置后再松开。单臂桌面场景还可以让左手负责深度和旋转，左手捏合时微调右手的平面位置。

可以试试[七轴肘部旋转](https://wu-make.github.io/webhand-teleop/?scene=office-vla&dof=7&mode=control&lang=zh)、[五指灵巧手](https://wu-make.github.io/webhand-teleop/?scene=dexterous-hand&lang=zh)、[工厂装配](https://wu-make.github.io/webhand-teleop/?scene=factory-vla&lang=zh)、[空中写字](https://wu-make.github.io/webhand-teleop/?scene=digit-studio&digit=8&lang=zh)、[双臂钢琴](https://wu-make.github.io/webhand-teleop/?scene=piano-stage&lang=zh)和[手势舞台](https://wu-make.github.io/webhand-teleop/?scene=gesture-dance&lang=zh)。四个挑战场景也能切到遥操作和采集工作室使用。

**仿真范围**　单目摄像头通过手掌表观大小估计深度。机械臂采用教学模型，Rapier 用近似碰撞体模拟自由物体，抓住后的物体由约束跟随夹爪。仿真成功无法证明真机抓取稳定、无碰撞或可以直接迁移。

## 从示范到数据集

[![七轴双臂协同抬起长杆，右侧可选采样率、相机、深度和分卷保存](docs/studio-zh.jpg)](https://wu-make.github.io/webhand-teleop/?mode=research&scene=bimanual-coop&dof=7&lang=zh)

1. 进入[采集工作室](https://wu-make.github.io/webhand-teleop/?mode=research&scene=bimanual-coop&dof=7&lang=zh)，选好输入方式和任务。自动演示产生的是脚本轨迹，数据里会标记来源。
2. 第一次建议用 30 Hz 状态、15 Hz 图像。录完一段先回放，查看实际频率和缺图数。如果缺图，先调低分辨率或图像频率。
3. 选择 **WebHand V5 ZIP** 保存。里面有图像、逐步 JSONL、NumPy 数组和元数据。单独导出 NPZ、CSV 或 JSONL 时不含图像文件。不同规格的示范会分组压成多个子包，使用前先解开最外层。

长时间采集可以在支持目录写入的浏览器里选好文件夹，开启分卷保存。刷新后，已经写完的 ZIP 仍在磁盘上。尚未写完的分卷和内存队列可能丢失。需要休息时点暂停，继续录制会新开一段。

### 跑通一次训练

建议使用独立的 Python 3.11 环境。把下面的 `demo.zip` 换成自己的录制文件，输出路径请使用新名字。

```bash
python -m pip install -r scripts/requirements-v5.txt
python scripts/dataset_v5.py check demo.zip
python scripts/dataset_v5.py lerobot demo.zip --out local-dataset
python scripts/dataset_v5.py hdf5 demo.zip --out demo.h5
python scripts/dataset_v5.py zarr demo.zip --out demo.zarr
python scripts/dataset_v5.py train demo.zip --out policy.pt
```

LeRobot 命令调用官方库写入 v3 数据集，并在本地重新加载。行为克隆示例用当前状态预测下一步关节指令，只报告训练误差。它不使用视觉和语言输入，也没有评估闭环任务成功率。

[数据字段、相机参数、缺帧处理与验证记录](docs/datasets.md)

## 在本地运行

使用 Node 22.12+ 或 Node 24。安装时会把 MediaPipe 运行文件复制到站点目录。摄像头需要 localhost 或 HTTPS。

```bash
git clone https://github.com/wu-make/webhand-teleop.git
cd webhand-teleop
npm ci
npm run dev
```

先在命令行使用的 Python 环境里装好 NumPy，再执行构建和测试。

```bash
npm run build
npm test
npm run test:soak
npx playwright install chromium
npm run test:browser
```

需要查看实时遥测时，运行 `python -m pip install websockets` 和 `python scripts/ws_bridge_receiver.py`，再从网页连接。[接收示例](scripts/ws_bridge_receiver.py)会在本机打印状态，可作为编写仿真适配器的起点，未包含真机驱动。

摄像头画面在本机处理，数据集保存仿真相机画面。[MediaPipe 声明](https://wu-make.github.io/webhand-teleop/licenses/mediapipe-notice.txt)介绍了 SDK 的使用指标。主动连接 WebSocket 后，遥测数据会发送到你指定的地址。

如果遇到抓不住或机械臂突然转向的情况，欢迎[提交问题](https://github.com/wu-make/webhand-teleop/issues)。附上关卡链接、操控方式和预期动作，一段能复现问题的两秒钟录屏就很有帮助。

[MIT 许可证](LICENSE) · [第三方声明](public/licenses/README.txt)
