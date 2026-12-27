import assert from "node:assert/strict";
import test from "node:test";
import { classifyDelayTool } from "../src/lib/supportClassification";
import type { DispatchDiagnostics, SupportOrder, TrackingData } from "../src/lib/supportClassification";

const diagnostics: DispatchDiagnostics = {
  attempts: 0,
  offerCount: 0,
  expiredOfferCount: 0,
  latestOfferStatus: null,
  secondsInStatus: 90,
};
const tracking: TrackingData = {
  orderId: "order-1",
  status: "ACCEPTED",
  riderLocation: null,
  etaSeconds: null,
  locationAgeSeconds: null,
};

function order(status: SupportOrder["status"], overrides: Partial<SupportOrder> = {}): SupportOrder {
  return {
    id: "order-1",
    customerId: "customer-1",
    restaurantId: "restaurant-1",
    riderId: null,
    status,
    total: 499,
    paid: true,
    createdAt: new Date(),
    statusHistory: [{ status, at: new Date(Date.now() - 90_000) }],
    dispatchAttempts: 0,
    ...overrides,
  };
}

test("classifies READY orders from persisted dispatch attempts and expired offers", () => {
  const result = classifyDelayTool(order("READY"), tracking, {
    ...diagnostics,
    attempts: 3,
    offerCount: 2,
    expiredOfferCount: 2,
    latestOfferStatus: "EXPIRED",
  });
  assert.equal(result.category, "RIDER_OFFER_TIMEOUTS");
  assert.match(result.summary, /expired/);
  assert.equal(result.evidence.dispatch_attempts, 3);
});

test("distinguishes an unavailable rider location from an in-progress delivery", () => {
  const base = order("PICKED_UP", { riderId: "rider-1" });
  const stale = classifyDelayTool(base, {
    ...tracking,
    status: "PICKED_UP",
    locationAgeSeconds: 75,
  }, diagnostics);
  assert.equal(stale.category, "RIDER_LOCATION_STALE");

  const moving = classifyDelayTool(base, {
    ...tracking,
    status: "PICKED_UP",
    riderLocation: { lat: 12.97, lng: 77.59 },
    etaSeconds: 180,
    locationAgeSeconds: 5,
  }, diagnostics);
  assert.equal(moving.category, "DELIVERY_IN_PROGRESS");
});

test("uses the stored payment state for a PLACED order", () => {
  const result = classifyDelayTool(order("PLACED", { paid: false }), {
    ...tracking,
    status: "PLACED",
  }, diagnostics);
  assert.equal(result.category, "PAYMENT_PENDING");
  assert.match(result.summary, /Payment has not succeeded/);
});
