let canvas: OffscreenCanvas;
self.onmessage = async ({ data: { data, w, h, id } }) => {
  try {
    if (!canvas || canvas.width !== w || canvas.height !== h) canvas = new OffscreenCanvas(w, h);
    const ctx = canvas.getContext('2d')!;
    const img = ctx.createImageData(w, h);
    for (let i = 0; i < h; i++) img.data.set(data.subarray(i * w * 4, (i + 1) * w * 4), (h - 1 - i) * w * 4);
    ctx.putImageData(img, 0, 0);
    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.87 });
    const bytes = await blob.arrayBuffer();
    (self as unknown as Worker).postMessage({ id, bytes }, [bytes]);
  } catch {
    self.postMessage({ id, bytes: null });
  }
};
