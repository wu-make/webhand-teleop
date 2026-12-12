import './style.css';
import { SCENES, t } from './i18n';
import type { ArmDOF, ControlMode, ExportFormat, GraspPitchMode, Language, SceneId } from './types';
import { SceneManager, type CameraPreset } from './scenes/SceneManager';
import { HandTracker } from './core/handTracker';
import { VLADataRecorder } from './data/dataRecorder';
import {
  exportEpisode,
  pickLocalSaveDirectory,
  supportsDirectoryPicker,
  type FileSystemDirectoryHandleLike,
} from './data/exporters';

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing required element #${id}`);
  return el as T;
}

class WebHandTeleopApp {
  private lang: Language = navigator.language.toLowerCase().startsWith('zh') ? 'zh' : 'en';
  private controlMode: ControlMode = 'demo';
  private sceneManager: SceneManager;
  private tracker: HandTracker;
  private recorder = new VLADataRecorder();
  private saveDirHandle: FileSystemDirectoryHandleLike | null = null;

  private lastFrameMs = performance.now();
  private renderFps = 60;
  private fpsFrames = 0;
  private fpsLastCheck = performance.now();
  private uiThrottleMs = 0;
  private toastTimer: number | null = null;

  // DOM References
  private sceneTabsEl = byId<HTMLElement>('scene-tabs');
  private hudEmbodimentEl = byId<HTMLElement>('hud-embodiment');
  private hudFpsEl = byId<HTMLElement>('hud-fps');
  private hudRewardBadgeEl = byId<HTMLElement>('hud-reward-badge');
  private hudRecBadgeEl = byId<HTMLElement>('hud-rec-badge');
  private hudSceneTipEl = byId<HTMLElement>('hud-scene-tip');
  private hudContextBarEl = byId<HTMLElement>('hud-context-bar');
  private pillLeftEl = byId<HTMLElement>('pill-left');
  private pillRightEl = byId<HTMLElement>('pill-right');
  private pillLeftTextEl = byId<HTMLElement>('pill-left-text');
  private pillRightTextEl = byId<HTMLElement>('pill-right-text');
  private camPlaceholderEl = byId<HTMLElement>('cam-placeholder');
  private camStatusTextEl = byId<HTMLElement>('cam-status-text');
  private camDotEl = byId<HTMLElement>('cam-dot');
  private videoEl = byId<HTMLVideoElement>('webcam-video');
  private overlayEl = byId<HTMLCanvasElement>('webcam-overlay');
  private telemetryBodyEl = byId<HTMLElement>('telemetry-body');
  private telemetryArmCountEl = byId<HTMLElement>('telemetry-arm-count');
  private toastEl = byId<HTMLElement>('toast');

  constructor() {
    const viewport = byId<HTMLElement>('viewport');
    this.sceneManager = new SceneManager(viewport);
    this.tracker = new HandTracker(this.videoEl, this.overlayEl);

    this.videoEl.classList.add('mirrored');
    this.renderSceneTabs();
    this.bindUIEvents();
    this.bindViewportInteractions(viewport);
    this.applyLanguage();

    const params = new URLSearchParams(window.location.search);
    const urlDof = Number(params.get('dof'));
    if (urlDof === 5 || urlDof === 6 || urlDof === 7) {
      this.setArmDof(urlDof);
    }

    const urlScene = params.get('scene') as SceneId | null;
    const validScene = SCENES.some((s) => s.id === urlScene) ? urlScene! : 'kitchen-vla';
    this.selectScene(validScene);

    const urlDigit = params.get('digit');
    if (validScene === 'digit-studio' && urlDigit !== null) {
      const d = Number(urlDigit);
      if (!Number.isNaN(d) && d >= 0 && d <= 9) {
        this.sceneManager.triggerDigit(d, true, true);
      }
    }

    this.startLoop();
  }

  private renderSceneTabs(): void {
    this.sceneTabsEl.innerHTML = '';
    for (const sc of SCENES) {
      const btn = document.createElement('button');
      btn.className = 'scene-tab';
      btn.dataset.scene = sc.id;
      btn.textContent = sc.shortName[this.lang];
      btn.addEventListener('click', () => this.selectScene(sc.id));
      this.sceneTabsEl.appendChild(btn);
    }
    this.highlightActiveSceneTab();
  }

  private highlightActiveSceneTab(): void {
    const cur = this.sceneManager.getSceneId();
    for (const btn of this.sceneTabsEl.querySelectorAll<HTMLButtonElement>('.scene-tab')) {
      btn.classList.toggle('active', btn.dataset.scene === cur);
    }
  }

  private updateEmbodimentBadge(): void {
    const meta = SCENES.find((s) => s.id === this.sceneManager.getSceneId());
    if (!meta) return;
    this.hudEmbodimentEl.textContent = `${this.sceneManager.getArmDof()}dof_${meta.embodimentPrefix}`;
    this.hudRewardBadgeEl.classList.toggle('hidden', !meta.vlaReady);
  }

  private selectScene(id: SceneId): void {
    if (this.recorder.isRecording()) {
      this.recorder.stop();
      this.syncRecordingButtons();
    }
    this.sceneManager.loadScene(id);
    this.highlightActiveSceneTab();
    this.updateEmbodimentBadge();

    const meta = SCENES.find((s) => s.id === id)!;
    this.hudSceneTipEl.textContent = meta.tip[this.lang];

    const instInput = byId<HTMLInputElement>('inp-instruction');
    instInput.value = meta.defaultInstruction[this.lang];
    this.recorder.setLanguageInstruction(instInput.value);

    this.renderContextualBar();
  }

  private setArmDof(dof: ArmDOF): void {
    if (this.recorder.isRecording()) {
      this.recorder.stop();
      this.syncRecordingButtons();
    }
    this.sceneManager.setArmDof(dof);
    for (const btn of document.querySelectorAll<HTMLButtonElement>('#dof-selector .seg-btn')) {
      btn.classList.toggle('active', Number(btn.dataset.dof) === dof);
    }
    this.updateEmbodimentBadge();
    this.showToast(
      this.lang === 'zh'
        ? `已切换为 ${dof} 自由度机械臂${dof === 7 ? '（含大臂冗余自转关节 J3）' : ''}`
        : `Switched to ${dof}-DOF manipulator${dof === 7 ? ' (with J3 upper-arm swivel)' : ''}`
    );
  }

  private renderContextualBar(): void {
    const id = this.sceneManager.getSceneId();
    this.hudContextBarEl.innerHTML = '';

    if (id === 'digit-studio') {
      for (let d = 0; d <= 9; d++) {
        const b = document.createElement('button');
        b.className = 'digit-btn';
        b.dataset.digit = String(d);
        b.textContent = String(d);
        b.addEventListener('click', () => {
          this.sceneManager.setDigitAirWrite(false);
          this.sceneManager.triggerDigit(d, true, true);
          this.updateActiveDigitButton(d);
        });
        this.hudContextBarEl.appendChild(b);
      }

      const airBtn = document.createElement('button');
      airBtn.className = 'btn btn-secondary btn-sm';
      let airOn = false;
      airBtn.textContent = this.lang === 'zh' ? '自由空写模式' : 'Free Air-Write';
      airBtn.addEventListener('click', () => {
        airOn = !airOn;
        this.sceneManager.setDigitAirWrite(airOn);
        airBtn.className = airOn ? 'btn btn-primary btn-sm' : 'btn btn-secondary btn-sm';
      });
      this.hudContextBarEl.appendChild(airBtn);

      const clrBtn = document.createElement('button');
      clrBtn.className = 'btn btn-ghost btn-sm';
      clrBtn.textContent = t('clearInk', this.lang);
      clrBtn.addEventListener('click', () => this.sceneManager.clearTrails());
      this.hudContextBarEl.appendChild(clrBtn);
      this.updateActiveDigitButton(5);
    } else if (id === 'gesture-dance') {
      const beatBtn = document.createElement('button');
      beatBtn.className = this.sceneManager.isBeatEnabled()
        ? 'btn btn-primary btn-sm'
        : 'btn btn-secondary btn-sm';
      beatBtn.textContent = `${t('beatAudio', this.lang)}: ${this.sceneManager.isBeatEnabled() ? 'ON' : 'OFF'}`;
      beatBtn.addEventListener('click', () => {
        const next = !this.sceneManager.isBeatEnabled();
        this.sceneManager.setBeatEnabled(next);
        beatBtn.className = next ? 'btn btn-primary btn-sm' : 'btn btn-secondary btn-sm';
        beatBtn.textContent = `${t('beatAudio', this.lang)}: ${next ? 'ON' : 'OFF'}`;
      });
      this.hudContextBarEl.appendChild(beatBtn);

      const clrBtn = document.createElement('button');
      clrBtn.className = 'btn btn-ghost btn-sm';
      clrBtn.textContent = t('clearInk', this.lang);
      clrBtn.addEventListener('click', () => this.sceneManager.clearTrails());
      this.hudContextBarEl.appendChild(clrBtn);
    } else if (this.controlMode === 'mouse') {
      if (id === 'bimanual-coop') {
        const modes: Array<{ key: 'left' | 'right' | 'sync'; label: string }> = [
          { key: 'left', label: this.lang === 'zh' ? '左臂' : 'Left Arm' },
          { key: 'right', label: this.lang === 'zh' ? '右臂' : 'Right Arm' },
          { key: 'sync', label: this.lang === 'zh' ? '双臂联动' : 'Bimanual Sync' },
        ];
        for (const m of modes) {
          const btn = document.createElement('button');
          btn.className =
            this.sceneManager.mouseArmMode === m.key
              ? 'btn btn-primary btn-sm'
              : 'btn btn-secondary btn-sm';
          btn.textContent = m.label;
          btn.addEventListener('click', () => {
            this.sceneManager.mouseArmMode = m.key;
            this.renderContextualBar();
          });
          this.hudContextBarEl.appendChild(btn);
        }
      }

      const graspBtn = document.createElement('button');
      graspBtn.className = 'btn btn-emerald btn-sm';
      graspBtn.textContent = t('graspBtn', this.lang);
      graspBtn.addEventListener('pointerdown', () => this.sceneManager.setMouseGrasp(true));
      graspBtn.addEventListener('pointerup', () => this.sceneManager.setMouseGrasp(false));
      graspBtn.addEventListener('pointerleave', () => this.sceneManager.setMouseGrasp(false));
      this.hudContextBarEl.appendChild(graspBtn);
    }
  }

  private updateActiveDigitButton(digit: number | null): void {
    for (const btn of this.hudContextBarEl.querySelectorAll<HTMLButtonElement>('.digit-btn')) {
      btn.classList.toggle('active', digit !== null && Number(btn.dataset.digit) === digit);
    }
  }

  private setControlMode(mode: ControlMode): void {
    this.controlMode = mode;
    for (const btn of document.querySelectorAll<HTMLButtonElement>('#mode-selector .seg-btn')) {
      btn.classList.toggle('active', btn.dataset.mode === mode);
    }
    this.sceneManager.controls.enabled = mode !== 'mouse';
    if (mode === 'webcam' && !this.tracker.getStatus().cameraActive) {
      void this.toggleCamera(true);
    }
    this.renderContextualBar();
  }

  private async toggleCamera(forceOn?: boolean): Promise<void> {
    const status = this.tracker.getStatus();
    const shouldStart = forceOn !== undefined ? forceOn : !status.cameraActive;

    const btnQuick = byId<HTMLButtonElement>('btn-quick-cam');
    const btnSide = byId<HTMLButtonElement>('btn-cam-toggle');

    if (shouldStart) {
      this.camStatusTextEl.textContent =
        this.lang === 'zh' ? '正在加载本地手势模型并开启摄像头...' : 'Loading hand model & camera...';
      btnQuick.disabled = true;
      btnSide.disabled = true;

      const ok = await this.tracker.startCamera();
      btnQuick.disabled = false;
      btnSide.disabled = false;

      if (ok) {
        this.camPlaceholderEl.classList.add('hidden');
        this.camDotEl.classList.add('online');
        this.setControlMode('webcam');
        this.showToast(
          this.lang === 'zh'
            ? '摄像头手势追踪已就绪！移动手掌即可实时控制机械臂'
            : 'Hand tracking live! Move your hand to teleoperate the robot.'
        );
      } else {
        const err = this.tracker.getStatus().error ?? 'Permission denied';
        this.camStatusTextEl.textContent = `${this.lang === 'zh' ? '摄像头未开启' : 'Camera unavailable'}: ${err}`;
        this.showToast(
          this.lang === 'zh'
            ? `无法打开摄像头 (${err})，已保留鼠标/自动演示模式`
            : `Camera unavailable (${err}). Mouse & Demo modes remain active.`
        );
      }
    } else {
      this.tracker.stopCamera();
      this.camPlaceholderEl.classList.remove('hidden');
      this.camDotEl.classList.remove('online');
      this.camStatusTextEl.textContent =
        this.lang === 'zh'
          ? '点击「开启摄像头」激活 21 点手势追踪'
          : 'Click "Start Camera" to enable 21-keypoint hand tracking';
      if (this.controlMode === 'webcam') {
        this.setControlMode('demo');
      }
    }
    this.syncCameraButtonLabels();
  }

  private syncCameraButtonLabels(): void {
    const active = this.tracker.getStatus().cameraActive;
    const label = active ? t('stopCamera', this.lang) : t('startCamera', this.lang);
    byId<HTMLElement>('ui-quick-cam-label').textContent = label;
    byId<HTMLElement>('btn-cam-toggle').textContent = label;
  }

  private syncRecordingButtons(): void {
    const rec = this.recorder.isRecording();
    const hasData = this.recorder.hasData();
    const btnRec = byId<HTMLButtonElement>('btn-rec-toggle');
    const btnExport = byId<HTMLButtonElement>('btn-export');

    btnRec.classList.toggle('recording', rec);
    btnRec.textContent = rec ? t('stopRec', this.lang) : t('startRec', this.lang);
    btnExport.disabled = rec || !hasData;
    this.hudRecBadgeEl.classList.toggle('hidden', !rec);
  }

  private bindUIEvents(): void {
    for (const btn of document.querySelectorAll<HTMLButtonElement>('#mode-selector .seg-btn')) {
      btn.addEventListener('click', () => {
        this.setControlMode(btn.dataset.mode as ControlMode);
      });
    }

    // 5 / 6 / 7 DOF switcher
    for (const btn of document.querySelectorAll<HTMLButtonElement>('#dof-selector .seg-btn')) {
      btn.addEventListener('click', () => {
        this.setArmDof(Number(btn.dataset.dof) as ArmDOF);
      });
    }

    // Grasp Pitch Mode (Adaptive vs Manual Tilt)
    for (const btn of document.querySelectorAll<HTMLButtonElement>('#pitch-mode-selector .seg-btn')) {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.pitchMode as GraspPitchMode;
        this.sceneManager.setGraspPitchMode(mode);
        for (const b of document.querySelectorAll<HTMLButtonElement>('#pitch-mode-selector .seg-btn')) {
          b.classList.toggle('active', b === btn);
        }
        byId('row-manual-pitch').classList.toggle('hidden', mode !== 'manual');
      });
    }

    byId<HTMLInputElement>('rng-pitch-deg').addEventListener('input', (e) => {
      const deg = Number((e.target as HTMLInputElement).value);
      byId('val-pitch-deg').textContent = `${deg}°`;
      this.sceneManager.setManualPitchDeg(deg);
    });

    byId('btn-quick-cam').addEventListener('click', () => void this.toggleCamera());
    byId('btn-cam-toggle').addEventListener('click', () => void this.toggleCamera());

    byId('btn-recenter').addEventListener('click', () => {
      this.tracker.recenter();
      this.showToast(this.lang === 'zh' ? '已将当前手掌位置校准为工作空间中心' : 'Workspace center calibrated');
    });
    byId('btn-reset-scene').addEventListener('click', () => {
      this.sceneManager.resetCurrentScene();
      this.showToast(this.lang === 'zh' ? '场景工件与轨迹已重置' : 'Scene reset');
    });

    for (const btn of document.querySelectorAll<HTMLButtonElement>('[data-cam]')) {
      btn.addEventListener('click', () => {
        this.sceneManager.setCameraPreset(btn.dataset.cam as CameraPreset);
      });
    }

    byId('btn-toggle-sidebar').addEventListener('click', () => {
      byId('sidebar').classList.toggle('collapsed');
      setTimeout(() => window.dispatchEvent(new Event('resize')), 220);
    });

    byId('btn-lang').addEventListener('click', () => {
      this.lang = this.lang === 'zh' ? 'en' : 'zh';
      this.applyLanguage();
    });

    byId<HTMLInputElement>('chk-mirror').addEventListener('change', (e) => {
      const checked = (e.target as HTMLInputElement).checked;
      this.tracker.mirrored = checked;
      this.videoEl.classList.toggle('mirrored', checked);
    });

    byId<HTMLInputElement>('rng-smooth').addEventListener('input', (e) => {
      const v = Number((e.target as HTMLInputElement).value);
      byId('val-smooth').textContent = v.toFixed(2);
      this.tracker.setFilterStrength(v);
    });

    byId<HTMLInputElement>('rng-gain').addEventListener('input', (e) => {
      const v = Number((e.target as HTMLInputElement).value);
      byId('val-gain').textContent = `${v.toFixed(2)}x`;
      this.tracker.workspaceGain = v;
    });

    byId<HTMLInputElement>('inp-instruction').addEventListener('input', (e) => {
      this.recorder.setLanguageInstruction((e.target as HTMLInputElement).value);
    });

    const selHz = byId<HTMLSelectElement>('sel-hz-preset');
    const inpHzCustom = byId<HTMLInputElement>('inp-hz-custom');
    selHz.addEventListener('change', () => {
      if (selHz.value === 'custom') {
        inpHzCustom.classList.remove('hidden');
        this.recorder.setTargetHz(Number(inpHzCustom.value) || 30);
      } else {
        inpHzCustom.classList.add('hidden');
        this.recorder.setTargetHz(Number(selHz.value));
      }
    });
    inpHzCustom.addEventListener('change', () => {
      const clamped = Math.max(5, Math.min(100, Number(inpHzCustom.value) || 30));
      inpHzCustom.value = String(clamped);
      this.recorder.setTargetHz(clamped);
    });

    byId<HTMLSelectElement>('sel-format').addEventListener('change', (e) => {
      this.recorder.setFormat((e.target as HTMLSelectElement).value as ExportFormat);
    });

    byId<HTMLInputElement>('chk-rgb').addEventListener('change', (e) => {
      this.recorder.setIncludeImages((e.target as HTMLInputElement).checked);
    });

    byId('btn-pick-folder').addEventListener('click', async () => {
      if (!supportsDirectoryPicker()) {
        this.showToast(
          this.lang === 'zh'
            ? '当前浏览器不支持直接选择文件夹，导出时将自动下载到本地默认下载目录'
            : 'Directory picker requires Chrome/Edge; exports will use browser downloads.'
        );
        return;
      }
      const handle = await pickLocalSaveDirectory();
      if (handle) {
        this.saveDirHandle = handle;
        byId('lbl-folder-name').textContent = `📁 ${handle.name}`;
        this.showToast(
          this.lang === 'zh'
            ? `已绑定本地保存目录：${handle.name}`
            : `Local save folder bound: ${handle.name}`
        );
      }
    });

    byId('btn-rec-toggle').addEventListener('click', () => {
      if (this.recorder.isRecording()) {
        this.recorder.stop();
        this.syncRecordingButtons();
        this.showToast(
          this.lang === 'zh'
            ? '录制已停止，点击「保存数据文件」导出双视角 VLA 训练集'
            : 'Recording stopped. Click Save Episode to export VLA dataset.'
        );
      } else {
        const inst = byId<HTMLInputElement>('inp-instruction').value;
        this.recorder.start(
          this.sceneManager.getSceneId(),
          this.sceneManager.getArmDof(),
          this.controlMode,
          inst,
          performance.now()
        );
        this.syncRecordingButtons();
      }
    });

    byId('btn-export').addEventListener('click', async () => {
      const ep = this.recorder.buildEpisode();
      if (!ep) return;
      const fmt = byId<HTMLSelectElement>('sel-format').value as ExportFormat;
      const res = await exportEpisode(ep, fmt, this.saveDirHandle);
      const kb = (res.byteLength / 1024).toFixed(1);
      const where = res.savedToFolder
        ? this.lang === 'zh'
          ? `目录 [${res.savedToFolder}]`
          : `folder [${res.savedToFolder}]`
        : this.lang === 'zh'
          ? '默认下载目录'
          : 'Downloads';
      this.showToast(
        this.lang === 'zh'
          ? `已保存 ${res.filename} (${kb} KB) 到 ${where}`
          : `Saved ${res.filename} (${kb} KB) to ${where}`
      );
    });

    byId('btn-clear-rec').addEventListener('click', () => {
      this.recorder.clear();
      this.syncRecordingButtons();
    });

    window.addEventListener('keydown', (e) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.code === 'Space') {
        e.preventDefault();
        this.sceneManager.setMouseGrasp(true);
      } else if (e.key === 'r' || e.key === 'R') {
        this.tracker.recenter();
        this.showToast(this.lang === 'zh' ? '已校准中心位置' : 'Recentered');
      } else if (
        this.sceneManager.getSceneId() === 'digit-studio' &&
        e.key >= '0' &&
        e.key <= '9'
      ) {
        this.sceneManager.setDigitAirWrite(false);
        this.sceneManager.triggerDigit(Number(e.key), true, true);
        this.updateActiveDigitButton(Number(e.key));
      } else if (
        e.key >= '1' &&
        e.key <= '7' &&
        this.sceneManager.getSceneId() !== 'digit-studio'
      ) {
        const idx = Number(e.key) - 1;
        if (SCENES[idx]) this.selectScene(SCENES[idx].id);
      }
    });

    window.addEventListener('keyup', (e) => {
      if (e.code === 'Space') {
        this.sceneManager.setMouseGrasp(false);
      }
    });
  }

  private bindViewportInteractions(viewport: HTMLElement): void {
    viewport.addEventListener('pointermove', (e) => {
      if (this.controlMode !== 'mouse') return;
      const rect = viewport.getBoundingClientRect();
      const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      const ny = -(((e.clientY - rect.top) / rect.height) * 2 - 1);
      this.sceneManager.setMousePointer(nx, ny);
    });

    viewport.addEventListener(
      'wheel',
      (e) => {
        if (this.controlMode !== 'mouse') return;
        e.preventDefault();
        const rect = viewport.getBoundingClientRect();
        const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        const ny = -(((e.clientY - rect.top) / rect.height) * 2 - 1);
        this.sceneManager.setMousePointer(nx, ny, e.deltaY);
      },
      { passive: false }
    );
  }

  private applyLanguage(): void {
    const l = this.lang;
    byId('ui-subtitle').textContent = t('appSubtitle', l);
    byId('btn-lang').textContent = l === 'zh' ? 'EN' : '中文';
    byId('lbl-control-mode').textContent = t('controlMode', l);
    byId('btn-mode-webcam').textContent = t('modeWebcam', l);
    byId('btn-mode-mouse').textContent = t('modeMouse', l);
    byId('btn-mode-demo').textContent = t('modeDemo', l);
    byId('lbl-arm-dof').textContent = t('armDofLabel', l);
    byId('lbl-grasp-angle').textContent = t('graspAngleLabel', l);
    byId('btn-pitch-auto').textContent = t('pitchAuto', l);
    byId('btn-pitch-manual').textContent = t('pitchManual', l);
    byId('lbl-pitch-slider').textContent = t('pitchSlider', l);
    byId('btn-recenter').textContent = `${t('recenter', l)} (R)`;
    byId('btn-reset-scene').textContent = t('resetScene', l);
    byId('lbl-mirror').textContent = t('mirrorCam', l);
    byId('lbl-smooth').textContent = t('smoothing', l);
    byId('lbl-gain').textContent = t('sensitivity', l);
    byId('lbl-vla-title').textContent = t('vlaRecording', l);
    byId('lbl-instruction').textContent = t('taskInstruction', l);
    byId('lbl-hz').textContent = t('sampleRate', l);
    byId('lbl-format').textContent = t('exportFormat', l);
    byId('lbl-save-dir').textContent = t('saveLocation', l);
    byId('btn-pick-folder').textContent = t('pickFolder', l);
    if (!this.saveDirHandle) {
      byId('lbl-folder-name').textContent = t('folderDefault', l);
    }
    byId('lbl-include-rgb').textContent = t('includeRgb', l);
    byId('btn-export').textContent = t('exportEpisode', l);
    byId('lbl-telemetry').textContent = t('telemetry', l);
    byId('btn-cam-iso').textContent = t('viewIso', l);
    byId('btn-cam-front').textContent = t('viewFront', l);
    byId('btn-cam-top').textContent = t('viewTop', l);
    byId('btn-cam-side').textContent = t('viewSide', l);

    this.renderSceneTabs();
    this.syncCameraButtonLabels();
    this.syncRecordingButtons();
    this.renderContextualBar();

    const meta = SCENES.find((s) => s.id === this.sceneManager.getSceneId());
    if (meta) this.hudSceneTipEl.textContent = meta.tip[l];
  }

  private showToast(msg: string): void {
    this.toastEl.textContent = msg;
    this.toastEl.classList.remove('hidden');
    if (this.toastTimer !== null) window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toastEl.classList.add('hidden');
    }, 3400);
  }

  private updateHudAndTelemetry(nowMs: number, activeDigit: number | null): void {
    this.hudFpsEl.textContent = `${this.renderFps} FPS`;

    const evalRes = this.sceneManager.getTaskRewardAndSuccess();
    this.hudRewardBadgeEl.textContent = evalRes.taskSuccess
      ? `R: ${evalRes.reward.toFixed(2)} · SUCCESS`
      : `R: ${evalRes.reward.toFixed(2)}`;

    const trackerStatus = this.tracker.getStatus();
    byId('tracker-fps-label').textContent = trackerStatus.cameraActive
      ? `CV: ${trackerStatus.fps} Hz`
      : `Mode: ${this.controlMode.toUpperCase()}`;

    const hands = this.tracker.getHands();
    const updatePill = (
      el: HTMLElement,
      txt: HTMLElement,
      side: 'L' | 'R',
      h: ReturnType<HandTracker['getHands']>['left']
    ) => {
      el.classList.toggle('active', h.detected);
      if (h.detected) {
        const dStr = h.digit !== null ? ` #${h.digit}` : '';
        txt.textContent = `${side}: ${h.gestureName}${dStr} (${Math.round(h.pinchAmount * 100)}%)`;
      } else {
        txt.textContent = `${side}: --`;
      }
    };
    updatePill(this.pillLeftEl, this.pillLeftTextEl, 'L', hands.left);
    updatePill(this.pillRightEl, this.pillRightTextEl, 'R', hands.right);

    if (this.sceneManager.getSceneId() === 'digit-studio') {
      this.updateActiveDigitButton(activeDigit);
    }

    const recStats = this.recorder.getStats(nowMs);
    byId('vla-ep-id').textContent = recStats.episodeId;
    byId('stat-frames').textContent = String(recStats.frameCount);
    byId('stat-hz').textContent = recStats.effectiveHz.toFixed(1);
    byId('stat-dur').textContent = `${recStats.durationSec.toFixed(1)}s`;
    byId('stat-rgb').textContent = String(recStats.imageCount);
    if (recStats.recording) {
      this.hudRecBadgeEl.textContent = `● REC ${recStats.frameCount}f · ${recStats.effectiveHz.toFixed(0)}Hz`;
    }

    const arms = this.sceneManager.getArmTelemetries();
    const dof = this.sceneManager.getArmDof();
    this.telemetryArmCountEl.textContent = `${arms.length} Arm${arms.length > 1 ? 's' : ''} · ${
      arms[0]?.handJoints.length ? `${dof}+16 DOF` : `${dof}-DOF`
    }`;

    this.telemetryBodyEl.innerHTML = arms
      .map((a) => {
        const degCells = a.jointPositions
          .map((r, i) => `<span>J${i + 1} ${((r * 180) / Math.PI).toFixed(0)}°</span>`)
          .join('');
        return `
        <div class="arm-telem-card">
          <div class="arm-telem-head">
            <span>ARM [${a.id.toUpperCase()} · ${a.dof}DOF]</span>
            <span>${a.isGrasping ? '● GRASP' : `GRIP ${(a.gripperState * 100).toFixed(0)}%`}</span>
          </div>
          <div class="arm-telem-row">
            <span>TCP (m)</span>
            <span>${a.eePosition.x.toFixed(3)}, ${a.eePosition.y.toFixed(3)}, ${a.eePosition.z.toFixed(3)}</span>
          </div>
          <div class="joints-grid">${degCells}</div>
        </div>`;
      })
      .join('');
  }

  private startLoop(): void {
    const tick = (nowMs: number) => {
      requestAnimationFrame(tick);
      const dt = Math.min(0.05, Math.max(0.001, (nowMs - this.lastFrameMs) / 1000));
      this.lastFrameMs = nowMs;

      this.fpsFrames++;
      if (nowMs - this.fpsLastCheck >= 500) {
        this.renderFps = Math.round((this.fpsFrames * 1000) / (nowMs - this.fpsLastCheck));
        this.fpsFrames = 0;
        this.fpsLastCheck = nowMs;
      }

      if (this.controlMode === 'webcam') {
        this.tracker.update(nowMs);
      }

      const hands = this.tracker.getHands();
      const { activeDigit } = this.sceneManager.update(dt, this.controlMode, hands);

      if (this.recorder.isRecording()) {
        this.recorder.maybeSample(
          nowMs,
          this.sceneManager.getSceneId(),
          this.sceneManager.getArmDof(),
          this.controlMode,
          this.sceneManager.getArmTelemetries(),
          this.sceneManager.getObjectTelemetries(),
          { left: hands.left.digit, right: hands.right.digit },
          this.sceneManager.getTaskRewardAndSuccess(),
          () => this.sceneManager.captureDualRgbObservations()
        );
      }

      if (nowMs - this.uiThrottleMs >= 110) {
        this.uiThrottleMs = nowMs;
        this.updateHudAndTelemetry(nowMs, activeDigit);
      }
    };
    requestAnimationFrame(tick);
  }
}

new WebHandTeleopApp();
