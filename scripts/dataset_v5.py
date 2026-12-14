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
    sessions = {}
    for path in files:
        with zipfile.ZipFile(path) as z:
            info = json.loads(z.read("meta/info.json"))
            if info["codebase_version"] not in ("webhand-5", "webhand-6"):
                raise ValueError("Use a V5 or V6 WebHand ZIP")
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
                v6 = info["codebase_version"] == "webhand-6"
                if v6:
                    if not np.all(np.diff(arrays["sample_id"]) == 1):
                        raise ValueError("Sample ID discontinuity")
                    np.testing.assert_allclose(np.diff(arrays["session_time_ms"]), np.diff(ts), atol=.002)
                    np.testing.assert_allclose(np.diff(ts), [r["dt_ms"] for r in rows[1:]], atol=.002)
                    if np.diff(ts).max() > 1000/info["fps"] + 10.01:
                        raise ValueError("Simulation time gap")
                    if rows[-1]["task_success"] != m["metadata"]["taskSuccess"]:
                        raise ValueError("Inconsistent final label")
                    env = m["metadata"].get("environment", {})
                    key_segment = (env.get("session"), env.get("segment", 0))
                    before = sessions.get((key_segment[0], key_segment[1]-1))
                    if before and before[0] == "segment":
                        if rows[0]["sample_id"] != before[1]+1 or abs(rows[0]["session_time_ms"]-before[2]-rows[0]["dt_ms"]) > .002:
                            raise ValueError("Broken segment boundary")
                        np.testing.assert_allclose(arrays["ee_poses"][0,:,:3] - before[3],
                                                   arrays["action_delta"][0].reshape(-1,7)[:,:3], atol=2e-6)
                    if key_segment[0]:
                        sessions[key_segment] = (m["metadata"].get("reason"), rows[-1]["sample_id"],
                                                 rows[-1]["session_time_ms"], arrays["ee_poses"][-1,:,:3].copy())
                missing = 0
                seen = {}
                invalid_tracking = 0
                for i, row in enumerate(rows):
                    if row["step_index"] != i or row["timestamp_ms"] != ts[i]:
                        raise ValueError(f"{name}: timestamp mismatch")
                    obs = row["observation"]
                    if v6:
                        if row["sample_id"] != arrays["sample_id"][i] or row["session_time_ms"] != arrays["session_time_ms"][i]:
                            raise ValueError("JSON/NPZ sample mismatch")
                        if row["task_success"] != bool(arrays["task_success"][i]) or abs(row["reward"] - arrays["rewards"][i])>1e-5:
                            raise ValueError("Reward or success mismatch")
                        if not 0 <= row["reward"] <= 1 or (row["reward"] == 1) != row["task_success"]:
                            raise ValueError("Inconsistent task reward")
                        if row["task_success"] and row["scene_id"] == "kitchen-vla":
                            carrot = next(o for o in obs["objects"] if o["id"] == "carrot_01")
                            if not (carrot["inTargetZone"] and carrot["lifted"] and obs["articulated"]["buttonPressed"]):
                                raise ValueError("Incorrect kitchen label")
                        if row["task_success"] and row["scene_id"] == "bimanual-coop":
                            bar = next(o for o in obs["objects"] if o["id"] == "coop_bar")
                            if len(set(bar["graspedBy"])) != 2 or bar["position"]["y"] < .11999:
                                raise ValueError("Incorrect lift label")
                        if row.get("input_time_ms", -np.inf) > row.get("available_ms",ts[i]) or row.get("available_ms",-np.inf)>ts[i]:
                            raise ValueError("Non-causal input time")
                        if row["control_mode"] == "webcam":
                            hands = obs.get("hand_tracking", {})
                            valid = [s for s,h in hands.items() if h.get("observed")]
                            invalid_tracking += int(len(valid)<len(obs["arms"]))
                            for side in ("left", "right"):
                                if side not in valid and row["recognized_digits"][side] is not None:
                                    raise ValueError("Stale gesture label")
                                if side in valid and env.get("landmarks") and len(hands[side]["landmarks"]) != 21:
                                    raise ValueError("Invalid landmark count")
                    for cam in cams:
                        ref = obs["image_refs"].get(cam)
                        if not ref:
                            missing += 1
                            continue
                        if obs["image_times_ms"][cam] > ts[i] or ref not in z.NameToInfo:
                            raise ValueError("Invalid image reference")
                        if ts[i] != obs["image_times_ms"][cam] and seen.get(ref) != obs["image_times_ms"][cam]:
                            raise ValueError("Stale or unmatched image timestamp")
                        if len(obs["camera_poses"].get(cam,[])) != 20 or not np.all(np.isfinite(obs["camera_poses"][cam])):
                            raise ValueError("Invalid camera calibration")
                        if ts[i] == obs["image_times_ms"][cam]:
                            seen[ref] = ts[i]
                            if cam == 'depth_mm':
                                if z.getinfo(ref).file_size != 2*m['metadata']['imageWidth']*m['metadata']['imageHeight']:
                                    raise ValueError('Invalid depth size')
                                continue
                            with Image.open(io.BytesIO(z.read(ref))) as im:
                                if im.size != (m["metadata"]["imageWidth"], m["metadata"]["imageHeight"]):
                                    raise ValueError("Unexpected resolution")
                                im.verify()
                if invalid_tracking:
                    print("Warning:", invalid_tracking, "frames with incomplete hand tracking")
                    if invalid_tracking == len(rows):
                        raise ValueError("No usable hand observations")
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
                if missing and not args.state_only:
                    raise ValueError("Missing camera frames. Inspect the run or request --state-only.")
                continue
            cams = [] if args.state_only else m["metadata"]["cameraNames"]
            if missing and cams:
                raise ValueError("Incomplete RGB. Re-record at lower resolution/rate or pass --state-only.")
            if output is not None:
                group = output.create_group(f"episode_{index:06d}")
                group.attrs["metadata"] = json.dumps(m, ensure_ascii=False)
                for k, arr in a.items():
                    group.create_dataset(k, data=arr)
                # Include exact per-step labels, landmark observations and controller timing.
                records = [json.dumps(r, separators=(",", ":")).encode("utf8") for r in rows]
                packed = np.frombuffer(b"".join(records), dtype=np.uint8)
                group.create_dataset("step_json", data=packed)
                group.create_dataset("step_offsets", data=np.cumsum([0]+[len(r) for r in records], dtype=np.int64))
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
