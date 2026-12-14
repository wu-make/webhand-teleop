import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';

let detector: HandLandmarker;
self.onmessage = async ({ data }) => {
  const { base, bitmap, at, session } = data;
  try {
    if (base) {
      const files = await FilesetResolver.forVisionTasks(base + 'wasm');
      detector = await HandLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetPath: base + 'hand_landmarker.task', delegate: 'CPU' },
        runningMode: 'VIDEO',
        numHands: 2,
        minHandDetectionConfidence: 0.52,
        minHandPresenceConfidence: 0.5,
        minTrackingConfidence: 0.48,
      });
      self.postMessage({ ready: true });
    } else {
      const start = performance.now();
      const { landmarks, worldLandmarks, handedness } = detector.detectForVideo(bitmap, at);
      self.postMessage({
        at,
        session,
        result: { landmarks, worldLandmarks, handedness },
        ms: performance.now() - start,
      });
    }
  } catch (err) {
    self.postMessage({ error: String(err) });
  } finally {
    bitmap?.close();
  }
};
