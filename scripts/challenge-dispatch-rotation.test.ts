import assert from "node:assert/strict";
import test from "node:test";
import { selectDispatchRiderCandidates } from "../src/lib/dispatchPolicy";

test("dispatch tries riders without prior offers before repeating an offer", () => {
  const nearby = ["rider-1", "rider-2", "rider-3"].map(_id => ({ _id }));
  const candidates = selectDispatchRiderCandidates(nearby, new Set(["rider-1"]));

  assert.deepEqual(candidates.map(location => location._id), ["rider-2", "rider-3"]);
});

test("dispatch starts a new offer round after every nearby rider was tried", () => {
  const nearby = ["rider-1", "rider-2"].map(_id => ({ _id }));
  const candidates = selectDispatchRiderCandidates(nearby, new Set(["rider-1", "rider-2"]));

  assert.deepEqual(candidates.map(location => location._id), ["rider-1", "rider-2"]);
});
