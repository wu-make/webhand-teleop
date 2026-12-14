import * as THREE from 'three';
export interface Capture {
  cameras: string[];
  poses: Record<string, number[]>;
  result: Promise<Record<string, Uint8Array>>;
}
export class CaptureRig {
  width = 320;
  height = 180;
  overhead = false;
  depth = false;
  private depthMaterial = new THREE.ShaderMaterial({
    vertexShader:
      'varying float z;void main(){vec4 p=modelViewMatrix*vec4(position,1.);z=-p.z;gl_Position=projectionMatrix*p;}',
    fragmentShader:
      'varying float z;void main(){float d=floor(clamp(z*1000.,1.,65535.)+.5);gl_FragColor=vec4(floor(d/256.),mod(d,256.),0.,255.)/255.;}',
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  private depthTarget?: THREE.WebGLRenderTarget;
  private busy = 0;
  private target?: THREE.WebGLRenderTarget;
  private worker?: Worker;
  private serial = 0;
  private jobs = new Map<number, (b: Uint8Array) => void>();
  private top = new THREE.PerspectiveCamera(54, 16 / 9, 0.03, 10);
  constructor() {
    this.top.position.set(0, 1.4, 0.15);
    this.top.up.set(0, 0, -1);
    this.top.lookAt(0, 0, 0.15);
  }
  get size() {
    return [this.width, this.height];
  }
  resize(w: number, h: number) {
    this.width = w;
    this.height = h;
    this.target?.dispose();
    this.depthTarget?.dispose();
    this.depthTarget = undefined;
    this.target = undefined;
  }
  dispose() {
    this.depthMaterial.dispose();
    this.depthTarget?.dispose();
    this.target?.dispose();
    this.worker?.terminate();
    this.drain();
  }
  private drain() {
    for (const cb of this.jobs.values()) cb(new Uint8Array());
    this.jobs.clear();
  }
  private async jpeg(data: Uint8Array<ArrayBuffer>, w: number, h: number) {
    if (
      typeof OffscreenCanvas !== 'undefined' &&
      'convertToBlob' in OffscreenCanvas.prototype &&
      typeof Worker !== 'undefined'
    ) {
      if (!this.worker) {
        this.worker = new Worker(new URL('./encoder.worker.ts', import.meta.url));
        this.worker.onmessage = ({ data: { id, bytes } }) => {
          this.jobs.get(id)?.(new Uint8Array(bytes));
          this.jobs.delete(id);
        };
        this.worker.onerror = () => {
          this.worker?.terminate();
          this.worker = undefined;
          this.drain();
        };
      }
      const id = ++this.serial;
      return new Promise<Uint8Array>((resolve) => {
        const timer = setTimeout(() => {
          if (this.jobs.delete(id)) resolve(new Uint8Array());
        }, 12000);
        this.jobs.set(id, (bytes) => {
          clearTimeout(timer);
          resolve(bytes);
        });
        try {
          this.worker!.postMessage({ id, data, w, h }, [data.buffer]);
        } catch {
          this.jobs.delete(id);
          clearTimeout(timer);
          resolve(new Uint8Array());
        }
      });
    }
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d')!;
    const img = ctx.createImageData(w, h);
    for (let i = 0; i < h; i++) img.data.set(data.subarray(i * w * 4, (i + 1) * w * 4), (h - 1 - i) * w * 4);
    ctx.putImageData(img, 0, 0);
    const b = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', 0.87));
    return b ? new Uint8Array(await b.arrayBuffer()) : new Uint8Array();
  }
  capture(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    cams: Record<string, THREE.PerspectiveCamera>,
  ): Capture {
    if (this.overhead) cams.top = this.top;
    if (this.depth) cams.depth_mm = cams.exterior;
    const cameras = Object.keys(cams),
      poses: Record<string, number[]> = {};
    if (
      this.busy >=
      Math.min(15, Math.max(2, Math.floor(32000000 / (this.width * this.height * cameras.length * 4))))
    )
      return { cameras, poses, result: Promise.resolve({}) };
    const w = this.width,
      h = this.height;
    this.target ??= new THREE.WebGLRenderTarget(w, h, {
      generateMipmaps: false,
      colorSpace: THREE.SRGBColorSpace,
    });
    if (this.depth) this.depthTarget ??= new THREE.WebGLRenderTarget(w, h, { generateMipmaps: false });
    const colorTarget = this.target;
    this.busy++;
    const work = cameras.map(async (name) => {
      const camera = cams[name],
        old = renderer.getRenderTarget(),
        aspect = camera.aspect,
        pixels = new Uint8Array(w * h * 4);
      const depth = name === 'depth_mm';
      const rt = depth ? this.depthTarget! : colorTarget;
      const material = scene.overrideMaterial,
        bg = scene.background;
      let pending: Promise<unknown>;
      try {
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        if (depth) {
          scene.overrideMaterial = this.depthMaterial;
          scene.background = new THREE.Color(0);
        }
        renderer.setRenderTarget(rt);
        renderer.render(scene, camera);
        const f = (h * 0.5) / Math.tan((camera.fov * Math.PI) / 360);
        poses[name] = [f, f, w / 2, h / 2, ...camera.matrixWorld.elements];
        pending = renderer.readRenderTargetPixelsAsync(rt, 0, 0, w, h, pixels);
      } finally {
        scene.overrideMaterial = material;
        scene.background = bg;
        renderer.setRenderTarget(old);
        camera.aspect = aspect;
        camera.updateProjectionMatrix();
      }
      await pending;
      if (depth) {
        const raw = new Uint8Array(w * h * 2);
        for (let y = 0; y < h; y++)
          for (let x = 0; x < w; x++) {
            const i = (y * w + x) * 4,
              j = ((h - 1 - y) * w + x) * 2;
            raw[j] = pixels[i + 1];
            raw[j + 1] = pixels[i];
          }
        return [name, raw] as const;
      }
      return [name, await this.jpeg(pixels, w, h)] as const;
    });
    return {
      cameras,
      poses,
      result: Promise.allSettled(work)
        .then((results) => {
          const out: Record<string, Uint8Array> = {};
          for (const r of results)
            if (r.status === 'fulfilled' && r.value[1].length) out[r.value[0]] = r.value[1];
          return out;
        })
        .finally(() => {
          this.busy--;
        }),
    };
  }
}
