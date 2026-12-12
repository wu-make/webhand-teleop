#!/usr/bin/env python3
"""
Local WebSocket Teleoperation Bridge for WebHand-Teleop.
Receives real-time 5/6/7-DOF joint commands, end-effector poses, 7-DOF delta actions,
and 16-DOF dexterous hand joint angles from the browser so you can drive MuJoCo,
Isaac Lab, ROS2, or physical robots (SO-100 / UR5 / Franka) with zero-install hand tracking.

Install dependency:
    pip install websockets

Run:
    python scripts/ws_bridge_receiver.py --port 8765

Then in WebHand-Teleop web UI -> "WebSocket Bridge" -> click Connect (ws://localhost:8765).
"""

from __future__ import annotations

import argparse
import asyncio
import json
import time


async def handle_client(websocket) -> None:
    print(f"[ws-bridge] Browser connected from {websocket.remote_address}")
    count = 0
    t0 = time.perf_counter()

    try:
        async for message in websocket:
            data = json.loads(message)
            count += 1
            arms = data.get("arms", [])
            if count % 15 == 0 and arms:
                elapsed = max(1e-3, time.perf_counter() - t0)
                hz = count / elapsed
                a0 = arms[0]
                q_deg = [round(v * 57.2958, 1) for v in a0["q"]]
                ee = [round(v, 3) for v in a0["ee_pos"]]
                grip = round(a0["gripper_cmd"], 2)
                print(
                    f"[{hz:5.1f} Hz] scene={data.get('scene_id')} ({data.get('dof')}-DOF) "
                    f"arm={a0['id']} ee={ee} grip={grip} q_deg={q_deg}"
                )

            # ------------------------------------------------------------------
            # Integration Hook Examples:
            # 1) MuJoCo:     mj_data.ctrl[:dof] = a0["q_target"]
            # 2) ROS2:       joint_pub.publish(JointState(position=a0["q_target"]))
            # 3) SO-100/UR:  robot.send_joint_positions(a0["q_target"], gripper=a0["gripper_cmd"])
            # ------------------------------------------------------------------
    except Exception as exc:
        print(f"[ws-bridge] Disconnected: {exc}")


async def main() -> None:
    parser = argparse.ArgumentParser(description="WebHand-Teleop local WebSocket bridge")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8765)
    args = parser.parse_args()

    try:
        import websockets
    except ImportError:
        print("Missing dependency: install with `pip install websockets`")
        return

    print(f"[ws-bridge] Listening on ws://{args.host}:{args.port} ...")
    async with websockets.serve(handle_client, args.host, args.port):
        await asyncio.Future()


if __name__ == "__main__":
    asyncio.run(main())
