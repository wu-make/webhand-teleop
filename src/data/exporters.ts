import { zipSync } from 'fflate';
import type { ExportFormat, RecordedEpisode, TelemetryFrame } from '../types';
import { buildNpzArchive, encodeNpy } from './npyWriter';

// Minimal TypeScript interfaces for the browser File System Access API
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
    showSaveFilePicker?: (opts?: {
      suggestedName?: string;
      types?: Array<{ description: string; accept: Record<string, string[]> }>;
    }) => Promise<FileSystemFileHandleLike>;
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
      arm.eeQuaternion.w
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
      vec.push(...arm.handJoints);
    }
  }
  return vec;
}

function buildFeatureNames(episode: RecordedEpisode): { stateNames: string[]; actionNames: string[] } {
  const first = episode.frames[0];
  const stateNames: string[] = [];
  const actionNames: string[] = [];
  for (const arm of first.arms) {
    const p = arm.id;
    for (let i = 1; i <= 6; i++) stateNames.push(`${p}.q${i}`);
    for (let i = 1; i <= 6; i++) stateNames.push(`${p}.dq${i}`);
    stateNames.push(
      `${p}.ee_x`, `${p}.ee_y`, `${p}.ee_z`,
      `${p}.ee_qx`, `${p}.ee_qy`, `${p}.ee_qz`, `${p}.ee_qw`,
      `${p}.gripper_state`
    );
    for (let i = 0; i < arm.handJoints.length; i++) stateNames.push(`${p}.hand_j${i}`);

    for (let i = 1; i <= 6; i++) actionNames.push(`${p}.target_q${i}`);
    actionNames.push(`${p}.gripper_cmd`);
    for (let i = 0; i < arm.handJoints.length; i++) actionNames.push(`${p}.target_hand_j${i}`);
  }
  return { stateNames, actionNames };
}

/**
 * Serializes RecordedEpisode into genuine NumPy .npz binary bytes.
 */
export function serializeEpisodeToNpz(episode: RecordedEpisode): Uint8Array {
  const T = episode.frames.length;
  const nArms = episode.frames[0].arms.length;
  const stateDim = episode.meta.stateDim;
  const actionDim = episode.meta.actionDim;

  const timestamps = new Float64Array(T);
  const obsState = new Float32Array(T * stateDim);
  const actions = new Float32Array(T * actionDim);
  const jointPos = new Float32Array(T * nArms * 6);
  const jointVel = new Float32Array(T * nArms * 6);
  const eePoses = new Float32Array(T * nArms * 7);
  const gripperCmds = new Float32Array(T * nArms);

  for (let t = 0; t < T; t++) {
    const fr = episode.frames[t];
    timestamps[t] = fr.timestampMs;

    const sv = flattenStateVector(fr);
    obsState.set(sv, t * stateDim);

    const av = flattenActionVector(fr);
    actions.set(av, t * actionDim);

    for (let a = 0; a < nArms; a++) {
      const arm = fr.arms[a];
      jointPos.set(arm.jointPositions, (t * nArms + a) * 6);
      jointVel.set(arm.jointVelocities, (t * nArms + a) * 6);
      eePoses.set(
        [
          arm.eePosition.x, arm.eePosition.y, arm.eePosition.z,
          arm.eeQuaternion.x, arm.eeQuaternion.y, arm.eeQuaternion.z, arm.eeQuaternion.w,
        ],
        (t * nArms + a) * 7
      );
      gripperCmds[t * nArms + a] = arm.gripperCommand;
    }
  }

  const { stateNames, actionNames } = buildFeatureNames(episode);
  const metaJson = JSON.stringify(
    {
      ...episode.meta,
      state_feature_names: stateNames,
      action_feature_names: actionNames,
    },
    null,
    2
  );

  return buildNpzArchive(
    {
      timestamps_ms: encodeNpy(timestamps, [T], '<f8'),
      observation_state: encodeNpy(obsState, [T, stateDim], '<f4'),
      action: encodeNpy(actions, [T, actionDim], '<f4'),
      joint_positions: encodeNpy(jointPos, [T, nArms, 6], '<f4'),
      joint_velocities: encodeNpy(jointVel, [T, nArms, 6], '<f4'),
      ee_poses: encodeNpy(eePoses, [T, nArms, 7], '<f4'),
      gripper_commands: encodeNpy(gripperCmds, [T, nArms], '<f4'),
    },
    {
      'metadata.json': textEncoder.encode(metaJson),
    }
  );
}

/**
 * Serializes RecordedEpisode into RLDS / HuggingFace-ready JSON Lines (.jsonl).
 */
export function serializeEpisodeToJsonl(episode: RecordedEpisode): Uint8Array {
  const lines: string[] = [];
  for (const fr of episode.frames) {
    const record = {
      episode_id: episode.meta.episodeId,
      step_index: fr.stepIndex,
      timestamp_ms: fr.timestampMs,
      dt_ms: fr.dtMs,
      scene_id: fr.sceneId,
      embodiment: episode.meta.embodiment,
      language_instruction: fr.languageInstruction || episode.meta.languageInstruction,
      observation: {
        state: flattenStateVector(fr),
        arms: fr.arms,
        objects: fr.objects,
        image_top: fr.imageRef ?? null,
      },
      action: flattenActionVector(fr),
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
  const { stateNames, actionNames } = buildFeatureNames(episode);
  const header = ['step_index', 'timestamp_ms', 'dt_ms', ...stateNames, ...actionNames, 'image_ref'];
  const rows: string[] = [header.join(',')];

  for (const fr of episode.frames) {
    const sv = flattenStateVector(fr).map((n) => n.toFixed(5));
    const av = flattenActionVector(fr).map((n) => n.toFixed(5));
    rows.push([
      String(fr.stepIndex),
      fr.timestampMs.toFixed(3),
      fr.dtMs.toFixed(3),
      ...sv,
      ...av,
      fr.imageRef ?? '',
    ].join(','));
  }
  return textEncoder.encode(rows.join('\n') + '\n');
}

/**
 * Packages a full LeRobot-compatible multi-modal VLA dataset bundle (.zip)
 * containing meta/info.json, meta/tasks.jsonl, meta/episodes.jsonl,
 * data/chunk-000/episode_XXXXXX.{jsonl,npz}, and captured RGB observation frames.
 */
export function serializeEpisodeToLeRobotZip(episode: RecordedEpisode): Uint8Array {
  const { stateNames, actionNames } = buildFeatureNames(episode);
  const epId = episode.meta.episodeId;

  const infoJson = {
    codebase_version: 'v2.0-webhand',
    robot_type: episode.meta.embodiment,
    fps: episode.meta.targetHz,
    effective_fps: episode.meta.effectiveHz,
    total_episodes: 1,
    total_frames: episode.meta.totalSteps,
    total_tasks: 1,
    features: {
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
      ...(episode.meta.includeImages
        ? {
            'observation.images.top': {
              dtype: 'image',
              shape: [episode.meta.imageHeight, episode.meta.imageWidth, 3],
              names: ['height', 'width', 'channel'],
            },
          }
        : {}),
    },
    created_at: episode.meta.createdAtIso,
  };

  const tasksJsonl = JSON.stringify({
    task_index: 0,
    task: episode.meta.languageInstruction,
  }) + '\n';

  const episodesJsonl = JSON.stringify({
    episode_index: 0,
    episode_id: epId,
    tasks: [episode.meta.languageInstruction],
    length: episode.meta.totalSteps,
    duration_sec: episode.meta.durationSec,
    scene_id: episode.meta.sceneId,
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

export interface SaveResult {
  filename: string;
  byteLength: number;
  savedToFolder: string | null;
}

export async function exportEpisode(
  episode: RecordedEpisode,
  format: ExportFormat,
  dirHandle: FileSystemDirectoryHandleLike | null
): Promise<SaveResult> {
  const stamp = episode.meta.createdAtIso.replace(/[:.]/g, '-').slice(0, 19);
  const baseName = `webhand_${episode.meta.sceneId}_${episode.meta.targetHz}hz_${episode.meta.episodeId}_${stamp}`;

  let bytes: Uint8Array;
  let ext: string;
  let mime: string;

  if (format === 'lerobot-zip') {
    bytes = serializeEpisodeToLeRobotZip(episode);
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

  // 1. If user chose a local folder via File System Access API, write directly there
  if (dirHandle) {
    try {
      const fileHandle = await dirHandle.getFileHandle(filename, { create: true });
      const writable = await fileHandle.createWritable();
      await writable.write(bytes);
      await writable.close();
      return { filename, byteLength: bytes.byteLength, savedToFolder: dirHandle.name };
    } catch {
      // Fall through to Save File Picker / standard download if folder permission expired
    }
  }

  // 2. Fallback to standard browser download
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
