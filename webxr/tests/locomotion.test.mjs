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

test("Seminar seats face the open center and leave a walkable aisle between the arcs", () => {
  const { markers, seatYaw } = JSON.parse(readFileSync(new URL("../public/media/rooms/oxford.json", import.meta.url)));
  const seatNames = Object.keys(markers).filter(name => name.startsWith("NaraAudienceSeat_")).sort();
  const seats = seatNames.map(name => markers[name]);
  const angles = seatNames.map(name => seatYaw[name]);
  assert.equal(seatNames.length, 24);
  assert.equal(seatNames.filter(name => name.startsWith("NaraAudienceSeat_A")).length, 10);
  const towardCenter = new Vector3();
  for (const [index, [x, , z]] of seats.entries()) {
    towardCenter.set(-x, 0, -1.28 - z).normalize();
    close(towardCenter.dot(new Vector3(0, 0, -1).applyQuaternion(facing(angles[index]))), 1);
  }

  const walk = new RoomWalk("oxford", seats, markers.NaraLectern, angles);
  const presenter = new Vector3(...markers.NaraPresenter);
  walk.move(presenter, new Vector3(0, 0, 12), vector);
  close(vector.z, 4.29);
  close(vector.y, presenter.y);
  // A ray across the two seats flanking the rear aisle hits the row instead of passing through it.
  const [, , outerRow] = markers.NaraAudienceSeat_B07;
  walk.move(new Vector3(0, 1.65, outerRow), new Vector3(2, 0, 0), vector);
  assert.ok(vector.x > .43 && vector.x < .74);
  const [lecternX, , lecternZ] = markers.NaraLectern;
  walk.move(new Vector3(lecternX, 1.65, lecternZ - 1), new Vector3(0, 0, 2), vector);
  assert.ok(vector.z < lecternZ - .30);
});
