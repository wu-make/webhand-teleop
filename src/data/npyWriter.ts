import { zipSync } from 'fflate';

export type NpyDtype = '<f4' | '<f8' | '<i4';

/**
 * Encodes a numeric TypedArray into a standard NumPy .npy (v1.0) binary buffer.
 * Compatible with `numpy.load()` across all Python / PyTorch / JAX environments.
 */
export function encodeNpy(
  data: Float32Array | Float64Array | Int32Array,
  shape: number[],
  dtype: NpyDtype
): Uint8Array {
  const shapeStr =
    shape.length === 1 ? `(${shape[0]},)` : `(${shape.join(', ')})`;
  const headerObj = `{'descr': '${dtype}', 'fortran_order': False, 'shape': ${shapeStr}, }`;

  // Magic (6) + version (2) + header_len (2) = 10 bytes preamble
  // Total preamble + header + newline must be divisible by 64 bytes
  const encoder = new TextEncoder();
  const baseHeaderBytes = encoder.encode(headerObj);
  const preambleLen = 10;
  const unpaddedLen = preambleLen + baseHeaderBytes.length + 1; // +1 for '\n'
  const paddingLen = (64 - (unpaddedLen % 64)) % 64;
  const headerLen = baseHeaderBytes.length + paddingLen + 1;

  const rawBytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  const out = new Uint8Array(preambleLen + headerLen + rawBytes.length);

  // Magic string: \x93NUMPY
  out[0] = 0x93;
  out[1] = 0x4e; // N
  out[2] = 0x55; // U
  out[3] = 0x4d; // M
  out[4] = 0x50; // P
  out[5] = 0x59; // Y
  // Format version 1.0
  out[6] = 1;
  out[7] = 0;
  // Little-endian uint16 header length
  out[8] = headerLen & 0xff;
  out[9] = (headerLen >> 8) & 0xff;

  out.set(baseHeaderBytes, preambleLen);
  for (let i = 0; i < paddingLen; i++) {
    out[preambleLen + baseHeaderBytes.length + i] = 0x20; // ASCII space
  }
  out[preambleLen + baseHeaderBytes.length + paddingLen] = 0x0a; // '\n'
  out.set(rawBytes, preambleLen + headerLen);

  return out;
}

/**
 * Packages multiple named .npy arrays (and optional metadata JSON) into a standard .npz archive.
 */
export function buildNpzArchive(
  arrays: Record<string, Uint8Array>,
  extraFiles?: Record<string, Uint8Array>
): Uint8Array {
  const entries: Record<string, Uint8Array> = {};
  for (const [key, buf] of Object.entries(arrays)) {
    const filename = key.endsWith('.npy') ? key : `${key}.npy`;
    entries[filename] = buf;
  }
  if (extraFiles) {
    for (const [name, buf] of Object.entries(extraFiles)) {
      entries[name] = buf;
    }
  }
  return zipSync(entries, { level: 0 });
}
