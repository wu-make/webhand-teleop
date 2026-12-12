import type { ArmDOF, ArmTelemetry, ArticulatedStateTelemetry, SceneId } from '../types';

export type WsBridgeStatus = 'disconnected' | 'connecting' | 'connected' | 'error';

/**
 * Streams real-time robot joint targets, end-effector poses, gripper commands, and 16-DOF
 * dexterous hand joints over WebSocket to a local Python / ROS2 / MuJoCo / Isaac Lab bridge.
 */
export class WebSocketTeleopBridge {
  private ws: WebSocket | null = null;
  private status: WsBridgeStatus = 'disconnected';
  private lastError: string | null = null;
  private lastSendMs = 0;
  private sentCount = 0;
  private targetHz = 30;
  private onStatusChange?: (status: WsBridgeStatus, err?: string | null) => void;

  constructor(onStatusChange?: (status: WsBridgeStatus, err?: string | null) => void) {
    this.onStatusChange = onStatusChange;
  }

  public getStatus(): { status: WsBridgeStatus; error: string | null; sentCount: number } {
    return { status: this.status, error: this.lastError, sentCount: this.sentCount };
  }

  public setTargetHz(hz: number): void {
    this.targetHz = Math.max(5, Math.min(100, Math.round(hz)));
  }

  public connect(url: string): void {
    this.disconnect();
    this.status = 'connecting';
    this.lastError = null;
    this.onStatusChange?.(this.status);

    try {
      const ws = new WebSocket(url);
      this.ws = ws;

      ws.onopen = () => {
        this.status = 'connected';
        this.sentCount = 0;
        this.onStatusChange?.(this.status);
      };

      ws.onerror = () => {
        this.status = 'error';
        this.lastError = 'Connection refused (start scripts/ws_bridge_receiver.py locally)';
        this.onStatusChange?.(this.status, this.lastError);
      };

      ws.onclose = () => {
        if (this.status !== 'error') {
          this.status = 'disconnected';
        }
        this.ws = null;
        this.onStatusChange?.(this.status, this.lastError);
      };
    } catch (err) {
      this.status = 'error';
      this.lastError = err instanceof Error ? err.message : String(err);
      this.onStatusChange?.(this.status, this.lastError);
    }
  }

  public disconnect(): void {
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.status = 'disconnected';
    this.lastError = null;
    this.onStatusChange?.(this.status);
  }

  public maybeStream(
    nowMs: number,
    sceneId: SceneId,
    dof: ArmDOF,
    arms: ArmTelemetry[],
    articulated?: ArticulatedStateTelemetry
  ): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    if (nowMs - this.lastSendMs < 1000 / this.targetHz) return;
    this.lastSendMs = nowMs;

    const payload = {
      type: 'teleop_state',
      timestamp_ms: Number(nowMs.toFixed(2)),
      scene_id: sceneId,
      dof,
      articulated: articulated ?? null,
      arms: arms.map((a) => ({
        id: a.id,
        q: a.jointPositions,
        q_target: a.targetJointPositions,
        dq: a.jointVelocities,
        ee_pos: [a.eePosition.x, a.eePosition.y, a.eePosition.z],
        ee_quat: [a.eeQuaternion.x, a.eeQuaternion.y, a.eeQuaternion.z, a.eeQuaternion.w],
        delta_ee: a.deltaEeAction,
        gripper_cmd: a.gripperCommand,
        hand_joints_16: a.handJoints,
      })),
    };

    try {
      this.ws.send(JSON.stringify(payload));
      this.sentCount++;
    } catch {
      // Ignore transient send errors; onclose/onerror will handle state
    }
  }
}
