import type { Language, SceneId } from './types';

export interface SceneMeta {
  id: SceneId;
  name: Record<Language, string>;
  shortName: Record<Language, string>;
  description: Record<Language, string>;
  defaultInstruction: Record<Language, string>;
  embodiment: string;
  tip: Record<Language, string>;
}

export const SCENES: SceneMeta[] = [
  {
    id: 'gripper-pick',
    name: { zh: '单臂夹爪抓取', en: 'Gripper Pick & Place' },
    shortName: { zh: '夹爪抓取', en: 'Gripper' },
    description: {
      zh: '6 自由度机械臂 + 平行夹爪。手掌移动控制末端位置，拇指与食指捏合控制夹爪开合，将工件放入目标托盘。',
      en: '6-DOF cobot with parallel jaw gripper. Move palm to position end-effector; pinch thumb and index finger to grasp and place blocks into the target tray.',
    },
    defaultInstruction: {
      zh: 'pick up the colored cubes and place them inside the green target tray',
      en: 'pick up the colored cubes and place them inside the green target tray',
    },
    embodiment: 'ur6_parallel_gripper',
    tip: {
      zh: '手势：移动手掌定位 · 拇指食指捏合抓取 · 鼠标模式移动光标定位 / 滚轮调深度 / 空格抓取',
      en: 'Gesture: Move palm to aim · Pinch thumb+index to grasp · Mouse mode: move cursor / wheel Z / hold Space to grasp',
    },
  },
  {
    id: 'dexterous-hand',
    name: { zh: '五指灵巧手操作', en: '5-Finger Dexterous Hand' },
    shortName: { zh: '五指灵巧手', en: 'Dexterous' },
    description: {
      zh: '16 自由度五指仿生灵巧手实时映射 21 个手部关键点，支持单指屈伸、握拳包络抓取与精细捏取。',
      en: '16-DOF 5-finger articulated robotic hand retargeted from 21 hand landmarks in real time. Supports individual finger curling, power grasp, and precision pinch.',
    },
    defaultInstruction: {
      zh: 'grasp the target sphere with the five-finger dexterous hand and lift it above the stand',
      en: 'grasp the target sphere with the five-finger dexterous hand and lift it above the stand',
    },
    embodiment: 'ur6_dexterous_hand_16dof',
    tip: {
      zh: '手势：伸展/弯曲任意手指实时同步 · 握拳包络抓取球体与瓶子',
      en: 'Gesture: Curl individual fingers in real time · Close fist to wrap-grasp spheres and cylinders',
    },
  },
  {
    id: 'bimanual-coop',
    name: { zh: '双臂协同操作', en: 'Bimanual Dual-Arm' },
    shortName: { zh: '双臂协同', en: 'Bimanual' },
    description: {
      zh: '自动识别左手与右手并独立映射至左/右双机械臂，支持双臂分拣、交接与协同抬升长杆工件。',
      en: 'Simultaneous Left/Right handedness detection mapped to dual 6-DOF arms for bimanual sorting, handover, and collaborative bar lifting.',
    },
    defaultInstruction: {
      zh: 'coordinate left and right arms to sort blocks and lift the collaborative payload bar',
      en: 'coordinate left and right arms to sort blocks and lift the collaborative payload bar',
    },
    embodiment: 'dual_ur6_bimanual_gripper',
    tip: {
      zh: '手势：同时伸出左右手分别控左/右臂 · 鼠标模式按 Q/E 切换左右臂或协同联动',
      en: 'Gesture: Show both hands for independent L/R arm control · Mouse mode: toggle L/R/Sync',
    },
  },
  {
    id: 'gesture-dance',
    name: { zh: '手势律动起舞', en: 'Gesture Choreography' },
    shortName: { zh: '机械臂跳舞', en: 'Dance' },
    description: {
      zh: '双臂舞台模式：手掌挥动速度、高度、张开度与旋转实时驱动机械臂律动轨迹、霓虹尾迹与节拍律动。',
      en: 'Dual-arm expressive stage mode: palm wave velocity, elevation, spread, and wrist roll drive fluid choreography, glowing trails, and optional synth beat.',
    },
    defaultInstruction: {
      zh: 'perform synchronized dual-arm rhythmic choreography following human hand waves',
      en: 'perform synchronized dual-arm rhythmic choreography following human hand waves',
    },
    embodiment: 'dual_ur6_choreography',
    tip: {
      zh: '手势：挥动双手绘制光轨 · 张开/握拳切换波浪律动 · 可开启节拍伴奏',
      en: 'Gesture: Wave hands to paint light trails · Open/close palm for wave modulation · Optional audio beat',
    },
  },
  {
    id: 'digit-studio',
    name: { zh: '摆数字 & 空中写字', en: 'Digit Pose & Air-Write' },
    shortName: { zh: '摆数字/写字', en: 'Digits 0-9' },
    description: {
      zh: '实时识别 0–9 手势数字：左侧五指灵巧手同步摆出数字手势，右侧机械臂末端画笔在空间中书写对应发光数字。',
      en: 'Real-time 0–9 digit gesture recognition: dexterous hand mirrors exact finger count while the pen-arm traces glowing 3D digits in space (or air-write directly).',
    },
    defaultInstruction: {
      zh: 'mirror human hand digit pose and trace the recognized numeric glyph in 3D space',
      en: 'mirror human hand digit pose and trace the recognized numeric glyph in 3D space',
    },
    embodiment: 'dual_dexterous_and_pen_arm',
    tip: {
      zh: '手势：比出 0-9 数字自动同步摆姿并空中书写 · 也可点击下方 0-9 按钮直接演示',
      en: 'Gesture: Show digits 0–9 to mirror pose and draw · Or click 0–9 preset buttons below',
    },
  },
];

export const TEXT = {
  appTitle: { zh: 'WebHand-Teleop', en: 'WebHand-Teleop' },
  appSubtitle: {
    zh: '3D 机械臂隔空手势遥操作与 VLA 数据采集平台',
    en: '3D Hand-Gesture Robot Teleoperation & VLA Dataset Studio',
  },
  controlMode: { zh: '控制模式', en: 'Control Source' },
  modeWebcam: { zh: '摄像头手势', en: 'Webcam Hand' },
  modeMouse: { zh: '鼠标遥操作', en: 'Mouse Teleop' },
  modeDemo: { zh: '自动演示', en: 'Auto Demo' },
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
  folderDefault: { zh: '浏览器默认下载 (可自定义)', en: 'Browser Download (Click to pick folder)' },
  includeRgb: { zh: '同步录制 3D 相机 RGB 图像帧', en: 'Capture 3D RGB Observation Frames' },
  startRec: { zh: '开始录制 Episode', en: 'Start Recording' },
  stopRec: { zh: '停止录制', en: 'Stop Recording' },
  exportEpisode: { zh: '保存数据文件', en: 'Save Episode' },
  clearRec: { zh: '清空缓存', en: 'Clear' },
  telemetry: { zh: '实时运动学遥测', en: 'Live Kinematics Telemetry' },
  cameraPreview: { zh: '手部关键点追踪', en: 'Hand Landmark Tracking' },
  leftHand: { zh: '左手', en: 'Left' },
  rightHand: { zh: '右手', en: 'Right' },
  notDetected: { zh: '未检测到手部', en: 'No Hand' },
  detected: { zh: '已锁定追踪', en: 'Tracking' },
  viewFront: { zh: '正面', en: 'Front' },
  viewTop: { zh: '俯视', en: 'Overhead' },
  viewIso: { zh: '等轴', en: 'Iso' },
  viewSide: { zh: '侧面', en: 'Side' },
  beatAudio: { zh: '节拍伴奏', en: 'Synth Beat' },
  clearInk: { zh: '清空笔迹', en: 'Clear Trails' },
  mouseArmSelect: { zh: '鼠标操控臂', en: 'Mouse Arm' },
  graspHint: { zh: '按住空格 / 按钮闭合夹爪', en: 'Hold Space / Button to Grasp' },
  graspBtn: { zh: '按住抓取 (Space)', en: 'Hold Grasp (Space)' },
} as const;

export function t(key: keyof typeof TEXT, lang: Language): string {
  return TEXT[key][lang];
}
