import type * as RAPIER from '@dimforge/rapier3d-compat';
import type { GraspableObject } from './WorkspaceObjects';
type Engine = typeof RAPIER;
let loading: Promise<Engine> | undefined;
export function loadPhysics() {
  return (loading ??= import('@dimforge/rapier3d-compat')
    .then(async (r) => {
      await r.init();
      return r;
    })
    .catch((e) => {
      loading = undefined;
      throw e;
    }));
}

// Free objects are simulated. A held object follows a kinematic grasp constraint.
// Primitives approximate the collision volume of each visual prop.
export class TablePhysics {
  private world: RAPIER.World;
  private bodies = new Map<GraspableObject, RAPIER.RigidBody>();
  constructor(
    private r: Engine,
    objects: GraspableObject[],
  ) {
    this.world = new r.World({ x: 0, y: -9.81, z: 0 });
    const table = this.world.createRigidBody(r.RigidBodyDesc.fixed());
    this.world.createCollider(
      r.ColliderDesc.cuboid(1.4, 0.04, 1).setTranslation(0, -0.04, 0.1).setFriction(0.82),
      table,
    );
    for (const obj of objects) {
      const p = obj.mesh.position,
        h = obj.halfHeight;
      const body = this.world.createRigidBody(
        r.RigidBodyDesc.dynamic()
          .setTranslation(p.x, p.y, p.z)
          .setRotation(obj.mesh.quaternion)
          .setCcdEnabled(true)
          .setLinearDamping(0.55)
          .setAngularDamping(1.7),
      );
      const half = Math.min(0.05, Math.max(0.022, h));
      const shape = ['sphere', 'tomato', 'capsule'].includes(obj.shape)
        ? r.ColliderDesc.ball(h)
        : obj.shape === 'bar'
          ? r.ColliderDesc.cuboid(0.18, h, 0.022)
          : r.ColliderDesc.cuboid(half, h, half);
      this.world.createCollider(
        shape
          .setDensity(obj.shape === 'gear' ? 1100 : 430)
          .setFriction(0.88)
          .setRestitution(0.055),
        body,
      );
      this.bodies.set(obj, body);
    }
  }
  step(dt: number) {
    const r = this.r;
    for (const [o, b] of this.bodies) {
      if (o.graspedBy || o.onBelt) {
        if (!b.isKinematic()) b.setBodyType(r.RigidBodyType.KinematicPositionBased, true);
        b.setNextKinematicTranslation(o.mesh.position);
        b.setNextKinematicRotation(o.mesh.quaternion);
      } else if (b.isKinematic()) {
        b.setBodyType(r.RigidBodyType.Dynamic, true);
        const v = b.linvel(),
          scale = Math.min(1, 0.6 / (Math.hypot(v.x, v.y, v.z) || 1));
        b.setLinvel({ x: v.x * scale, y: v.y * scale, z: v.z * scale }, true);
      }
    }
    this.world.timestep = dt;
    this.world.step();
    for (const [o, b] of this.bodies)
      if (!b.isKinematic()) {
        o.mesh.position.copy(b.translation());
        o.mesh.quaternion.copy(b.rotation());
        o.velocity.copy(b.linvel());
      }
  }
  dispose() {
    this.world.free();
    this.bodies.clear();
  }
}
