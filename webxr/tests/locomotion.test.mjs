import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Euler, Quaternion, Vector2, Vector3 } from "three";
import { RoomWalk, readThumbstick, walkingStep } from "../src/locomotion.js";

const vector = new Vector3();
const facing = (yaw, pitch = 0) => new Quaternion().setFromEuler(new Euler(pitch, yaw, 0, "YXZ"));
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < .00001, actual + " != " + expected);

test("walk input follows horizontal gaze and keeps the same speed diagonally", () => {
  const forward = new Vector2(0, -1);
  const rotated = walkingStep(forward, facing(Math.PI), 1.1, 0, vector);
  close(rotated.z, 1.1);
  close(rotated.y, 0);
  const diagonal = walkingStep(new Vector2(1, -1), facing(0), 1.1, 0, vector);
  close(diagonal.length(), 1.1);
  const straightUp = walkingStep(forward, facing(Math.PI, Math.PI / 2), 1.1, 0, vector);
  close(straightUp.z, 1.1);
  close(walkingStep(new Vector2(.12, -.07), facing(0), 1.1, .2, vector).length(), 0);
});

test("VR walking uses the left thumbstick and supports a single tracked remote", () => {
  const read = sources => readThumbstick(sources, new Vector2()).toArray();
  const right = { targetRayMode: "tracked-pointer", handedness: "right", gamepad: { axes: [0, 0, .6, .2] } };
  const left = { targetRayMode: "tracked-pointer", handedness: "left", gamepad: { axes: [.9, .9, .0, -.8] } };
  assert.deepEqual(read([right, left]), [0, -.8]);
  assert.deepEqual(read([right]), [.6, .2]);
  assert.deepEqual(read([{ targetRayMode: "gaze" }]), [0, 0]);
});

for (const room of ["university", "if110"]) {
  test(room + " allows walking in the center aisle and blocks seats and walls", () => {
    const { markers } = JSON.parse(readFileSync(new URL("../public/media/rooms/" + room + ".json", import.meta.url)));
    const seats = Object.entries(markers).filter(([name]) => name.startsWith("NaraAudienceSeat_")).map(([, point]) => point);
    const walk = new RoomWalk(room, seats, markers.NaraLectern);
    const [, , firstRow] = seats[0];
    const center = new Vector3(0, 1.65, firstRow);
    walk.move(center, new Vector3(0, 0, 9), vector);
    assert.ok(vector.z > 3.3 && vector.z < 4);
    close(vector.y, center.y);
    walk.move(center, new Vector3(3, 0, 0), vector);
    assert.ok(vector.x > .3 && vector.x < .7);
    walk.move(center, new Vector3(-3, 0, 0), vector);
    assert.ok(vector.x < -.3 && vector.x > -.7);
    const presenter = new Vector3(...markers.NaraPresenter);
    walk.move(presenter, new Vector3(0, 0, -10), vector);
    assert.ok(vector.z >= -3.8 && vector.z < -3.2);
    if (room === "university") {
      walk.move(presenter, new Vector3(0, 0, 1), vector);
      assert.ok(vector.z < -3.10, "lectern still blocks the path");
    }
  });
}
