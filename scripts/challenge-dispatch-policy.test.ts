import assert from "node:assert/strict";
import test from "node:test";
import { canBatchOrders, chooseSurgeCandidate } from "../src/lib/dispatchPolicy";

test("batches only same-restaurant orders with nearby pickups and destinations", () => {
  const first = {
    restaurantId: "restaurant-1",
    pickupLocation: { lat: 40.7128, lng: -74.006 },
    deliveryLocation: { lat: 40.72, lng: -74.006 },
  };
  assert.equal(canBatchOrders(first, {
    ...first,
    pickupLocation: { lat: 40.713, lng: -74.006 },
    deliveryLocation: { lat: 40.721, lng: -74.006 },
  }), true);
  assert.equal(canBatchOrders(first, { ...first, restaurantId: "restaurant-2" }), false);
  assert.equal(canBatchOrders(first, {
    ...first,
    pickupLocation: { lat: 40.73, lng: -74.006 },
  }), false);
  assert.equal(canBatchOrders(first, {
    ...first,
    deliveryLocation: { lat: 40.74, lng: -74.006 },
  }), false);
});

test("prioritizes the local area with the most ready orders per available rider", () => {
  const older = {
    pickupCell: "0:0",
    pickupLocation: { lat: 0, lng: 0 },
    createdAt: new Date("2026-01-01T00:00:00Z"),
  };
  const higherPressure = {
    pickupCell: "100:100",
    pickupLocation: { lat: 2, lng: 2 },
    createdAt: new Date("2026-01-02T00:00:00Z"),
  };
  const selected = chooseSurgeCandidate(
    [older, higherPressure],
    new Map([["0:0", 3], ["100:100", 4]]),
    new Map([["0:0", 3], ["100:100", 1]]),
  );
  assert.equal(selected, higherPressure);
});
