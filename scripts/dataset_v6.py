"""WebHand ZIP conversions. Optional packages are imported only by their own command."""
import argparse
import json
from pathlib import Path
import numpy as np

from dataset_v5 import convert, episodes, train


def robomimic(args):
    """Low-dimensional BC layout. Action at step i+1 follows observation i."""
    import h5py
    with h5py.File(args.out, "x") as dst:
        data = dst.create_group("data")
        total, scale = 0, None
        for i, (_, info, meta, rows, a, _) in enumerate(episodes(args.files)):
            demo = data.create_group(f"demo_{i}")
            n = len(rows)-1
            demo.attrs["num_samples"] = n
            demo.attrs["task"] = meta["tasks"][0]
            total += n
            demo.create_dataset("obs/state", data=a["observation_state"][:-1])
            demo.create_dataset("next_obs/state", data=a["observation_state"][1:])
            demo.create_dataset("rewards", data=a["rewards"][1:])
            demo.create_dataset("dones", data=np.array([r["is_terminal"] for r in rows[1:]], dtype=np.uint8))
            demo.create_dataset("actions", data=a["action"][1:])
            demo.create_dataset("timestamps_ms", data=a["timestamps_ms"][:-1])
            peak = abs(a["action"][1:]).max(axis=0)
            scale = np.maximum(peak, 1 if scale is None else scale)
            data.attrs["action_names"] = json.dumps(info["features"]["action"]["names"])
        if total == 0:
            raise ValueError("Empty dataset")
        for demo in data.values():
            demo["actions"][:] = demo["actions"][:]/scale
        data.attrs["action_scale"] = scale
        data.attrs["total"] = total
        data.attrs["env_args"] = json.dumps(dict(env_name="WebHand", type=0, env_kwargs={}))
    with h5py.File(args.out) as src:
        assert sum(len(d["actions"]) for d in src["data"].values()) == total
        print("robomimic low-dimensional transitions", total)


def load_rlds(path):
    """Load one serialized episode per TFRecord as a dataset of nested step datasets."""
    import tensorflow as tf
    types = dict(observation=tf.float32, action=tf.float32, reward=tf.float32,
                 is_first=tf.bool, is_last=tf.bool, is_terminal=tf.bool, timestamp_ms=tf.float64)
    def unpack(record):
        fields = {k:tf.io.FixedLenFeature([], tf.string) for k in [*types, "task", "episode_id"]}
        f = tf.io.parse_single_example(record, fields)
        steps = {k:tf.ensure_shape(tf.io.parse_tensor(f[k], typ),
                                  [None, None] if k in ("observation", "action") else [None])
                 for k,typ in types.items()}
        return dict(episode_id=f["episode_id"], task=f["task"],
                    steps=tf.data.Dataset.from_tensor_slices(steps))
    return tf.data.TFRecordDataset(str(path)).map(unpack)


def rlds(args):
    import tensorflow as tf
    count = 0
    def blob(b):
        return tf.train.Feature(bytes_list=tf.train.BytesList(value=[b]))
    with tf.io.TFRecordWriter(str(args.out)) as out:
        for i, (_, _, m, rows, a, _) in enumerate(episodes(args.files)):
            steps = dict(observation=a["observation_state"], timestamp_ms=a["timestamps_ms"],
                         action=np.roll(a["action"], -1, axis=0), reward=np.roll(a["rewards"], -1),
                         **{k:np.asarray([r[k] for r in rows]) for k in ("is_first","is_last","is_terminal")})
            steps["action"][-1] = 0
            steps["reward"][-1] = 0
            features = {k:blob(tf.io.serialize_tensor(v).numpy()) for k,v in steps.items()}
            features.update(episode_id=blob(f"{i}_{m['episode_id']}".encode()), task=blob(m["tasks"][0].encode()))
            out.write(tf.train.Example(features=tf.train.Features(feature=features)).SerializeToString())
            count += len(rows)
    actual = sum(sum(1 for _ in ep["steps"]) for ep in load_rlds(args.out))
    if actual != count or not count:
        raise ValueError("RLDS readback failed")
    print("RLDS steps", actual)


def mcap(args):
    from mcap_ros2.writer import Writer
    from mcap_ros2.reader import read_ros2_messages
    seq, base = 0, 0
    with open(args.out, "xb") as f:
        writer = Writer(f)
        text = writer.register_msgdef("std_msgs/msg/String", "string data\n")
        vector = writer.register_msgdef("webhand_msgs/msg/JointSample",
            "string[] name\nfloat64[] position\nfloat64[] velocity\nfloat64[] target\n")
        for _, _, _, rows, _, _ in episodes(args.files):
            for r in rows:
                t = base + round(r["timestamp_ms"]*1e6)
                arms = r["observation"]["arms"]
                joints = {"name":[f"{a['id']}_j{i+1}" for a in arms for i in range(a["dof"])]}
                for key, field in [("position","jointPositions"),("velocity","jointVelocities"),("target","targetJointPositions")]:
                    joints[key] = [x for a in arms for x in a[field]]
                writer.write_message("/webhand/joints", vector, joints, t, t, seq)
                writer.write_message("/webhand/step", text, {"data":json.dumps(r, ensure_ascii=False)}, t, t, seq)
                seq += 1
            base = t + 10000000
        writer.finish()
    if sum(1 for _ in read_ros2_messages(str(args.out))) != 2*seq:
        raise ValueError("MCAP readback failed")
    print("ROS 2 MCAP messages", 2*seq)


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    commands = dict(check=convert, lerobot=convert, hdf5=convert, zarr=convert, train=train,
                    robomimic=robomimic, rlds=rlds, mcap=mcap)
    p.add_argument("format", choices=commands)
    p.add_argument("files", type=Path, nargs="+")
    p.add_argument("--out", type=Path)
    p.add_argument("--state-only", action="store_true")
    p.add_argument("--allow-gaps", action="store_true")
    args = p.parse_args()
    if args.format != "check" and (not args.out or args.out.exists()):
        p.error("Specify an unused output path using --out")
    commands[args.format](args)
