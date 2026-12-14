# V6 verification · 验证记录

Run the commands in the [README](../README.md#run-locally). These measurements come from the WebHand simulation.

| Check | Conditions | Result |
| --- | --- | --- |
| Static tool centre | 36 poses × three arms × three tools | 324 poses under 1 mm |
| Horizontal tracking | 30 Hz synthetic input, 100 Hz servo, ±120 mm at 0.5 Hz, Y 220 mm, Z 240 mm | Balanced P95 23.1 mm on six and seven axes. The V5 seven-axis baseline was 156.4 mm. |
| Step to 90% | 100 mm lateral step with the position filter | Balanced 110 ms, Swift 70 ms |
| Palm rotation | Synthetic landmarks at 0°, 30°, 45°, 60°, 90° on 4:3, 16:9 and square frames | Under 1 mm apparent depth change |
| Segment soak | 360 segments, accelerated clock, generated buffers | 720,000 state samples and 216,000 buffers across two simulated hours |
| Browser | Playwright with Chrome and software WebGL | Six tests including 16 scenes, eight games, narrow screens, exports, review and camera startup |
| Recording | Scripted kitchen, 72 steps, three RGB views and exterior depth | No missing references. HDF5 and Zarr matched across 28 arrays. LeRobot v3 read first and last steps. |
| Additional readers | Same archive | 71 low-dimensional BC transitions, 72 RLDS steps, 144 ROS 2 MCAP messages |
| Negative tests | Corrupted input time, success label, interval and image timestamp | All four rejected by the checker |

The step and trajectory tests use known coordinates and exclude video capture, hand inference and display latency. The camera smoke test uses a synthetic stream. The soak test does not measure real-time JPEG encoding, disk writes or physical camera stability. No physical arm was connected.

![Episode review with time cursor, tracking error, reward and synchronized simulated cameras](qc.jpg)

## 测量范围

轨迹测试从合成坐标开始，包含位置滤波与仿真关节响应。相机曝光、手势推理、显示延迟和真实用户识别率需要另行测量。两小时为加速仿真时钟，使用生成的图像缓冲。浏览器使用模拟视频源检查摄像头启动。测试没有接入真实机械臂。
