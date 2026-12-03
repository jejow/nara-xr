import { MathUtils, Vector3 } from "three";

// Floor limits and furniture footprints in meters match the two classroom exports.
const layouts = {
  university: {
    bounds: [-3.94, 3.94, -3.91, 3.95],
    // Each desk extends toward the screen in front of its seat.
    seat: [.46, .85, .31],
    fixtures: [[2.63, 3.45, 3.58, 3.95]]
  },
  if110: {
    bounds: [-4.45, 4.30, -3.44, 3.50],
    seat: [.28, .50, .31],
    fixtures: [
      [2.51, 4.41, -3.49, -1.19], // Raised platform
      [-4.43, -4.02, 2.41, 3.29], // Cabinet
      [-4.16, -3.79, -3.40, -3.10] // Speaker
    ]
  }
};
const playerRadius = .16;

function limitAxis(from, offset, across, lower, upper, obstacles, xAxis) {
  if (!offset) return from;
  // Allow a tracked player who physically leaned past the edge to walk back in.
  let to = MathUtils.clamp(from + offset, Math.min(lower, from), Math.max(upper, from));
  for (const [minX, maxX, minZ, maxZ] of obstacles) {
    if (across <= (xAxis ? minZ : minX) || across >= (xAxis ? maxZ : maxX)) continue;
    const near = xAxis ? minX : minZ;
    const far = xAxis ? maxX : maxZ;
    if (from <= near && to > near) to = near;
    else if (from >= far && to < far) to = far;
    else if (from > near && from < far && (from - (near + far) / 2) * offset < 0) to = from;
  }
  return to;
}

export class RoomWalk {
  constructor(room, seats, lectern) {
    const { bounds, seat: [halfWidth, front, back], fixtures } = layouts[room];
    const [left, right, frontWall, rearWall] = bounds;
    this.bounds = [left + playerRadius, right - playerRadius, frontWall + playerRadius, rearWall - playerRadius];
    const obstacles = [...fixtures, ...seats.map(([x, , z]) => [x - halfWidth, x + halfWidth, z - front, z + back])];
    if (lectern) {
      const [x, , z] = lectern;
      obstacles.push([x - .40, x + .40, z - .27, z + .27]);
    }
    this.obstacles = obstacles.map(([x0, x1, z0, z1]) => [x0 - playerRadius, x1 + playerRadius, z0 - playerRadius, z1 + playerRadius]);
  }

  move(position, step, target) {
    const [minX, maxX, minZ, maxZ] = this.bounds;
    const x = limitAxis(position.x, step.x, position.z, minX, maxX, this.obstacles, true);
    const z = limitAxis(position.z, step.z, x, minZ, maxZ, this.obstacles, false);
    return target.set(x, position.y, z);
  }
}

export function readThumbstick(sources, target) {
  let axes;
  for (const source of sources) {
    if (source.targetRayMode !== "tracked-pointer" || !(source.gamepad?.axes.length >= 4)) continue;
    if (source.handedness === "left") return target.set(source.gamepad.axes[2], source.gamepad.axes[3]);
    axes ??= source.gamepad.axes;
  }
  return target.set(axes?.[2] || 0, axes?.[3] || 0);
}

const forward = new Vector3();

export function walkingStep(input, orientation, distance, deadzone, target) {
  const length = input.length();
  if (length <= deadzone) return target.set(0, 0, 0);
  forward.set(0, 0, -1).applyQuaternion(orientation);
  if (forward.x ** 2 + forward.z ** 2 < .0001) {
    forward.set(1, 0, 0).applyQuaternion(orientation);
    forward.set(forward.z, 0, -forward.x);
  }
  forward.y = 0;
  forward.normalize();
  const scale = distance * (Math.min(length, 1) - deadzone) / ((1 - deadzone) * length);
  return target.set(-forward.z * input.x - forward.x * input.y, 0, forward.x * input.x - forward.z * input.y).multiplyScalar(scale);
}
