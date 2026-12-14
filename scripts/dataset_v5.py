"""Validate WebHand bundles, write standard local datasets, or fit a tiny BC baseline."""
import argparse
import io
import json
import zipfile
from pathlib import Path

import numpy as np
from PIL import Image


def episodes(files):
    signature = None
    for path in files:
        with zipfile.ZipFile(path) as z:
            info = json.loads(z.read("meta/info.json"))
            if info["codebase_version"] != "webhand-5":
                raise ValueError("Use a V5 WebHand ZIP")
            key = json.dumps([info["features"], info["fps"], info["robot_type"]], sort_keys=True)
            if signature is not None and signature != key:
                raise ValueError("Export different schemas separately")
            signature = key
            for line in z.read("meta/episodes.jsonl").splitlines():
                m = json.loads(line)
                name = "data/chunk-000/" + m["episode_id"]
                rows = [json.loads(r) for r in z.read(name + ".jsonl").splitlines()]
                with np.load(io.BytesIO(z.read(name + ".npz")), allow_pickle=False) as data:
                    arrays = {k: data[k] for k in data.files if not k.endswith(".json")}
                ts = arrays["timestamps_ms"]
                if len(rows) != m["length"] or len(rows) < 2 or (np.diff(ts) <= 0).any():
                    raise ValueError(f"{name}: invalid length or non-monotonic timestamp")
                for k, arr in arrays.items():
                    if len(arr) != len(rows) or not np.isfinite(arr).all():
                        raise ValueError(f"{name}: invalid {k}")
                for k in ("observation.state", "action", "action_delta"):
                    a = arrays[k.replace(".", "_")]
                    if list(a.shape[1:]) != info["features"][k]["shape"]:
                        raise ValueError(f"{name}: unexpected {k} dimension")
                np.testing.assert_allclose(np.diff(arrays["ee_poses"][:, :, :3], axis=0),
                                           arrays["action_delta"][1:].reshape(len(rows)-1, -1, 7)[:, :, :3],
                                           atol=2e-6)
                cams = m["metadata"]["cameraNames"]
                missing = 0
                for i, row in enumerate(rows):
                    if row["step_index"] != i or row["timestamp_ms"] != ts[i]:
                        raise ValueError(f"{name}: timestamp mismatch")
                    obs = row["observation"]
                    for cam in cams:
                        ref = obs["image_refs"].get(cam)
                        if not ref:
                            missing += 1
                            continue
                        if obs["image_times_ms"][cam] > ts[i] or ref not in z.NameToInfo:
                            raise ValueError("Invalid image reference")
                        if ts[i] == obs["image_times_ms"][cam]:
                            if cam == 'depth_mm':
                                if z.getinfo(ref).file_size != 2*m['metadata']['imageWidth']*m['metadata']['imageHeight']:
                                    raise ValueError('Invalid depth size')
                                continue
                            with Image.open(io.BytesIO(z.read(ref))) as im:
                                if im.size != (m["metadata"]["imageWidth"], m["metadata"]["imageHeight"]):
                                    raise ValueError("Unexpected resolution")
                                im.verify()
                print(path.name, m["episode_id"], len(rows), "steps,", len(cams), "streams,",
                      missing, "missing references, max interval", round(np.diff(ts).max(), 2), "ms")
                yield z, info, m, rows, arrays, missing


def image(z, row, cam):
    data = z.read(row["observation"]["image_refs"][cam])
    if cam == "depth_mm":
        intrinsics = row["observation"]["camera_poses"][cam]
        return np.frombuffer(data, dtype="<u2").reshape(round(intrinsics[3]*2), round(intrinsics[2]*2))
    with Image.open(io.BytesIO(data)) as im:
        return np.asarray(im.convert("RGB"))


def convert(args):
    ds = output = None
    total = 0
    if args.format == "lerobot":
        from lerobot.datasets.lerobot_dataset import LeRobotDataset
    if args.format == "hdf5":
        import h5py
        output = h5py.File(args.out, "x")
    elif args.format == "zarr":
        import zarr
        output = zarr.open_group(str(args.out), mode="w-")
    try:
        for index, (z, info, m, rows, a, missing) in enumerate(episodes(args.files)):
            if args.format == "check":
                continue
            cams = [] if args.state_only else m["metadata"]["cameraNames"]
            if missing and cams:
                raise ValueError("Incomplete RGB. Re-record at lower resolution/rate or pass --state-only.")
            if output is not None:
                group = output.create_group(f"episode_{index:06d}")
                group.attrs["metadata"] = json.dumps(m, ensure_ascii=False)
                for k, arr in a.items():
                    group.create_dataset(k, data=arr)
                for cam in cams:
                    arr = group.create_dataset("images/" + cam, shape=(len(rows), *image(z, rows[0], cam).shape),
                                               dtype="<u2" if cam=="depth_mm" else "u1", chunks=(1, *image(z, rows[0], cam).shape))
                    for j, row in enumerate(rows):
                        arr[j] = image(z, row, cam)
                    group.create_dataset("image_times/" + cam,
                                         data=np.array([r["observation"]["image_times_ms"][cam] for r in rows]))
                    group.create_dataset("cameras/" + cam,
                                         data=np.array([r["observation"]["camera_poses"][cam] for r in rows]))
                continue
            # Keep unquantized depth in the source archive and HDF5/Zarr exports.
            cams = [cam for cam in cams if cam != 'depth_mm']
            fps = info["fps"]
            if ds is None:
                features = {}
                for k in ["observation.state", "action"] + ["observation.images." + c for c in cams]:
                    features[k] = dict(info["features"][k])
                    features[k]["shape"] = tuple(features[k]["shape"])
                features["source_time_ms"] = dict(dtype="float32", shape=(1,), names=["ms"])
                features["next.reward"] = dict(dtype="float32", shape=(1,), names=["reward"])
                ds = LeRobotDataset.create("local/webhand", fps=fps, root=args.out, features=features,
                                           robot_type=info["robot_type"], use_videos=False)
            t = a["timestamps_ms"]
            if np.diff(t).max() > 2.1 * 1000 / fps and not args.allow_gaps:
                raise ValueError("Large time gap. Inspect the run, or explicitly accept nearest sampling with --allow-gaps.")
            # LeRobot uses a regular time base. Preserve the actual timestamp as an auxiliary feature.
            grid = np.arange(round((t[-1]-t[0])*fps/1000)+1)*1000/fps+t[0]
            for i in np.searchsorted((t[1:]+t[:-1])/2, grid):
                frame = {"task": m["tasks"][0], "observation.state": a["observation_state"][i].copy(),
                         "action": a["action"][i].copy(), "source_time_ms": np.array([t[i]], dtype=np.float32),
                         "next.reward": a["rewards"][min(i+1,len(t)-1):min(i+1,len(t)-1)+1].copy()}
                for cam in cams:
                    frame["observation.images."+cam] = image(z, rows[i], cam)
                ds.add_frame(frame)
                total += 1
            ds.save_episode()
    finally:
        if args.format == 'hdf5' and output is not None:
            output.close()
        if ds is not None:
            ds.finalize()
    if ds is not None:
        check = LeRobotDataset("local/webhand", root=args.out)
        if len(check) != total:
            raise ValueError("LeRobot row count mismatch")
        for i in (0, total-1):
            print("LeRobot v3 readback", i, {k: list(v.shape) for k, v in check[i].items() if hasattr(v,"shape")})


def train(args):
    import torch
    from torch import nn
    torch.manual_seed(7)
    torch.set_num_threads(1)
    data = [(torch.from_numpy(a["observation_state"][:-1]), torch.from_numpy(a["action"][1:]))
            for _, _, _, _, a, _ in episodes(args.files)]
    x, y = (torch.cat(batch) for batch in zip(*data))
    mean, std = x.mean(0), x.std(0, unbiased=False).clamp_min(1e-4)
    model = nn.Sequential(nn.Linear(x.shape[1], 64), nn.SiLU(), nn.Linear(64, y.shape[1]))
    optimizer = torch.optim.AdamW(model.parameters(), lr=.004)
    for n in range(101):
        loss = nn.functional.mse_loss(model((x-mean)/std), y)
        if n in (0, 100):
            print("step", n, "training MSE", float(loss.detach()))
        if not torch.isfinite(loss):
            raise ValueError("Invalid loss")
        optimizer.zero_grad()
        loss.backward()
        optimizer.step()
    torch.save(dict(model=model.state_dict(), mean=mean, std=std), args.out)


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("format", choices=["check", "lerobot", "hdf5", "zarr", "train"])
    p.add_argument("files", nargs="+", type=Path)
    p.add_argument("--out", type=Path)
    p.add_argument("--state-only", action="store_true")
    p.add_argument("--allow-gaps", action="store_true")
    args = p.parse_args()
    if args.format != "check" and (not args.out or args.out.exists()):
        p.error("Specify an unused output path using --out")
    (train if args.format == "train" else convert)(args)
