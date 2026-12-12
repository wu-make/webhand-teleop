/**
 * One-click 3D viewport video recorder using native MediaRecorder + captureStream.
 * Exports shareable .webm clips directly from the Three.js WebGL canvas.
 */
export class CanvasVideoRecorder {
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private recording = false;

  public isSupported(): boolean {
    return typeof MediaRecorder !== 'undefined';
  }

  public isRecording(): boolean {
    return this.recording;
  }

  public start(canvas: HTMLCanvasElement, onFinished: (filename: string, sizeBytes: number) => void): boolean {
    if (!this.isSupported() || this.recording) return false;
    const stream = canvas.captureStream(30);
    const mimeCandidates = [
      'video/webm;codecs=vp9',
      'video/webm;codecs=vp8',
      'video/webm',
    ];
    const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) ?? '';

    this.chunks = [];
    this.recorder = mimeType
      ? new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 4_500_000 })
      : new MediaRecorder(stream);

    this.recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) this.chunks.push(e.data);
    };

    this.recorder.onstop = () => {
      this.recording = false;
      const blob = new Blob(this.chunks, { type: mimeType || 'video/webm' });
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const filename = `webhand_demo_${stamp}.webm`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      onFinished(filename, blob.size);
    };

    this.recorder.start(250);
    this.recording = true;
    return true;
  }

  public stop(): void {
    if (this.recorder && this.recording) {
      this.recorder.stop();
    }
  }
}
