# WebHand Teleop　/　V6

**[挑战厅](https://wu-make.github.io/webhand-teleop/?lang=zh&mode=play)　·　[遥操作](https://wu-make.github.io/webhand-teleop/?lang=zh&mode=control)　·　[采集工作室](https://wu-make.github.io/webhand-teleop/?lang=zh&mode=research&scene=bimanual-coop&dof=7)**　 / 　[English](README.md)

先试一局。点金星，移到粉色奖池，再点一下。等它落稳，你就拿到了第一笔 300 分。

[![六轴夹爪对准金星，右侧是八个可玩关卡](docs/arcade-zh.jpg)](https://wu-make.github.io/webhand-teleop/?lang=zh&scene=claw-arcade)

同一台机械臂还有两种玩法。在遥操作里，你能控制腕部、肘部和单个关节。在工作室里，你能回到夹爪闭合的那一帧，看看机器人看见了什么。

浏览器需要支持 WebGL 2。鼠标和触屏都能玩，摄像头可选。

## 八个一分钟挑战

| 关卡 | 第一局可以这样玩 |
| --- | --- |
| [星际抓娃娃](https://wu-make.github.io/webhand-teleop/?lang=zh&scene=claw-arcade) | 金星 300 分，扭蛋 100 分，放到粉色奖池里。 |
| [方块高塔](https://wu-make.github.io/webhand-teleop/?lang=zh&scene=tower) | 先放稳底座，再点方块顶面。稳定三层能拿 600 分。 |
| [彩色速递](https://wu-make.github.io/webhand-teleop/?lang=zh&scene=sort) | 抓取传送带上的货物，按颜色分拣。错放扣 25 分。 |
| [空中接棒](https://wu-make.github.io/webhand-teleop/?lang=zh&scene=relay) | 左臂拿起接力棒，经过黄环，等右臂接稳再放。 |
| [精密对位](https://wu-make.github.io/webhand-teleop/?lang=zh&scene=precision) | 彩柱和靶心要同色，越接近圆心加分越多。 |
| [星际厨房](https://wu-make.github.io/webhand-teleop/?lang=zh&scene=chef) | 按番茄、胡萝卜、青椒的顺序上菜。早放的食材要重新拿起。 |
| [引力实验室](https://wu-make.github.io/webhand-teleop/?lang=zh&scene=gravity) | 预判轨道，收集左侧五颗绕行的小行星。 |
| [双臂工厂](https://wu-make.github.io/webhand-teleop/?lang=zh&scene=factory) | 左臂从传送带取货，空中交接，右臂送到同色货台。 |

先练习，再点 **开始挑战**。在 6.5 秒内接连交付可以累积连击。清场即结算，也可以提前结束。点击结算页的 **下载轨迹成绩卡**，卡片里的二维码能带朋友进入相同布局。分享链接记录关卡、种子、自由度、输入方式、物理模式、速度和目标分数。摄像头需要玩家主动开启。个人最佳和轨迹只保存在本机浏览器。相同种子保证初始布局，物理过程仍取决于实际操作和仿真步进。

## 亲手操控

[![七轴机械臂与遥操作控制面板](docs/control-zh.jpg)](https://wu-make.github.io/webhand-teleop/?lang=zh&mode=control&scene=office-vla&dof=7)

- **鼠标**　移动控制水平和高度，滚轮或深度滑块调前后，按住空格抓取。挑战厅采用点一下抓、再点一下放的方式。
- **摄像头**　一次只伸一只手做 10 秒校准。左右上下移动、靠近远离、张开再捏合。换手后可单独再校准。按 R 重设中心，按住 Shift 调整站位。
- **精调**　单臂模式下可锁定深度。开启双手控制后用右手移动，左手调深度和旋转，左手捏合将移动量降到四分之一。可选的左手张掌悬停需保持 350 ms，双手可见时收拢左手恢复。
- **七轴**　试着固定夹爪位置，分别拖动倾角、滚转和肘部滑块。严格抓取要求对准后闭合。手动关节和严格模式带桌面及部分连杆间距检查。

还可以试试[灵巧手](https://wu-make.github.io/webhand-teleop/?lang=zh&scene=dexterous-hand)、[双臂抬杆](https://wu-make.github.io/webhand-teleop/?lang=zh&mode=control&scene=bimanual-coop)、[空中写字](https://wu-make.github.io/webhand-teleop/?lang=zh&scene=digit-studio&digit=8)、[钢琴](https://wu-make.github.io/webhand-teleop/?lang=zh&scene=piano-stage)和[律动舞台](https://wu-make.github.io/webhand-teleop/?lang=zh&scene=gesture-dance)。

单目深度由掌心投影估算。Rapier 用近似碰撞体模拟自由物体，抓住的物体跟随夹持约束。模型用于教学和仿真，无法据此判断真机的碰撞风险或夹持力。

## 从示范到数据集

[![七轴双臂正在协同抬杆，工作室右侧显示录制配置](docs/studio-zh.jpg)](https://wu-make.github.io/webhand-teleop/?lang=zh&mode=research&scene=bimanual-coop&dof=7)

1. 在工作室选择场景和输入方式。自动演示适合检查采集流程，文件中会明确标为 demo。
2. 先用 30 Hz 状态和 15 Hz 图像录一段。点 **QC**，拖动时间轴核对目标偏差、奖励和相机画面。点 ▶ 回放。
3. 下载 **WebHand V6 ZIP**。单独导出的 NPZ、CSV 和 JSONL 不含图片文件。混合配置会分组打包，先解开外层 ZIP。
4. 长录制可在支持目录写入的浏览器中选择本地目录并开启自动分卷。已写盘的分卷可以保留，未写盘的队列仍可能在关闭页面后丢失。

摄像头模式会保存手势状态和置信度。原始手部关键点默认关闭，可按需勾选。仿真以 100 Hz 推进，摄像头和仿真图像各有采样时钟。详见[数据约定与校验](docs/datasets.md)。

### 转换和训练

建议使用 Python 3.11 独立环境。将 demo.zip 换成录制文件，输出路径需要尚未存在。

```bash
python -m pip install -r scripts/requirements-v5.txt
python scripts/dataset_v6.py check demo.zip
python scripts/dataset_v6.py lerobot demo.zip --out local-dataset
python scripts/dataset_v6.py hdf5 demo.zip --out demo.h5
python scripts/dataset_v6.py zarr demo.zip --out demo.zarr
python scripts/dataset_v6.py train demo.zip --out policy.pt
```

[更多导出方式](docs/datasets.md#additional-exports)包括低维 robomimic HDF5、RLDS TFRecord 和 ROS 2 MCAP。训练示例用当前状态预测下一条指令，只验证数据链路。参考[复现测试和限制](docs/verification.md)。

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
