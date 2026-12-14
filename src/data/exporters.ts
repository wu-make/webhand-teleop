import { ready } from './dataRecorder';
import { zipSync } from 'fflate';
import type { ExportFormat, RecordedEpisode, TelemetryFrame } from '../types';
import { buildNpzArchive, encodeNpy } from './npyWriter';

export interface FileSystemDirectoryHandleLike {
  name: string;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<FileSystemFileHandleLike>;
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<FileSystemDirectoryHandleLike>;
}

interface FileSystemFileHandleLike {
  createWritable(): Promise<{
    write(data: Uint8Array | Blob | string): Promise<void>;
    close(): Promise<void>;
  }>;
}

declare global {
  interface Window {
    showDirectoryPicker?: (opts?: { mode?: 'read' | 'readwrite' }) => Promise<FileSystemDirectoryHandleLike>;
  }
}

const textEncoder = new TextEncoder();

export function supportsDirectoryPicker(): boolean {
  return typeof window.showDirectoryPicker === 'function';
}

export async function pickLocalSaveDirectory(): Promise<FileSystemDirectoryHandleLike | null> {
  if (!window.showDirectoryPicker) return null;
  try {
    return await window.showDirectoryPicker({ mode: 'readwrite' });
  } catch {
    return null;
  }
}

function flattenStateVector(frame: TelemetryFrame): number[] {
  const vec: number[] = [];
  for (const arm of frame.arms) {
    vec.push(...arm.jointPositions);
    vec.push(...arm.jointVelocities);
    vec.push(
      arm.eePosition.x,
      arm.eePosition.y,
      arm.eePosition.z,
      arm.eeQuaternion.x,
      arm.eeQuaternion.y,
      arm.eeQuaternion.z,
      arm.eeQuaternion.w,
    );
    vec.push(arm.gripperState);
    if (arm.handJoints.length > 0) {
      vec.push(...arm.handJoints);
    }
  }
  return vec;
}

function flattenActionVector(frame: TelemetryFrame): number[] {
  const vec: number[] = [];
  for (const arm of frame.arms) {
    vec.push(...arm.targetJointPositions);
    vec.push(arm.gripperCommand);
    if (arm.handJoints.length > 0) {
      vec.push(...(arm.targetHandJoints ?? arm.handJoints));
    }
  }
  return vec;
}

function flattenDeltaActionVector(frame: TelemetryFrame): number[] {
  const vec: number[] = [];
  for (const arm of frame.arms) {
    vec.push(...arm.deltaEeAction);
  }
  return vec;
}

function buildFeatureNames(episode: RecordedEpisode): {
  stateNames: string[];
  actionNames: string[];
  deltaActionNames: string[];
} {
  const first = episode.frames[0];
  const stateNames: string[] = [];
  const actionNames: string[] = [];
  const deltaActionNames: string[] = [];

  for (const arm of first.arms) {
    const p = arm.id;
    const dof = arm.jointPositions.length;
    for (let i = 1; i <= dof; i++) stateNames.push(`${p}.q${i}`);
    for (let i = 1; i <= dof; i++) stateNames.push(`${p}.dq${i}`);
    stateNames.push(
      `${p}.ee_x`,
      `${p}.ee_y`,
      `${p}.ee_z`,
      `${p}.ee_qx`,
      `${p}.ee_qy`,
      `${p}.ee_qz`,
      `${p}.ee_qw`,
      `${p}.gripper_state`,
    );
    for (let i = 0; i < arm.handJoints.length; i++) stateNames.push(`${p}.hand_j${i}`);

    for (let i = 1; i <= dof; i++) actionNames.push(`${p}.target_q${i}`);
    actionNames.push(`${p}.gripper_cmd`);
    for (let i = 0; i < arm.handJoints.length; i++) actionNames.push(`${p}.target_hand_j${i}`);

    deltaActionNames.push(
      `${p}.dx`,
      `${p}.dy`,
      `${p}.dz`,
      `${p}.rx`,
      `${p}.ry`,
      `${p}.rz`,
      `${p}.gripper_cmd`,
    );
  }
  return { stateNames, actionNames, deltaActionNames };
}

/**
 * Serializes RecordedEpisode into genuine NumPy .npz binary tensors (supports 5/6/7-DOF,
 * absolute joint commands, sampled TCP displacement and rewards).
 */
export function serializeEpisodeToNpz(episode: RecordedEpisode): Uint8Array {
  const T = episode.frames.length;
  const nArms = episode.frames[0].arms.length;
  const dof = episode.frames[0].arms[0].jointPositions.length;
  const stateDim = episode.meta.stateDim;
  const actionDim = episode.meta.actionDim;
  const deltaDim = episode.meta.deltaActionDim;

  const timestamps = new Float64Array(T);
  const obsState = new Float32Array(T * stateDim);
  const actions = new Float32Array(T * actionDim);
  const actionDelta = new Float32Array(T * deltaDim);
  const jointPos = new Float32Array(T * nArms * dof);
  const jointVel = new Float32Array(T * nArms * dof);
  const eePoses = new Float32Array(T * nArms * 7);
  const gripperCmds = new Float32Array(T * nArms);
  const rewards = new Float32Array(T);

  for (let t = 0; t < T; t++) {
    const fr = episode.frames[t];
    timestamps[t] = fr.timestampMs;
    rewards[t] = fr.reward;

    obsState.set(flattenStateVector(fr), t * stateDim);
    actions.set(flattenActionVector(fr), t * actionDim);
    actionDelta.set(flattenDeltaActionVector(fr), t * deltaDim);

    for (let a = 0; a < nArms; a++) {
      const arm = fr.arms[a];
      jointPos.set(arm.jointPositions, (t * nArms + a) * dof);
      jointVel.set(arm.jointVelocities, (t * nArms + a) * dof);
      eePoses.set(
        [
          arm.eePosition.x,
          arm.eePosition.y,
          arm.eePosition.z,
          arm.eeQuaternion.x,
          arm.eeQuaternion.y,
          arm.eeQuaternion.z,
          arm.eeQuaternion.w,
        ],
        (t * nArms + a) * 7,
      );
      gripperCmds[t * nArms + a] = arm.gripperCommand;
    }
  }

  const { stateNames, actionNames, deltaActionNames } = buildFeatureNames(episode);
  const metaJson = JSON.stringify(
    {
      ...episode.meta,
      state_feature_names: stateNames,
      action_feature_names: actionNames,
      delta_action_feature_names: deltaActionNames,
    },
    null,
    2,
  );

  return buildNpzArchive(
    {
      sample_id: encodeNpy(
        Float64Array.from(episode.frames, (f) => f.sampleId ?? f.stepIndex),
        [T],
        '<f8',
      ),
      session_time_ms: encodeNpy(
        Float64Array.from(episode.frames, (f) => f.sessionMs ?? f.timestampMs),
        [T],
        '<f8',
      ),
      task_success: encodeNpy(
        Float32Array.from(episode.frames, (f) => Number(f.taskSuccess)),
        [T],
        '<f4',
      ),
      tracking_valid: encodeNpy(
        Float32Array.from(
          episode.frames.flatMap((f) => [
            Number(!!f.tracking?.left?.observed),
            Number(!!f.tracking?.right?.observed),
          ]),
        ),
        [T, 2],
        '<f4',
      ),
      joint_accelerations: encodeNpy(
        Float32Array.from(
          episode.frames.flatMap((f) => f.arms.flatMap((a) => a.jointAccelerations ?? Array(dof).fill(0))),
        ),
        [T, nArms, dof],
        '<f4',
      ),
      timestamps_ms: encodeNpy(timestamps, [T], '<f8'),
      observation_state: encodeNpy(obsState, [T, stateDim], '<f4'),
      action: encodeNpy(actions, [T, actionDim], '<f4'),
      action_delta: encodeNpy(actionDelta, [T, deltaDim], '<f4'),
      joint_positions: encodeNpy(jointPos, [T, nArms, dof], '<f4'),
      joint_velocities: encodeNpy(jointVel, [T, nArms, dof], '<f4'),
      ee_poses: encodeNpy(eePoses, [T, nArms, 7], '<f4'),
      gripper_commands: encodeNpy(gripperCmds, [T, nArms], '<f4'),
      rewards: encodeNpy(rewards, [T], '<f4'),
    },
    {
      'metadata.json': textEncoder.encode(metaJson),
    },
  );
}

/**
 * Serializes RecordedEpisode into WebHand JSON Lines (.jsonl).
 */
export function serializeEpisodeToJsonl(episode: RecordedEpisode): Uint8Array {
  const lines: string[] = [];
  const total = episode.frames.length;

  for (let i = 0; i < total; i++) {
    const fr = episode.frames[i];
    const record = {
      episode_id: episode.meta.episodeId,
      step_index: fr.stepIndex,
      sample_id: fr.sampleId,
      session_time_ms: fr.sessionMs,
      available_ms: fr.availableMs,
      clutch: fr.clutch,
      subtask: fr.subtask,
      timestamp_ms: fr.timestampMs,
      dt_ms: fr.dtMs,
      is_first: i === 0,
      is_last: i === total - 1,
      is_terminal: i === total - 1 && episode.meta.reason !== 'segment' && fr.taskSuccess,
      reward: fr.reward,
      task_success: fr.taskSuccess,
      scene_id: fr.sceneId,
      dof: fr.dof,
      embodiment: episode.meta.embodiment,
      language_instruction: fr.languageInstruction || episode.meta.languageInstruction,
      input_time_ms: fr.inputTimeMs,
      control_mode: fr.controlMode,
      observation: {
        hand_tracking: fr.tracking,
        articulated: fr.articulated,
        image_refs: fr.images,
        image_times_ms: fr.imageTimes,
        camera_poses: fr.cameraPoses,
        state: flattenStateVector(fr),
        arms: fr.arms,
        objects: fr.objects,
        image_exterior: fr.imageExteriorRef ?? null,
        image_wrist: fr.imageWristRef ?? null,
      },
      action: flattenActionVector(fr),
      action_delta: flattenDeltaActionVector(fr),
      recognized_digits: fr.recognizedDigits,
    };
    lines.push(JSON.stringify(record));
  }
  return textEncoder.encode(lines.join('\n') + '\n');
}

/**
 * Serializes RecordedEpisode into clean tabular CSV.
 */
export function serializeEpisodeToCsv(episode: RecordedEpisode): Uint8Array {
  const { stateNames, actionNames, deltaActionNames } = buildFeatureNames(episode);
  const header = [
    'step_index',
    'timestamp_ms',
    'dt_ms',
    'reward',
    'task_success',
    ...stateNames,
    ...actionNames,
    ...deltaActionNames,
    'image_exterior',
    'image_wrist',
  ];
  const rows: string[] = [header.join(',')];

  for (const fr of episode.frames) {
    const sv = flattenStateVector(fr).map((n) => n.toFixed(5));
    const av = flattenActionVector(fr).map((n) => n.toFixed(5));
    const dv = flattenDeltaActionVector(fr).map((n) => n.toFixed(5));
    rows.push(
      [
        String(fr.stepIndex),
        fr.timestampMs.toFixed(3),
        fr.dtMs.toFixed(3),
        fr.reward.toFixed(3),
        fr.taskSuccess ? '1' : '0',
        ...sv,
        ...av,
        ...dv,
        fr.imageExteriorRef ?? '',
        fr.imageWristRef ?? '',
      ].join(','),
    );
  }
  return textEncoder.encode(rows.join('\n') + '\n');
}

/**
 * Packages a full LeRobot v2-compatible multi-modal VLA dataset bundle (.zip)
 * with fixed third-person exterior RGB + wrist eye-in-hand RGB + NPZ/JSONL + metadata.
 */
export function serializeEpisodeToLeRobotZip(episode: RecordedEpisode): Uint8Array {
  const { stateNames, actionNames, deltaActionNames } = buildFeatureNames(episode);
  const epId = episode.meta.episodeId;

  const features: Record<string, unknown> = {
    'observation.state': {
      dtype: 'float32',
      shape: [episode.meta.stateDim],
      names: stateNames,
    },
    action: {
      dtype: 'float32',
      shape: [episode.meta.actionDim],
      names: actionNames,
    },
    action_delta: {
      dtype: 'float32',
      shape: [episode.meta.deltaActionDim],
      names: deltaActionNames,
    },
    reward: {
      dtype: 'float32',
      shape: [1],
    },
  };

  if (episode.meta.includeImages) {
    features['observation.images.exterior'] = {
      dtype: 'image',
      shape: [episode.meta.imageHeight, episode.meta.imageWidth, 3],
      names: ['height', 'width', 'channel'],
    };
  }
  if (episode.meta.includeWristImage) {
    features['observation.images.wrist'] = {
      dtype: 'image',
      shape: [episode.meta.imageHeight, episode.meta.imageWidth, 3],
      names: ['height', 'width', 'channel'],
    };
  }

  addCameras(features, episode);
  const infoJson = {
    codebase_version: 'webhand-6',
    convention:
      'SI, Y up, quaternion xyzw. Delta: previous saved state to current, world rotation vector, current gripper command. Camera: fx fy cx cy + column-major OpenGL camera-to-world.',
    robot_type: episode.meta.embodiment,
    dof: episode.meta.dof,
    fps: episode.meta.targetHz,
    effective_fps: episode.meta.effectiveHz,
    metadata: episode.meta,
    total_episodes: 1,
    total_frames: episode.meta.totalSteps,
    total_tasks: 1,
    task_success: episode.meta.taskSuccess,
    features,
    created_at: episode.meta.createdAtIso,
  };

  const tasksJsonl =
    JSON.stringify({
      task_index: 0,
      task: episode.meta.languageInstruction,
    }) + '\n';

  const episodesJsonl =
    JSON.stringify({
      metadata: episode.meta,
      episode_index: 0,
      episode_id: epId,
      tasks: [episode.meta.languageInstruction],
      length: episode.meta.totalSteps,
      duration_sec: episode.meta.durationSec,
      scene_id: episode.meta.sceneId,
      dof: episode.meta.dof,
      task_success: episode.meta.taskSuccess,
      final_reward: episode.meta.finalReward,
    }) + '\n';

  const files: Record<string, Uint8Array> = {
    'meta/info.json': textEncoder.encode(JSON.stringify(infoJson, null, 2)),
    'meta/tasks.jsonl': textEncoder.encode(tasksJsonl),
    'meta/episodes.jsonl': textEncoder.encode(episodesJsonl),
    [`data/chunk-000/${epId}.jsonl`]: serializeEpisodeToJsonl(episode),
    [`data/chunk-000/${epId}.npz`]: serializeEpisodeToNpz(episode),
  };

  for (const [relPath, jpgBytes] of episode.images.entries()) {
    files[relPath] = jpgBytes;
  }

  return zipSync(files, { level: 1 });
}

/**
 * Packages an entire queue of multiple episodes into one unified WebHand V6 dataset (.zip).
 */
export function serializeMultiEpisodeDatasetZip(episodes: RecordedEpisode[]): Uint8Array {
  if (episodes.length === 1) return serializeEpisodeToLeRobotZip(episodes[0]);
  if (!episodes.length || groupEpisodes(episodes).length !== 1) throw Error('Incompatible recording schemas');
  const first = episodes[0];
  const { stateNames, actionNames, deltaActionNames } = buildFeatureNames(first);

  const uniqueTasks: string[] = [];
  const taskMap = new Map<string, number>();
  for (const ep of episodes) {
    if (!taskMap.has(ep.meta.languageInstruction)) {
      taskMap.set(ep.meta.languageInstruction, uniqueTasks.length);
      uniqueTasks.push(ep.meta.languageInstruction);
    }
  }

  const totalFrames = episodes.reduce((s, e) => s + e.meta.totalSteps, 0);
  const features: Record<string, unknown> = {
    'observation.state': { dtype: 'float32', shape: [first.meta.stateDim], names: stateNames },
    action: { dtype: 'float32', shape: [first.meta.actionDim], names: actionNames },
    action_delta: { dtype: 'float32', shape: [first.meta.deltaActionDim], names: deltaActionNames },
    reward: { dtype: 'float32', shape: [1] },
  };
  if (episodes.some((e) => e.meta.includeImages)) {
    features['observation.images.exterior'] = {
      dtype: 'image',
      shape: [first.meta.imageHeight, first.meta.imageWidth, 3],
      names: ['height', 'width', 'channel'],
    };
  }
  if (episodes.some((e) => e.meta.includeWristImage)) {
    features['observation.images.wrist'] = {
      dtype: 'image',
      shape: [first.meta.imageHeight, first.meta.imageWidth, 3],
      names: ['height', 'width', 'channel'],
    };
  }

  addCameras(features, first);
  const infoJson = {
    codebase_version: 'webhand-6',
    convention:
      'SI, Y up, quaternion xyzw. Delta: previous saved state to current, world rotation vector, current gripper command. Camera: fx fy cx cy + column-major OpenGL camera-to-world.',
    robot_type: first.meta.embodiment,
    dof: first.meta.dof,
    fps: first.meta.targetHz,
    total_episodes: episodes.length,
    total_frames: totalFrames,
    total_tasks: uniqueTasks.length,
    success_rate: Number(
      (episodes.filter((e) => e.meta.taskSuccess).length / Math.max(1, episodes.length)).toFixed(3),
    ),
    features,
    created_at: new Date().toISOString(),
  };

  const tasksJsonl =
    uniqueTasks.map((task, idx) => JSON.stringify({ task_index: idx, task })).join('\n') + '\n';

  const episodesJsonl =
    episodes
      .map((ep, idx) =>
        JSON.stringify({
          metadata: ep.meta,
          episode_index: idx,
          episode_id: ep.meta.episodeId,
          tasks: [ep.meta.languageInstruction],
          length: ep.meta.totalSteps,
          duration_sec: ep.meta.durationSec,
          scene_id: ep.meta.sceneId,
          dof: ep.meta.dof,
          task_success: ep.meta.taskSuccess,
          final_reward: ep.meta.finalReward,
          smoothness_score: ep.meta.smoothnessScore,
        }),
      )
      .join('\n') + '\n';

  const files: Record<string, Uint8Array> = {
    'meta/info.json': textEncoder.encode(JSON.stringify(infoJson, null, 2)),
    'meta/tasks.jsonl': textEncoder.encode(tasksJsonl),
    'meta/episodes.jsonl': textEncoder.encode(episodesJsonl),
  };

  for (const ep of episodes) {
    const epId = ep.meta.episodeId;
    files[`data/chunk-000/${epId}.jsonl`] = serializeEpisodeToJsonl(ep);
    files[`data/chunk-000/${epId}.npz`] = serializeEpisodeToNpz(ep);
    for (const [relPath, jpgBytes] of ep.images.entries()) {
      files[relPath] = jpgBytes;
    }
  }

  return zipSync(files, { level: 1 });
}

function addCameras(features: Record<string, unknown>, ep: RecordedEpisode) {
  for (const k of ep.meta.cameraNames ?? [])
    if (k === 'depth_mm')
      features['observation.depth_mm'] = {
        dtype: 'uint16-le',
        shape: [ep.meta.imageHeight, ep.meta.imageWidth],
        unit: 'mm',
        invalid: 0,
      };
    else
      features['observation.images.' + k] = {
        dtype: 'image',
        shape: [ep.meta.imageHeight, ep.meta.imageWidth, 3],
        names: ['height', 'width', 'channel'],
      };
}
export function groupEpisodes(eps: RecordedEpisode[]) {
  const groups = new Map<string, RecordedEpisode[]>();
  for (const e of eps) {
    const m = e.meta;
    const key = JSON.stringify([
      m.schemaVersion,
      m.environment?.rgbHz,
      m.embodiment,
      m.dof,
      m.armNames,
      m.stateDim,
      m.actionDim,
      m.targetHz,
      m.imageWidth,
      m.imageHeight,
      m.cameraNames,
      m.includeImages,
      m.environment?.physics,
    ]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(e);
  }
  return [...groups.values()];
}
async function packed(eps: RecordedEpisode[]): Promise<Uint8Array> {
  await Promise.all(eps.map((ep) => ready.get(ep)));
  const worker = new Worker(new URL('./package.worker.ts', import.meta.url), { type: 'module' });
  return new Promise((resolve, reject) => {
    worker.onmessage = ({ data }) => {
      worker.terminate();
      if (data.error) reject(new Error(data.error));
      else resolve(new Uint8Array(data));
    };
    worker.onerror = (e) => {
      worker.terminate();
      reject(Error(e.message));
    };
    worker.postMessage(eps);
  });
}
export interface SaveResult {
  filename: string;
  byteLength: number;
  savedToFolder: string | null;
}

export async function exportMultiEpisodeDataset(
  episodes: RecordedEpisode[],
  dirHandle: FileSystemDirectoryHandleLike | null,
): Promise<SaveResult> {
  const bytes = await packed(episodes);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 23);
  const first = episodes[0];
  const label = groupEpisodes(episodes).length > 1 ? 'mixed-groups' : first.meta.sceneId;
  const filename = `webhand_dataset_${label}_${first.meta.dof}dof_${episodes.length}eps_${first.meta.episodeId}_${stamp}.zip`;

  if (dirHandle) {
    try {
      const fh = await dirHandle.getFileHandle(filename, { create: true });
      const w = await fh.createWritable();
      await w.write(bytes);
      await w.close();
      return { filename, byteLength: bytes.byteLength, savedToFolder: dirHandle.name };
    } catch {
      // Fallback
    }
  }

  const safeCopy = new Uint8Array(bytes.byteLength);
  safeCopy.set(bytes);
  const blob = new Blob([safeCopy.buffer], { type: 'application/zip' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  return { filename, byteLength: bytes.byteLength, savedToFolder: null };
}

export async function exportEpisode(
  episode: RecordedEpisode,
  format: ExportFormat,
  dirHandle: FileSystemDirectoryHandleLike | null,
): Promise<SaveResult> {
  await ready.get(episode);
  const stamp = episode.meta.createdAtIso.replace(/[:.]/g, '-').slice(0, 23);
  const baseName = `webhand_${episode.meta.sceneId}_${episode.meta.dof}dof_${episode.meta.targetHz}hz_${episode.meta.episodeId}_${stamp}`;

  let bytes: Uint8Array;
  let ext: string;
  let mime: string;

  if (format === 'lerobot-zip') {
    bytes = await packed([episode]);
    ext = 'zip';
    mime = 'application/zip';
  } else if (format === 'npz') {
    bytes = serializeEpisodeToNpz(episode);
    ext = 'npz';
    mime = 'application/octet-stream';
  } else if (format === 'jsonl') {
    bytes = serializeEpisodeToJsonl(episode);
    ext = 'jsonl';
    mime = 'application/x-ndjson';
  } else {
    bytes = serializeEpisodeToCsv(episode);
    ext = 'csv';
    mime = 'text/csv;charset=utf-8';
  }

  const filename = `${baseName}.${ext}`;

  if (dirHandle) {
    try {
      const fileHandle = await dirHandle.getFileHandle(filename, { create: true });
      const writable = await fileHandle.createWritable();
      await writable.write(bytes);
      await writable.close();
      return { filename, byteLength: bytes.byteLength, savedToFolder: dirHandle.name };
    } catch {
      // Fallback to browser download
    }
  }

  const safeCopy = new Uint8Array(bytes.byteLength);
  safeCopy.set(bytes);
  const blob = new Blob([safeCopy.buffer], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);

  return { filename, byteLength: bytes.byteLength, savedToFolder: null };
}
