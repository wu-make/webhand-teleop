import './style.css';
import { SCENES, t } from './i18n';
import type {
  ArmDOF,
  ArmTelemetry,
  ArticulatedStateTelemetry,
  ControlMode,
  ExportFormat,
  GraspPitchMode,
  Language,
  RecordedEpisode,
  SceneId,
} from './types';
import { SceneManager, type CameraPreset } from './scenes/SceneManager';
import { HandTracker } from './core/handTracker';
import { WebSocketTeleopBridge } from './core/wsBridge';
import { VLADataRecorder } from './data/dataRecorder';
import { CanvasVideoRecorder } from './data/videoRecorder';
import {
  exportEpisode,
  exportMultiEpisodeDataset,
  pickLocalSaveDirectory,
  supportsDirectoryPicker,
  type FileSystemDirectoryHandleLike,
} from './data/exporters';

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing required element #${id}`);
  return el as T;
}

interface TelemetryCardNodes {
  headTitle: HTMLElement;
  headStatus: HTMLElement;
  tcpValue: HTMLElement;
  artRow: HTMLElement;
  artValue: HTMLElement;
  jointCells: HTMLElement[];
}

class WebHandTeleopApp {
  private lang: Language = navigator.language.toLowerCase().startsWith('zh') ? 'zh' : 'en';
  private controlMode: ControlMode = 'demo';
  private sceneManager: SceneManager;
  private tracker: HandTracker;
  private recorder = new VLADataRecorder();
  private videoRecorder = new CanvasVideoRecorder();
  private wsBridge: WebSocketTeleopBridge;
  private saveDirHandle: FileSystemDirectoryHandleLike | null = null;

  private pipVisible = true;
  private autoRandomize = false;
  private ramWarned = false;

  // Replay state
  private replayEpisode: RecordedEpisode | null = null;
  private replayFrameFloat = 0;
  private replayPaused = false;

  // Persistent zero-allocation telemetry DOM cache
  private telemCacheKey = '';
  private telemCards: TelemetryCardNodes[] = [];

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
  private hudArcadeBadgeEl = byId<HTMLElement>('hud-arcade-badge');
  private hudClutchBadgeEl = byId<HTMLElement>('hud-clutch-badge');
  private hudRecBadgeEl = byId<HTMLElement>('hud-rec-badge');
  private hudSceneTipEl = byId<HTMLElement>('hud-scene-tip');
  private hudContextBarEl = byId<HTMLElement>('hud-context-bar');
  private wristPipCardEl = byId<HTMLElement>('wrist-pip-card');
  private replayBarEl = byId<HTMLElement>('replay-bar');
  private replayScrubberEl = byId<HTMLInputElement>('replay-scrubber');
  private replayLabelEl = byId<HTMLElement>('replay-label');
  private replayStepTextEl = byId<HTMLElement>('replay-step-text');
  private episodeQueueEl = byId<HTMLElement>('episode-queue');
  private pillLeftEl = byId<HTMLElement>('pill-left');
  private pillRightEl = byId<HTMLElement>('pill-right');
  private pillLeftTextEl = byId<HTMLElement>('pill-left-text');
  private pillRightTextEl = byId<HTMLElement>('pill-right-text');
  private camPlaceholderEl = byId<HTMLElement>('cam-placeholder');
  private camStatusTextEl = byId<HTMLElement>('cam-status-text');
  private camDotEl = byId<HTMLElement>('cam-dot');
  private videoEl = byId<HTMLVideoElement>('webcam-video');
  private overlayEl = byId<HTMLCanvasElement>('webcam-overlay');
  private cameraSelectEl = byId<HTMLSelectElement>('sel-camera');
  private telemetryBodyEl = byId<HTMLElement>('telemetry-body');
  private telemetryArmCountEl = byId<HTMLElement>('telemetry-arm-count');
  private onboardingPillEl = byId<HTMLElement>('onboarding-pill');
  private toastEl = byId<HTMLElement>('toast');

  constructor() {
    const viewport = byId<HTMLElement>('viewport');
    this.sceneManager = new SceneManager(viewport);
    this.tracker = new HandTracker(this.videoEl, this.overlayEl);

    this.wsBridge = new WebSocketTeleopBridge((status, err) => {
      const lbl = byId('ws-status-label');
      const btn = byId<HTMLButtonElement>('btn-ws-toggle');
      if (status === 'connected') {
        lbl.textContent = 'LIVE';
        lbl.style.color = '#10b981';
        btn.textContent = t('wsDisconnect', this.lang);
        this.showToast(
          this.lang === 'zh'
            ? 'WebSocket 实时流已连接，正在推送机械臂控制帧'
            : 'WebSocket bridge connected — streaming robot state'
        );
      } else if (status === 'connecting') {
        lbl.textContent = '...';
        lbl.style.color = '#f59e0b';
      } else if (status === 'error') {
        lbl.textContent = 'ERR';
        lbl.style.color = '#f43f5e';
        btn.textContent = t('wsConnect', this.lang);
        if (err) this.showToast(err);
      } else {
        lbl.textContent = 'OFF';
        lbl.style.color = '';
        btn.textContent = t('wsConnect', this.lang);
      }
    });

    this.videoEl.classList.add('mirrored');
    this.renderSceneTabs();
    this.bindUIEvents();
    this.bindViewportInteractions(viewport);
    this.applyLanguage();

    // First-time onboarding pill (only shown when user hasn't dismissed it)
    try {
      if (!localStorage.getItem('webhand_onboard_v4') && !window.location.search.includes('nohint=1')) {
        this.onboardingPillEl.classList.remove('hidden');
      }
    } catch {
      // Ignore storage restrictions
    }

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

    const urlPip = params.get('pip');
    if (urlPip === '0') this.setPipVisible(false);
    if (urlPip === '1') this.setPipVisible(true);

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

  private setPipVisible(on: boolean): void {
    this.pipVisible = on;
    this.sceneManager.setWristPipEnabled(on);
    this.wristPipCardEl.classList.toggle('hidden', !on);
    byId('btn-toggle-pip').classList.toggle('active-chip', on);
  }

  private updateEmbodimentBadge(): void {
    const meta = SCENES.find((s) => s.id === this.sceneManager.getSceneId());
    if (!meta) return;
    this.hudEmbodimentEl.textContent = `${this.sceneManager.getArmDof()}dof_${meta.embodimentPrefix}`;
    this.hudRewardBadgeEl.classList.toggle('hidden', !meta.vlaReady || meta.id === 'claw-arcade');
    this.hudArcadeBadgeEl.classList.toggle('hidden', meta.id !== 'claw-arcade');
  }

  private selectScene(id: SceneId): void {
    this.stopReplay();
    if (this.recorder.isRecording()) {
      this.recorder.stop();
      this.syncRecordingButtons();
      this.renderEpisodeQueue();
    }
    this.sceneManager.loadScene(id);
    this.highlightActiveSceneTab();
    this.updateEmbodimentBadge();

    const meta = SCENES.find((s) => s.id === id)!;
    this.hudSceneTipEl.textContent = meta.tip[this.lang];
    this.setPipVisible(meta.defaultPip);

    const instInput = byId<HTMLInputElement>('inp-instruction');
    instInput.value = meta.defaultInstruction[this.lang];
    this.recorder.setLanguageInstruction(instInput.value);

    this.renderContextualBar();
  }

  private setArmDof(dof: ArmDOF): void {
    this.stopReplay();
    if (this.recorder.isRecording()) {
      this.recorder.stop();
      this.syncRecordingButtons();
      this.renderEpisodeQueue();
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

  private startReplay(ep: RecordedEpisode): void {
    if (ep.meta.sceneId !== this.sceneManager.getSceneId()) {
      this.selectScene(ep.meta.sceneId);
    }
    if (ep.meta.dof !== this.sceneManager.getArmDof()) {
      this.setArmDof(ep.meta.dof);
    }
    this.replayEpisode = ep;
    this.replayFrameFloat = 0;
    this.replayPaused = false;
    this.replayScrubberEl.max = String(Math.max(0, ep.frames.length - 1));
    this.replayScrubberEl.value = '0';
    this.replayLabelEl.textContent = `REPLAY ${ep.meta.episodeId}`;
    this.replayBarEl.classList.remove('hidden');
  }

  private stopReplay(): void {
    this.replayEpisode = null;
    this.replayBarEl.classList.add('hidden');
  }

  private renderEpisodeQueue(): void {
    const queue = this.recorder.getQueue();
    const batchBtn = byId<HTMLButtonElement>('btn-export-batch');
    this.episodeQueueEl.classList.toggle('hidden', queue.length === 0);
    batchBtn.classList.toggle('hidden', queue.length < 2);
    batchBtn.textContent = `${t('exportBatch', this.lang)} (${queue.length} Eps · .zip)`;

    this.episodeQueueEl.innerHTML = '';
    for (const ep of queue) {
      const row = document.createElement('div');
      row.className = 'ep-row';
      const okBadge = ep.meta.taskSuccess ? '✓' : '·';
      row.innerHTML = `
        <div class="ep-row-info">
          <span class="ep-row-title">${okBadge} ${ep.meta.episodeId} (${ep.meta.dof}DOF)</span>
          <span class="ep-row-sub">${ep.meta.totalSteps}f · ${ep.meta.effectiveHz.toFixed(0)}Hz · Smooth ${ep.meta.smoothnessScore}</span>
        </div>
        <div class="ep-row-actions">
          <button class="mini-btn" data-act="replay" title="Replay 3D">▶</button>
          <button class="mini-btn" data-act="del" title="Delete">✕</button>
        </div>`;

      row.querySelector('[data-act="replay"]')?.addEventListener('click', () => this.startReplay(ep));
      row.querySelector('[data-act="del"]')?.addEventListener('click', () => {
        if (this.replayEpisode?.meta.episodeId === ep.meta.episodeId) this.stopReplay();
        this.recorder.removeEpisode(ep.meta.episodeId);
        this.renderEpisodeQueue();
        this.syncRecordingButtons();
      });
      this.episodeQueueEl.appendChild(row);
    }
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
    } else if (id === 'piano-stage') {
      const notes = ['C4', 'D4', 'E4', 'F4', 'G4', 'A4', 'B4', 'C5'];
      notes.forEach((n, idx) => {
        const b = document.createElement('button');
        b.className = 'piano-key-btn';
        b.textContent = n;
        b.addEventListener('click', () => this.sceneManager.triggerPianoKey(idx));
        this.hudContextBarEl.appendChild(b);
      });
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

      // Touch & Trackpad friendly Depth Z slider
      const depthWrap = document.createElement('label');
      depthWrap.className = 'depth-slider-wrap';
      depthWrap.innerHTML = `<span>Z</span>`;
      const depthInput = document.createElement('input');
      depthInput.type = 'range';
      depthInput.min = '-0.06';
      depthInput.max = '0.56';
      depthInput.step = '0.01';
      depthInput.value = this.sceneManager.getMouseDepthZ().toFixed(2);
      const depthVal = document.createElement('span');
      depthVal.textContent = `${depthInput.value}m`;
      depthInput.addEventListener('input', () => {
        const z = Number(depthInput.value);
        this.sceneManager.setMouseDepthZ(z);
        depthVal.textContent = `${z.toFixed(2)}m`;
      });
      depthWrap.appendChild(depthInput);
      depthWrap.appendChild(depthVal);
      this.hudContextBarEl.appendChild(depthWrap);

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

  private setClutch(on: boolean): void {
    this.sceneManager.setClutchActive(on);
    this.hudClutchBadgeEl.classList.toggle('hidden', !on);
    byId('btn-clutch').classList.toggle('btn-primary', on);
    byId('btn-clutch').classList.toggle('btn-secondary', !on);
  }

  private async refreshCameraDevices(): Promise<void> {
    const devices = await this.tracker.listVideoDevices();
    if (devices.length <= 1) {
      this.cameraSelectEl.classList.add('hidden');
      return;
    }
    const activeId = this.tracker.getStatus().activeDeviceId;
    this.cameraSelectEl.innerHTML = '';
    for (const d of devices) {
      const opt = document.createElement('option');
      opt.value = d.deviceId;
      opt.textContent = d.label;
      if (d.deviceId === activeId) opt.selected = true;
      this.cameraSelectEl.appendChild(opt);
    }
    this.cameraSelectEl.classList.remove('hidden');
  }

  private async toggleCamera(forceOn?: boolean, deviceId?: string): Promise<void> {
    const status = this.tracker.getStatus();
    const shouldStart = forceOn !== undefined ? forceOn : !status.cameraActive;

    const btnQuick = byId<HTMLButtonElement>('btn-quick-cam');
    const btnSide = byId<HTMLButtonElement>('btn-cam-toggle');

    if (shouldStart) {
      this.camStatusTextEl.textContent =
        this.lang === 'zh' ? '正在加载本地手势模型并开启摄像头...' : 'Loading hand model & camera...';
      btnQuick.disabled = true;
      btnSide.disabled = true;

      const ok = await this.tracker.startCamera(deviceId);
      btnQuick.disabled = false;
      btnSide.disabled = false;

      if (ok) {
        this.camPlaceholderEl.classList.add('hidden');
        this.camDotEl.classList.add('online');
        this.onboardingPillEl.classList.add('hidden');
        this.setControlMode('webcam');
        void this.refreshCameraDevices();
        this.showToast(
          this.lang === 'zh'
            ? '摄像头手势追踪已就绪！按 R 居中，看到绿色锁定环时捏合抓取'
            : 'Hand tracking live! Press R to center; pinch on green target lock.'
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
      this.cameraSelectEl.classList.add('hidden');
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
      btn.addEventListener('click', () => this.setControlMode(btn.dataset.mode as ControlMode));
    }

    for (const btn of document.querySelectorAll<HTMLButtonElement>('#dof-selector .seg-btn')) {
      btn.addEventListener('click', () => this.setArmDof(Number(btn.dataset.dof) as ArmDOF));
    }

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

    this.cameraSelectEl.addEventListener('change', () => {
      const id = this.cameraSelectEl.value;
      if (id) void this.toggleCamera(true, id);
    });

    byId('btn-dismiss-onboarding').addEventListener('click', () => {
      this.onboardingPillEl.classList.add('hidden');
      try {
        localStorage.setItem('webhand_onboard_v4', '1');
      } catch {
        // Ignore
      }
    });

    byId('btn-recenter').addEventListener('click', () => {
      this.tracker.recenter();
      this.showToast(this.lang === 'zh' ? '已校准当前手掌为工作空间中心' : 'Workspace center calibrated');
    });

    byId('btn-clutch').addEventListener('click', () => {
      this.setClutch(!this.sceneManager.isClutchActive());
    });

    byId('btn-toggle-pip').addEventListener('click', () => this.setPipVisible(!this.pipVisible));

    byId('btn-perf-mode').addEventListener('click', () => {
      const next = !this.sceneManager.isPerformanceMode();
      this.sceneManager.setPerformanceMode(next);
      byId('btn-perf-mode').classList.toggle('active-chip', next);
      this.showToast(
        this.lang === 'zh'
          ? next
            ? '已开启极速模式（关闭实时阴影，显著提升低配设备帧率）'
            : '已恢复高质量光影渲染'
          : next
            ? 'Fast GPU mode enabled (shadows off for max FPS)'
            : 'High-quality studio shadows restored'
      );
    });

    byId('btn-sfx-toggle').addEventListener('click', () => {
      const next = !this.sceneManager.isSfxEnabled();
      this.sceneManager.setSfxEnabled(next);
      byId('btn-sfx-toggle').classList.toggle('active-chip', next);
    });

    byId('btn-randomize').addEventListener('click', () => {
      this.sceneManager.randomizeDomain();
      this.showToast(
        this.lang === 'zh'
          ? '已执行域随机化（随机扰动工件位姿与桌面光照）'
          : 'Domain randomized (object poses & lighting varied)'
      );
    });

    const btnVid = byId<HTMLButtonElement>('btn-record-video');
    btnVid.addEventListener('click', () => {
      if (this.videoRecorder.isRecording()) {
        this.videoRecorder.stop();
        btnVid.classList.remove('recording-vid');
        btnVid.textContent = t('recordVideo', this.lang);
      } else {
        const ok = this.videoRecorder.start(this.sceneManager.renderer.domElement, (fn, sz) => {
          this.showToast(
            this.lang === 'zh'
              ? `演示视频已保存：${fn} (${(sz / 1024).toFixed(0)} KB)`
              : `Demo video saved: ${fn} (${(sz / 1024).toFixed(0)} KB)`
          );
        });
        if (ok) {
          btnVid.classList.add('recording-vid');
          btnVid.textContent = t('stopVideo', this.lang);
        } else {
          this.showToast(this.lang === 'zh' ? '当前浏览器不支持录屏 API' : 'MediaRecorder unsupported');
        }
      }
    });

    byId('btn-reset-scene').addEventListener('click', () => {
      this.stopReplay();
      this.sceneManager.resetCurrentScene();
      this.showToast(this.lang === 'zh' ? '场景工件与计时已重置' : 'Scene reset');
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
    const applyHz = (hz: number) => {
      this.recorder.setTargetHz(hz);
      this.wsBridge.setTargetHz(hz);
    };
    selHz.addEventListener('change', () => {
      if (selHz.value === 'custom') {
        inpHzCustom.classList.remove('hidden');
        applyHz(Number(inpHzCustom.value) || 30);
      } else {
        inpHzCustom.classList.add('hidden');
        applyHz(Number(selHz.value));
      }
    });
    inpHzCustom.addEventListener('change', () => {
      const clamped = Math.max(5, Math.min(100, Number(inpHzCustom.value) || 30));
      inpHzCustom.value = String(clamped);
      applyHz(clamped);
    });

    byId<HTMLSelectElement>('sel-rgb-hz').addEventListener('change', (e) => {
      this.recorder.setRgbMaxHz(Number((e.target as HTMLSelectElement).value));
    });

    byId<HTMLSelectElement>('sel-format').addEventListener('change', (e) => {
      this.recorder.setFormat((e.target as HTMLSelectElement).value as ExportFormat);
    });

    byId<HTMLInputElement>('chk-rgb').addEventListener('change', (e) => {
      this.recorder.setIncludeImages((e.target as HTMLInputElement).checked);
    });

    byId<HTMLInputElement>('chk-auto-rand').addEventListener('change', (e) => {
      this.autoRandomize = (e.target as HTMLInputElement).checked;
    });

    byId('btn-pick-folder').addEventListener('click', async () => {
      if (!supportsDirectoryPicker()) {
        this.showToast(
          this.lang === 'zh'
            ? '当前浏览器不支持直选文件夹，导出时将自动下载到本地默认目录'
            : 'Directory picker requires Chrome/Edge; using browser downloads.'
        );
        return;
      }
      const handle = await pickLocalSaveDirectory();
      if (handle) {
        this.saveDirHandle = handle;
        byId('lbl-folder-name').textContent = `📁 ${handle.name}`;
        this.showToast(
          this.lang === 'zh' ? `已绑定本地目录：${handle.name}` : `Bound folder: ${handle.name}`
        );
      }
    });

    byId('btn-rec-toggle').addEventListener('click', () => {
      this.stopReplay();
      if (this.recorder.isRecording()) {
        const ep = this.recorder.stop();
        this.syncRecordingButtons();
        this.renderEpisodeQueue();
        if (ep) {
          this.showToast(
            this.lang === 'zh'
              ? `${ep.meta.episodeId} 已入队（${ep.meta.totalSteps} 帧 · 平滑度 ${ep.meta.smoothnessScore}），可点 ▶ 回放质检`
              : `${ep.meta.episodeId} queued (${ep.meta.totalSteps} frames). Click ▶ to replay.`
          );
        }
      } else {
        if (this.autoRandomize) {
          this.sceneManager.randomizeDomain();
        }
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
      const queue = this.recorder.getQueue();
      const ep = queue[queue.length - 1] ?? this.recorder.buildCurrentEpisode();
      if (!ep) return;
      const fmt = byId<HTMLSelectElement>('sel-format').value as ExportFormat;
      const res = await exportEpisode(ep, fmt, this.saveDirHandle);
      const kb = (res.byteLength / 1024).toFixed(1);
      this.showToast(
        this.lang === 'zh'
          ? `已保存 ${res.filename} (${kb} KB)${res.savedToFolder ? ` → ${res.savedToFolder}` : ''}`
          : `Saved ${res.filename} (${kb} KB)`
      );
    });

    byId('btn-export-batch').addEventListener('click', async () => {
      const queue = this.recorder.getQueue();
      if (queue.length === 0) return;
      const res = await exportMultiEpisodeDataset(queue, this.saveDirHandle);
      const kb = (res.byteLength / 1024).toFixed(1);
      this.showToast(
        this.lang === 'zh'
          ? `整套 ${queue.length} 条 Episode 数据集已打包保存：${res.filename} (${kb} KB)`
          : `Saved ${queue.length}-episode dataset: ${res.filename} (${kb} KB)`
      );
    });

    this.replayScrubberEl.addEventListener('input', () => {
      this.replayPaused = true;
      this.replayFrameFloat = Number(this.replayScrubberEl.value);
      if (this.replayEpisode) {
        const idx = Math.min(this.replayEpisode.frames.length - 1, Math.floor(this.replayFrameFloat));
        this.sceneManager.applyReplayFrame(this.replayEpisode.frames[idx]);
      }
    });
    byId('btn-replay-stop').addEventListener('click', () => this.stopReplay());

    byId('btn-ws-toggle').addEventListener('click', () => {
      const st = this.wsBridge.getStatus().status;
      if (st === 'connected' || st === 'connecting') {
        this.wsBridge.disconnect();
      } else {
        const url = byId<HTMLInputElement>('inp-ws-url').value.trim();
        this.wsBridge.connect(url || 'ws://127.0.0.1:8765');
      }
    });

    window.addEventListener('pointerdown', () => this.sceneManager.unlockAllAudio(), { once: false });

    window.addEventListener('keydown', (e) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.code === 'Space') {
        e.preventDefault();
        this.sceneManager.setMouseGrasp(true);
      } else if (e.key === 'Shift') {
        this.setClutch(true);
      } else if (e.key === 'r' || e.key === 'R') {
        this.tracker.recenter();
        this.showToast(this.lang === 'zh' ? '已校准中心位置' : 'Recentered');
      } else if (this.sceneManager.getSceneId() === 'digit-studio' && e.key >= '0' && e.key <= '9') {
        this.sceneManager.setDigitAirWrite(false);
        this.sceneManager.triggerDigit(Number(e.key), true, true);
        this.updateActiveDigitButton(Number(e.key));
      } else if (e.key >= '1' && e.key <= '9' && this.sceneManager.getSceneId() !== 'digit-studio') {
        const idx = Number(e.key) - 1;
        if (SCENES[idx]) this.selectScene(SCENES[idx].id);
      }
    });

    window.addEventListener('keyup', (e) => {
      if (e.code === 'Space') this.sceneManager.setMouseGrasp(false);
      if (e.key === 'Shift') this.setClutch(false);
    });
  }

  private bindViewportInteractions(viewport: HTMLElement): void {
    const updateFromClient = (clientX: number, clientY: number, wheelDelta?: number) => {
      if (this.controlMode !== 'mouse') return;
      const rect = viewport.getBoundingClientRect();
      const nx = ((clientX - rect.left) / rect.width) * 2 - 1;
      const ny = -(((clientY - rect.top) / rect.height) * 2 - 1);
      this.sceneManager.setMousePointer(nx, ny, wheelDelta);
    };

    viewport.addEventListener('pointermove', (e) => updateFromClient(e.clientX, e.clientY));
    viewport.addEventListener('pointerdown', (e) => updateFromClient(e.clientX, e.clientY));

    viewport.addEventListener(
      'wheel',
      (e) => {
        if (this.controlMode !== 'mouse') return;
        e.preventDefault();
        updateFromClient(e.clientX, e.clientY, e.deltaY);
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
    byId('btn-recenter').textContent = t('recenter', l);
    byId('btn-clutch').textContent = l === 'zh' ? '离合' : 'Clutch';
    byId('btn-reset-scene').textContent = t('resetScene', l);
    byId('btn-randomize').textContent = t('randomize', l);
    byId('btn-toggle-pip').textContent = t('wristPip', l);
    byId('btn-perf-mode').textContent = t('perfMode', l);
    byId('btn-sfx-toggle').textContent = t('sfxToggle', l);
    byId('onboarding-text').textContent = t('onboardingText', l);
    byId('btn-record-video').textContent = this.videoRecorder.isRecording()
      ? t('stopVideo', l)
      : t('recordVideo', l);
    byId('lbl-mirror').textContent = t('mirrorCam', l);
    byId('lbl-smooth').textContent = t('smoothing', l);
    byId('lbl-gain').textContent = t('sensitivity', l);
    byId('lbl-vla-title').textContent = t('vlaRecording', l);
    byId('lbl-instruction').textContent = t('taskInstruction', l);
    byId('lbl-hz').textContent = t('sampleRate', l);
    byId('lbl-format').textContent = t('exportFormat', l);
    byId('lbl-save-dir').textContent = t('saveLocation', l);
    byId('btn-pick-folder').textContent = t('pickFolder', l);
    if (!this.saveDirHandle) byId('lbl-folder-name').textContent = t('folderDefault', l);
    byId('lbl-include-rgb').textContent = l === 'zh' ? '双视角 RGB' : 'Dual RGB';
    byId('lbl-auto-rand').textContent = t('autoRandomize', l);
    byId('btn-export').textContent = t('exportSingle', l);
    byId('lbl-ws-title').textContent = t('wsBridgeTitle', l);
    byId('btn-ws-toggle').textContent =
      this.wsBridge.getStatus().status === 'connected' ? t('wsDisconnect', l) : t('wsConnect', l);
    byId('lbl-telemetry').textContent = t('telemetry', l);
    byId('btn-cam-iso').textContent = t('viewIso', l);
    byId('btn-cam-front').textContent = t('viewFront', l);
    byId('btn-cam-top').textContent = t('viewTop', l);
    byId('btn-cam-side').textContent = t('viewSide', l);
    byId('btn-replay-stop').textContent = l === 'zh' ? '停止回放' : 'Stop Replay';

    this.renderSceneTabs();
    this.syncCameraButtonLabels();
    this.syncRecordingButtons();
    this.renderEpisodeQueue();
    this.renderContextualBar();

    const meta = SCENES.find((s) => s.id === this.sceneManager.getSceneId());
    if (meta) this.hudSceneTipEl.textContent = meta.tip[l];
  }

  private showToast(msg: string): void {
    this.toastEl.textContent = msg;
    this.toastEl.classList.remove('hidden');
    if (this.toastTimer !== null) window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.toastEl.classList.add('hidden'), 3400);
  }

  /**
   * Zero-allocation telemetry updater: builds DOM nodes only when arm layout/DOF changes,
   * then mutates textContent in place (zero GC churn / DOM layout thrashing).
   */
  private updateTelemetryCardsInPlace(
    arms: ArmTelemetry[],
    art: ArticulatedStateTelemetry | undefined
  ): void {
    const key = `${arms.map((a) => `${a.id}:${a.dof}`).join('|')}|${art ? '1' : '0'}`;
    if (key !== this.telemCacheKey) {
      this.telemCacheKey = key;
      this.telemetryBodyEl.innerHTML = '';
      this.telemCards = [];

      arms.forEach((a, idx) => {
        const card = document.createElement('div');
        card.className = 'arm-telem-card';

        const head = document.createElement('div');
        head.className = 'arm-telem-head';
        const headTitle = document.createElement('span');
        const headStatus = document.createElement('span');
        head.append(headTitle, headStatus);

        const tcpRow = document.createElement('div');
        tcpRow.className = 'arm-telem-row';
        const tcpLabel = document.createElement('span');
        tcpLabel.textContent = 'TCP (m)';
        const tcpValue = document.createElement('span');
        tcpRow.append(tcpLabel, tcpValue);

        const artRow = document.createElement('div');
        artRow.className = 'arm-telem-row';
        const artLabel = document.createElement('span');
        artLabel.textContent = 'DRAWER / BTN';
        const artValue = document.createElement('span');
        artRow.append(artLabel, artValue);
        if (!art || idx > 0) artRow.classList.add('hidden');

        const grid = document.createElement('div');
        grid.className = 'joints-grid';
        const jointCells: HTMLElement[] = [];
        for (let j = 0; j < a.dof; j++) {
          const cell = document.createElement('span');
          grid.appendChild(cell);
          jointCells.push(cell);
        }

        card.append(head, tcpRow, artRow, grid);
        this.telemetryBodyEl.appendChild(card);
        this.telemCards.push({ headTitle, headStatus, tcpValue, artRow, artValue, jointCells });
      });
    }

    for (let i = 0; i < arms.length && i < this.telemCards.length; i++) {
      const a = arms[i];
      const nodes = this.telemCards[i];
      nodes.headTitle.textContent = `ARM [${a.id.toUpperCase()} · ${a.dof}DOF]`;
      nodes.headStatus.textContent = a.isGrasping
        ? '● GRASP'
        : `GRIP ${(a.gripperState * 100).toFixed(0)}%`;
      nodes.tcpValue.textContent = `${a.eePosition.x.toFixed(3)}, ${a.eePosition.y.toFixed(3)}, ${a.eePosition.z.toFixed(3)}`;
      if (art && i === 0) {
        nodes.artValue.textContent = `${Math.round(art.drawerOpen * 100)}% · ${art.buttonPressed ? 'ON' : 'OFF'}`;
      }
      for (let j = 0; j < nodes.jointCells.length && j < a.jointPositions.length; j++) {
        nodes.jointCells[j].textContent = `J${j + 1} ${((a.jointPositions[j] * 180) / Math.PI).toFixed(0)}°`;
      }
    }
  }

  private updateHudAndTelemetry(nowMs: number, activeDigit: number | null): void {
    this.hudFpsEl.textContent = `${this.renderFps} FPS`;

    const evalRes = this.sceneManager.getTaskRewardAndSuccess();
    this.hudRewardBadgeEl.textContent = evalRes.taskSuccess
      ? `R: ${evalRes.reward.toFixed(2)} · SUCCESS`
      : `R: ${evalRes.reward.toFixed(2)}`;

    const arcade = this.sceneManager.getArcadeState();
    if (arcade.active) {
      this.hudArcadeBadgeEl.textContent = `${arcade.timeLeftSec}s · ${arcade.score} pts · GRADE ${arcade.grade}`;
    }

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
    byId('stat-queue').textContent = String(recStats.queueCount);
    byId('stat-ram').textContent = `${recStats.estimatedRamMB.toFixed(1)}M`;

    if (recStats.estimatedRamMB > 220 && !this.ramWarned) {
      this.ramWarned = true;
      this.showToast(
        this.lang === 'zh'
          ? '提示：当前缓存数据超过 220 MB，建议先打包导出释放内存'
          : 'Memory notice: >220 MB buffered. Export your dataset soon to free RAM.'
      );
    } else if (recStats.estimatedRamMB < 100) {
      this.ramWarned = false;
    }

    if (recStats.recording) {
      this.hudRecBadgeEl.textContent = `● REC ${recStats.frameCount}f · ${recStats.effectiveHz.toFixed(0)}Hz`;
    }

    const wsSt = this.wsBridge.getStatus();
    if (wsSt.status === 'connected') {
      byId('ws-status-label').textContent = `LIVE (${wsSt.sentCount})`;
    }

    const arms = this.sceneManager.getArmTelemetries();
    const dof = this.sceneManager.getArmDof();
    this.telemetryArmCountEl.textContent = `${arms.length} Arm${arms.length > 1 ? 's' : ''} · ${
      arms[0]?.handJoints.length ? `${dof}+16 DOF` : `${dof}-DOF`
    }`;

    this.updateTelemetryCardsInPlace(arms, this.sceneManager.getArticulatedState());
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

      let activeDigit: number | null = null;

      if (this.replayEpisode) {
        const ep = this.replayEpisode;
        if (!this.replayPaused) {
          this.replayFrameFloat += dt * Math.max(5, ep.meta.effectiveHz || ep.meta.targetHz);
          if (this.replayFrameFloat >= ep.frames.length) this.replayFrameFloat = 0;
        }
        const idx = Math.min(ep.frames.length - 1, Math.floor(this.replayFrameFloat));
        this.sceneManager.applyReplayFrame(ep.frames[idx]);
        this.replayScrubberEl.value = String(idx);
        this.replayStepTextEl.textContent = `${idx + 1} / ${ep.frames.length}`;
      } else {
        if (this.controlMode === 'webcam') {
          this.tracker.update(nowMs);
        }

        const hands = this.tracker.getHands();
        const res = this.sceneManager.update(dt, this.controlMode, hands);
        activeDigit = res.activeDigit;

        const armTelems = this.sceneManager.getArmTelemetries();
        const artState = this.sceneManager.getArticulatedState();

        this.wsBridge.maybeStream(
          nowMs,
          this.sceneManager.getSceneId(),
          this.sceneManager.getArmDof(),
          armTelems,
          artState
        );

        if (this.recorder.isRecording()) {
          this.recorder.maybeSample(
            nowMs,
            this.sceneManager.getSceneId(),
            this.sceneManager.getArmDof(),
            this.controlMode,
            armTelems,
            this.sceneManager.getObjectTelemetries(),
            { left: hands.left.digit, right: hands.right.digit },
            this.sceneManager.getTaskRewardAndSuccess(),
            artState,
            () => this.sceneManager.captureDualRgbObservations()
          );
        }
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
