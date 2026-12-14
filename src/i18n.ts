import type { Language, SceneId } from './types';

export interface SceneMeta {
  id: SceneId;
  name: Record<Language, string>;
  shortName: Record<Language, string>;
  description: Record<Language, string>;
  defaultInstruction: Record<Language, string>;
  embodimentPrefix: string;
  tip: Record<Language, string>;
  vlaReady: boolean;
  defaultPip: boolean;
}

export const SCENES: SceneMeta[] = [
  ...(
    [
      [
        'precision',
        '精密对位',
        'Pinpoint',
        '将三根彩柱放进同色靶心，越靠中心分数越高。',
        'Land each pin in its matching target. Aim for the bullseye.',
      ],
      [
        'chef',
        '星际厨房',
        'Orbit Diner',
        '按订单把食材依次送入白碗，顺序错了就重新拿起。',
        'Serve the ingredients in ticket order. Pick up an early delivery to try again.',
      ],
      [
        'gravity',
        '引力实验室',
        'Gravity Lab',
        '捕捉漂浮的行星，轻放到青色回收区。',
        'Catch the drifting planets and return them to the mint dock.',
      ],
      [
        'factory',
        '双臂工厂',
        'Factory Rush',
        '在光环处交接移动的货物，右臂按颜色分拣。',
        'Pass moving cargo at the hoop. Use the right arm to match each dock.',
      ],
      [
        'tower',
        '方块高塔',
        'Stack attack',
        '在薄荷色垫子上叠方块。每层稳定后得分。',
        'Stack cubes on the mint pad. Let each layer settle.',
      ],
      [
        'sort',
        '彩色速递',
        'Color rush',
        '把传送带上的货物放到同色托盘。',
        'Catch the moving parcels and match each color to its tray.',
      ],
      [
        'relay',
        '空中接棒',
        'Air relay',
        '左臂抓起，空中交给右臂，再放进粉色托盘。',
        'Lift with the left arm. Pass in midair and land on the pink pad.',
      ],
    ] as const
  ).map(([id, zh, en, tip, help]) => ({
    id,
    name: { zh, en },
    shortName: { zh, en },
    tip: { zh: tip, en: help },
    description: { zh: tip, en: help },
    defaultInstruction: { zh: help, en: help },
    embodimentPrefix: id + '_gripper',
    vlaReady: true,
    defaultPip: false,
  })),
  {
    id: 'kitchen-vla',
    name: { zh: '厨房桌面操作 (VLA)', en: 'Kitchen Tabletop (VLA)' },
    shortName: { zh: '厨房 VLA', en: 'Kitchen' },
    description: {
      zh: '自然光木纹厨房操作台：包含胡萝卜、番茄、青椒、马克杯、不锈钢勺、陶瓷碗，以及可拉开抽屉和按压式电源开关（铰链交互物体）。',
      en: 'Daylight kitchen countertop with vegetables, mug, spoon, bowl, plus an articulated pull-out drawer and tactile power button.',
    },
    defaultInstruction: {
      zh: 'pick up the carrot from the cutting board, place it in the white bowl, and press the kitchen button',
      en: 'pick up the carrot from the cutting board, place it in the white bowl, and press the kitchen button',
    },
    embodimentPrefix: 'kitchen_gripper',
    tip: {
      zh: '厨房 VLA · 抓右后方银色拉手可拉开抽屉，轻按顶部圆钮切换电源 · 支持域随机化与双视角录制',
      en: 'Kitchen VLA · Pull silver handle to slide drawer open, tap top button to toggle power · Dual RGB + Randomize',
    },
    vlaReady: true,
    defaultPip: true,
  },
  {
    id: 'office-vla',
    name: { zh: '办公桌面整理 (VLA)', en: 'Office Desk Tidy (VLA)' },
    shortName: { zh: '办公室 VLA', en: 'Office' },
    description: {
      zh: '明亮实木办公桌：包含笔记本电脑、咖啡杯与软木杯垫、无线鼠标、签字笔、笔记本与收纳盒。',
      en: 'Bright office desk with laptop, coffee mug, cork coaster, wireless mouse, pen, notebook, and organizer tray.',
    },
    defaultInstruction: {
      zh: 'pick up the ceramic coffee mug and place it neatly onto the cork coaster',
      en: 'pick up the ceramic coffee mug and place it neatly onto the cork coaster',
    },
    embodimentPrefix: 'office_gripper',
    tip: {
      zh: '办公整理 VLA · 支持 5/6/7-DOF 自由切换、倾斜抓取与左下角腕部手眼相机辅助对准',
      en: 'Office VLA · Switch 5/6/7-DOF, tilted grasping, and live Wrist Cam PiP alignment',
    },
    vlaReady: true,
    defaultPip: true,
  },
  {
    id: 'factory-vla',
    name: { zh: '工业产线装配 (VLA)', en: 'Factory Assembly (VLA)' },
    shortName: { zh: '工厂产线 VLA', en: 'Factory' },
    description: {
      zh: '工业不锈钢装配工位：传送带、10 齿钢齿轮、黄铜轴销、电池模组、PCB 板与 CNC 装配治具。',
      en: 'Industrial assembly bench with conveyor, 10-tooth steel gear, brass shaft, battery pack, PCB, and CNC fixture.',
    },
    defaultInstruction: {
      zh: 'pick up the machined steel gear from the conveyor and place it on the aluminum assembly fixture',
      en: 'pick up the machined steel gear from the conveyor and place it on the aluminum assembly fixture',
    },
    embodimentPrefix: 'factory_gripper',
    tip: {
      zh: '工业产线 VLA · 从传送带抓取齿轮/PCB/电池模组至 CNC 治具 · 可一键随机化来料位置',
      en: 'Factory VLA · Pick gears, PCB, or battery modules to CNC fixture · Click Randomize for new poses',
    },
    vlaReady: true,
    defaultPip: true,
  },
  {
    id: 'dexterous-hand',
    name: { zh: '五指灵巧手操作', en: '5-Finger Dexterous Hand' },
    shortName: { zh: '五指灵巧手', en: 'Dexterous' },
    description: {
      zh: '16 自由度五指仿生灵巧手实时映射 21 个手部关键点，支持单指屈伸与包络抓取。',
      en: '16-DOF 5-finger articulated robotic hand retargeted from 21 hand landmarks in real time.',
    },
    defaultInstruction: {
      zh: 'grasp the tomato with the five-finger dexterous hand and place it in the ceramic bowl',
      en: 'grasp the tomato with the five-finger dexterous hand and place it in the ceramic bowl',
    },
    embodimentPrefix: 'dexterous_hand_16dof',
    tip: {
      zh: '五指灵巧手 · 伸展/弯曲任意手指实时同步 · 握拳包络抓取番茄、杯子与齿轮',
      en: 'Dexterous Hand · Curl individual fingers live · Close fist to wrap-grasp tomato, mug, and gear',
    },
    vlaReady: true,
    defaultPip: false,
  },
  {
    id: 'bimanual-coop',
    name: { zh: '双臂协同操作', en: 'Bimanual Dual-Arm' },
    shortName: { zh: '双臂协同', en: 'Bimanual' },
    description: {
      zh: '同时识别左右手并独立映射至左右双机械臂，支持双臂分拣与协同抬升长杆。',
      en: 'Simultaneous Left/Right hand detection mapped independently to dual 5/6/7-DOF arms.',
    },
    defaultInstruction: {
      zh: 'coordinate left and right arms to lift the collaborative payload bar smoothly',
      en: 'coordinate left and right arms to lift the collaborative payload bar smoothly',
    },
    embodimentPrefix: 'dual_bimanual_gripper',
    tip: {
      zh: '双臂协同 · 同时伸出左右手分别控左/右臂 · 鼠标模式可切左臂/右臂/双臂联动',
      en: 'Bimanual · Show both hands for L/R independent control · Mouse mode supports L/R/Sync',
    },
    vlaReady: true,
    defaultPip: false,
  },
  {
    id: 'claw-arcade',
    name: { zh: '隔空夹娃娃盲盒机', en: 'Claw Machine Arcade' },
    shortName: { zh: '夹娃娃机', en: 'Claw Arcade' },
    description: {
      zh: '60 秒限时盲盒抓取挑战：用隔空手势将扭蛋（+100分）与金星奖杯（+300分）投入粉色出货口，根据得分评定 S/A/B 等级！',
      en: '60s arcade challenge: teleoperate the claw to drop Gachapon capsules (+100) and the Golden Trophy (+300) into the chute with score-based S/A/B grades.',
    },
    defaultInstruction: {
      zh: 'grasp the golden trophy and blind-box capsules and drop them into the prize chute',
      en: 'grasp the golden trophy and blind-box capsules and drop them into the prize chute',
    },
    embodimentPrefix: 'arcade_claw',
    tip: {
      zh: '60 秒夹娃娃挑战 · 扭蛋 +100 分，金星奖杯 +300 分 · 看左下角腕部相机对准更稳！',
      en: '60s Claw Challenge · Capsule +100, Golden Trophy +300 · Use Wrist Cam PiP to line up drops!',
    },
    vlaReady: true,
    defaultPip: true,
  },
  {
    id: 'piano-stage',
    name: { zh: '3D 隔空钢琴舞台', en: '3D Air-Piano Stage' },
    shortName: { zh: '隔空弹钢琴', en: '3D Piano' },
    description: {
      zh: '双机械臂 8 键发光音乐舞台（C4–C5）：左右手下压敲击发光琴键实时合成复音钢琴旋律，支持点击下方琴键试音。',
      en: 'Dual-arm 8-key glowing keyboard (C4–C5): strike keys in mid-air with WebAudio polyphonic synthesis.',
    },
    defaultInstruction: {
      zh: 'play a rhythmic melody across the 8 glowing piano keys using dual robotic arms',
      en: 'play a rhythmic melody across the 8 glowing piano keys using dual robotic arms',
    },
    embodimentPrefix: 'dual_piano_arms',
    tip: {
      zh: '3D 隔空弹钢琴 · 点击界面任意键开启音频 · 双手移动并下压即可敲击发光琴键演奏',
      en: '3D Air-Piano · Click any key button to unlock WebAudio · Lower hands onto keys to play live notes',
    },
    vlaReady: false,
    defaultPip: false,
  },
  {
    id: 'gesture-dance',
    name: { zh: '手势律动起舞', en: 'Gesture Choreography' },
    shortName: { zh: '机械臂跳舞', en: 'Dance' },
    description: {
      zh: '双臂霓虹光轨律动表演，可开启内置节拍伴奏。',
      en: 'Dual-arm expressive light-trail choreography with optional synth beat.',
    },
    defaultInstruction: {
      zh: 'perform synchronized dual-arm rhythmic choreography following human hand waves',
      en: 'perform synchronized dual-arm rhythmic choreography following human hand waves',
    },
    embodimentPrefix: 'dual_choreography',
    tip: {
      zh: '律动起舞 · 挥动双手绘制光轨 · 可开启下方节拍伴奏与右上角「录屏」分享短视频',
      en: 'Choreography · Wave hands to paint neon trails · Toggle Synth Beat or click Record Video',
    },
    vlaReady: false,
    defaultPip: false,
  },
  {
    id: 'digit-studio',
    name: { zh: '摆数字 & 空中写字', en: 'Digit Pose & Air-Write' },
    shortName: { zh: '摆数字 0-9', en: 'Digits 0-9' },
    description: {
      zh: '0–9 手势数字识别：左臂灵巧手同步摆出数字，右臂画笔采用抬笔/落笔多笔画精准书写。',
      en: '0–9 digit recognition: left dexterous hand poses finger count while right pen-arm writes clean multi-stroke numerals.',
    },
    defaultInstruction: {
      zh: 'mirror human hand digit pose and write the recognized numeric digit 0-9 on the board',
      en: 'mirror human hand digit pose and write the recognized numeric digit 0-9 on the board',
    },
    embodimentPrefix: 'dual_dexterous_pen',
    tip: {
      zh: '摆数字 0-9 · 比出数字自动同步摆姿并多笔画书写 · 点击下方 0-9 按钮即时切换演示',
      en: 'Digits 0–9 · Show hand digits to mirror pose and draw clean numerals · Click 0–9 buttons below',
    },
    vlaReady: false,
    defaultPip: false,
  },
];

export const TEXT = {
  appSubtitle: {
    zh: '5/6/7-DOF 3D 机械臂隔空遥操作 · VLA 双视角采数 · WebSocket 硬件桥接',
    en: '5/6/7-DOF Hand-Gesture Teleop · Dual-Cam VLA Studio · WebSocket Sim/ROS Bridge',
  },
  controlMode: { zh: '控制模式与机械臂配置', en: 'Control & Robot Config' },
  modeWebcam: { zh: '摄像头手势', en: 'Webcam Hand' },
  modeMouse: { zh: '鼠标遥操作', en: 'Mouse Teleop' },
  modeDemo: { zh: '自动演示', en: 'Auto Demo' },
  armDofLabel: { zh: '机械臂自由度', en: 'Arm DOF' },
  graspAngleLabel: { zh: '抓取倾角策略', en: 'Grasp Pitch' },
  pitchAuto: { zh: '自适应前倾', en: 'Auto Reach' },
  pitchManual: { zh: '手动倾角', en: 'Manual Tilt' },
  pitchSlider: { zh: '末端俯仰角 (90°平抓~180°顶抓)', en: 'Tool Pitch (90° Side ~ 180° Top)' },
  startCamera: { zh: '开启摄像头', en: 'Start Camera' },
  stopCamera: { zh: '关闭摄像头', en: 'Stop Camera' },
  recenter: { zh: '居中 (R)', en: 'Center (R)' },
  clutch: { zh: '离合锁定 (Shift)', en: 'Clutch (Shift)' },
  resetScene: { zh: '重置', en: 'Reset' },
  randomize: { zh: '域随机化', en: 'Randomize' },
  wristPip: { zh: '腕部视角', en: 'Wrist PiP' },
  perfMode: { zh: '极速画质', en: 'Fast GPU' },
  sfxToggle: { zh: '音效', en: 'SFX' },
  recordVideo: { zh: '录屏', en: 'Video' },
  stopVideo: { zh: '停止录屏', en: 'Stop Vid' },
  cameraSelect: { zh: '摄像头设备', en: 'Camera Device' },
  rgbRateLabel: { zh: '图像帧率', en: 'RGB Rate' },
  onboardingText: {
    zh: '快速上手：1. 点击右上角「开启摄像头」 → 2. 手悬停镜头前按 R 居中 → 3. 看到工件亮绿环时捏合手指即可抓取！',
    en: 'Quick Start: 1. Click "Start Camera" → 2. Hold hand centered & press R → 3. Pinch when the green target-lock ring lights up!',
  },
  mirrorCam: { zh: '镜像画面', en: 'Mirror Feed' },
  smoothing: { zh: '平滑滤波 (One-Euro)', en: 'One-Euro Filter' },
  sensitivity: { zh: '工作空间灵敏度', en: 'Workspace Gain' },
  vlaRecording: { zh: 'VLA 批量采数与回放', en: 'VLA Dataset Queue & Replay' },
  taskInstruction: { zh: '任务语言指令 (Language Prompt)', en: 'Task Instruction (VLA Prompt)' },
  sampleRate: { zh: '采样频率 (Hz)', en: 'Sampling Rate (Hz)' },
  exportFormat: { zh: '单条格式', en: 'Single Format' },
  saveLocation: { zh: '保存目录', en: 'Save Location' },
  pickFolder: { zh: '选择本地文件夹', en: 'Choose Folder' },
  folderDefault: { zh: '浏览器默认下载', en: 'Browser Download' },
  includeRgb: { zh: '双视角 RGB (固定外相机 + 腕部相机)', en: 'Dual-View RGB (Exterior + Wrist Cam)' },
  autoRandomize: { zh: '每次开始新 Episode 自动域随机化', en: 'Auto Domain-Randomize per Episode' },
  startRec: { zh: '录制新 Episode', en: 'Record Episode' },
  stopRec: { zh: '停止并入队', en: 'Stop & Queue' },
  exportSingle: { zh: '导出最新', en: 'Save Latest' },
  exportBatch: { zh: '打包整套数据集', en: 'Export All' },
  wsBridgeTitle: { zh: 'WebSocket 实时桥接 (MuJoCo/ROS2)', en: 'WebSocket Bridge (MuJoCo/ROS2)' },
  wsConnect: { zh: '连接', en: 'Connect' },
  wsDisconnect: { zh: '断开', en: 'Disconnect' },
  telemetry: { zh: '实时运动学遥测', en: 'Live Kinematics Telemetry' },
  viewFront: { zh: '正面', en: 'Front' },
  viewTop: { zh: '俯视', en: 'Top' },
  viewIso: { zh: '等轴', en: 'Iso' },
  viewSide: { zh: '侧面', en: 'Side' },
  beatAudio: { zh: '节拍伴奏', en: 'Synth Beat' },
  clearInk: { zh: '清空笔迹', en: 'Clear Trails' },
  graspBtn: { zh: '按住抓取 (Space)', en: 'Hold Grasp (Space)' },
} as const;

export function t(key: keyof typeof TEXT, lang: Language): string {
  return TEXT[key][lang];
}
