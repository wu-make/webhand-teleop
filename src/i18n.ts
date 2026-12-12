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
}

export const SCENES: SceneMeta[] = [
  {
    id: 'kitchen-vla',
    name: { zh: '厨房桌面操作 (VLA)', en: 'Kitchen Tabletop (VLA)' },
    shortName: { zh: '厨房 VLA', en: 'Kitchen' },
    description: {
      zh: '自然光木纹厨房操作台：包含胡萝卜、番茄、青椒、马克杯、不锈钢勺、砧板与陶瓷碗，支持大前伸倾斜抓取与双视角 VLA 数据采集。',
      en: 'Daylight kitchen countertop with carrot, tomato, green pepper, ceramic mug, metal spoon, cutting board, and target bowl for realistic VLA data collection.',
    },
    defaultInstruction: {
      zh: 'pick up the carrot from the cutting board and place it into the white ceramic bowl',
      en: 'pick up the carrot from the cutting board and place it into the white ceramic bowl',
    },
    embodimentPrefix: 'kitchen_gripper',
    tip: {
      zh: '真实厨房 VLA 场景 · 自适应倾斜抓取增大前伸距离 · 支持外相机+腕部相机双视角录制',
      en: 'Kitchen VLA bench · Adaptive tilted grasping extends forward reach · Dual Exterior + Wrist RGB capture',
    },
    vlaReady: true,
  },
  {
    id: 'office-vla',
    name: { zh: '办公桌面整理 (VLA)', en: 'Office Desk Tidy (VLA)' },
    shortName: { zh: '办公室 VLA', en: 'Office' },
    description: {
      zh: '明亮实木办公桌：包含笔记本电脑、咖啡杯与软木杯垫、无线鼠标、签字笔、笔记本与桌面收纳盒，模拟日常桌面整理 VLA 任务。',
      en: 'Bright office desk with laptop, coffee mug, cork coaster, wireless mouse, pen, notebook, and desk organizer tray.',
    },
    defaultInstruction: {
      zh: 'pick up the ceramic coffee mug and place it neatly onto the cork coaster',
      en: 'pick up the ceramic coffee mug and place it neatly onto the cork coaster',
    },
    embodimentPrefix: 'office_gripper',
    tip: {
      zh: '办公整理 VLA 场景 · 可切换 5/6/7 自由度与倾斜角度抓取杯子、鼠标、笔和笔记本',
      en: 'Office VLA desk · Switch 5/6/7-DOF and grasp tilt to tidy mug, mouse, pen, and notebook',
    },
    vlaReady: true,
  },
  {
    id: 'factory-vla',
    name: { zh: '工业产线装配 (VLA)', en: 'Factory Assembly (VLA)' },
    shortName: { zh: '工厂产线 VLA', en: 'Factory' },
    description: {
      zh: '工业不锈钢装配工位：带传送带、金属齿轮、精密轴销、电池模组、PCB 板与 CNC 装配治具，面向工业抓取分拣 VLA 数据采集。',
      en: 'Industrial assembly bench with conveyor belt, steel gear, brass shaft, battery pack, PCB module, and CNC aluminum fixture.',
    },
    defaultInstruction: {
      zh: 'pick up the machined steel gear from the conveyor and place it on the aluminum assembly fixture',
      en: 'pick up the machined steel gear from the conveyor and place it on the aluminum assembly fixture',
    },
    embodimentPrefix: 'factory_gripper',
    tip: {
      zh: '工业产线 VLA 场景 · 从传送带抓取齿轮/PCB/电池模组并精准放置到 CNC 装配治具',
      en: 'Factory VLA cell · Pick gears, PCB, or battery modules from conveyor to CNC assembly fixture',
    },
    vlaReady: true,
  },
  {
    id: 'dexterous-hand',
    name: { zh: '五指灵巧手操作', en: '5-Finger Dexterous Hand' },
    shortName: { zh: '五指灵巧手', en: 'Dexterous' },
    description: {
      zh: '16 自由度五指仿生灵巧手实时映射 21 个手部关键点，支持单指屈伸、握拳包络抓取番茄、马克杯与工件。',
      en: '16-DOF 5-finger articulated robotic hand retargeted from 21 hand landmarks in real time for multi-finger wrap grasping.',
    },
    defaultInstruction: {
      zh: 'grasp the tomato with the five-finger dexterous hand and place it in the ceramic bowl',
      en: 'grasp the tomato with the five-finger dexterous hand and place it in the ceramic bowl',
    },
    embodimentPrefix: 'dexterous_hand_16dof',
    tip: {
      zh: '手势：伸展/弯曲任意手指实时同步 · 握拳包络抓取球体、蔬果与杯子',
      en: 'Gesture: Curl individual fingers live · Close fist to wrap-grasp tomato, mug, and blocks',
    },
    vlaReady: true,
  },
  {
    id: 'bimanual-coop',
    name: { zh: '双臂协同操作', en: 'Bimanual Dual-Arm' },
    shortName: { zh: '双臂协同', en: 'Bimanual' },
    description: {
      zh: '自动识别左手与右手并独立映射至左/右双机械臂（均支持 5/6/7 自由度），支持双臂分拣与协同抬升长杆工件。',
      en: 'Simultaneous Left/Right handedness detection mapped independently to dual 5/6/7-DOF arms for bimanual sorting and bar lifting.',
    },
    defaultInstruction: {
      zh: 'coordinate left and right arms to lift the collaborative payload bar smoothly',
      en: 'coordinate left and right arms to lift the collaborative payload bar smoothly',
    },
    embodimentPrefix: 'dual_bimanual_gripper',
    tip: {
      zh: '手势：同时伸出左右手分别控左/右臂 · 鼠标模式可切换左臂/右臂/双臂联动',
      en: 'Gesture: Show both hands for independent L/R control · Mouse mode supports L/R/Sync',
    },
    vlaReady: true,
  },
  {
    id: 'gesture-dance',
    name: { zh: '手势律动起舞', en: 'Gesture Choreography' },
    shortName: { zh: '机械臂跳舞', en: 'Dance' },
    description: {
      zh: '双臂舞台模式：手掌挥动速度、高度、张开度与旋转实时驱动机械臂律动轨迹、霓虹尾迹与节拍伴奏。',
      en: 'Dual-arm expressive stage mode: palm waves, height, openness, and roll drive choreography, glowing trails, and optional beat.',
    },
    defaultInstruction: {
      zh: 'perform synchronized dual-arm rhythmic choreography following human hand waves',
      en: 'perform synchronized dual-arm rhythmic choreography following human hand waves',
    },
    embodimentPrefix: 'dual_choreography',
    tip: {
      zh: '手势：挥动双手绘制光轨 · 张开/握拳调制律动 · 可开启节拍伴奏',
      en: 'Gesture: Wave hands to paint light trails · Open/close palm for rhythm · Optional beat',
    },
    vlaReady: false,
  },
  {
    id: 'digit-studio',
    name: { zh: '摆数字 & 空中写字', en: 'Digit Pose & Air-Write' },
    shortName: { zh: '摆数字 0-9', en: 'Digits 0-9' },
    description: {
      zh: '实时识别 0–9 手势数字：左臂五指灵巧手摆出数字手势，右臂画笔采用抬笔/落笔多笔画机制在光板上精准书写标准数字。',
      en: 'Real-time 0–9 digit gesture recognition: left dexterous hand mirrors finger pose while right pen-arm writes clean multi-stroke numerals with pen-up lifting.',
    },
    defaultInstruction: {
      zh: 'mirror human hand digit pose and write the recognized numeric digit 0-9 on the board',
      en: 'mirror human hand digit pose and write the recognized numeric digit 0-9 on the board',
    },
    embodimentPrefix: 'dual_dexterous_pen',
    tip: {
      zh: '手势：比出 0-9 自动摆姿并精准书写标准数字 · 点击下方 0-9 按钮即时切换演示',
      en: 'Gesture: Show digits 0–9 to mirror pose and draw clean numerals · Click 0–9 buttons below',
    },
    vlaReady: false,
  },
];

export const TEXT = {
  appTitle: { zh: 'WebHand-Teleop', en: 'WebHand-Teleop' },
  appSubtitle: {
    zh: '多自由度 3D 机械臂隔空遥操作与真实场景 VLA 数据采集平台',
    en: 'Multi-DOF 3D Hand-Gesture Teleoperation & Embodied VLA Dataset Studio',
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
  recenter: { zh: '居中校准', en: 'Recenter' },
  resetScene: { zh: '重置场景', en: 'Reset Scene' },
  mirrorCam: { zh: '镜像画面', en: 'Mirror Feed' },
  smoothing: { zh: '平滑滤波 (One-Euro)', en: 'One-Euro Filter' },
  sensitivity: { zh: '工作空间灵敏度', en: 'Workspace Gain' },
  vlaRecording: { zh: 'VLA 数据采集与导出', en: 'VLA Data Recording & Export' },
  taskInstruction: { zh: '任务语言指令 (Language Prompt)', en: 'Task Instruction (VLA Prompt)' },
  sampleRate: { zh: '采样频率 (Hz)', en: 'Sampling Rate (Hz)' },
  exportFormat: { zh: '导出格式', en: 'Export Format' },
  saveLocation: { zh: '保存目录', en: 'Save Location' },
  pickFolder: { zh: '选择本地文件夹', en: 'Choose Local Folder' },
  folderDefault: { zh: '浏览器默认下载 (可自定义)', en: 'Browser Download (Click to pick)' },
  includeRgb: { zh: '双视角 RGB 录制 (固定外相机 + 腕部手眼相机)', en: 'Dual-View RGB Capture (Fixed Exterior + Wrist Cam)' },
  startRec: { zh: '开始录制 Episode', en: 'Start Recording' },
  stopRec: { zh: '停止录制', en: 'Stop Recording' },
  exportEpisode: { zh: '保存数据文件', en: 'Save Episode' },
  telemetry: { zh: '实时运动学遥测', en: 'Live Kinematics Telemetry' },
  viewFront: { zh: '正面', en: 'Front' },
  viewTop: { zh: '俯视', en: 'Overhead' },
  viewIso: { zh: '等轴', en: 'Iso' },
  viewSide: { zh: '侧面', en: 'Side' },
  beatAudio: { zh: '节拍伴奏', en: 'Synth Beat' },
  clearInk: { zh: '清空笔迹', en: 'Clear Trails' },
  graspBtn: { zh: '按住抓取 (Space)', en: 'Hold Grasp (Space)' },
} as const;

export function t(key: keyof typeof TEXT, lang: Language): string {
  return TEXT[key][lang];
}
