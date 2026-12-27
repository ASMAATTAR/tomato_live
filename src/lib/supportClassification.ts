export type SupportStatus =
  | "PLACED"
  | "ACCEPTED"
  | "READY"
  | "PICKED_UP"
  | "DELIVERED"
  | "CANCELLED";

export interface SupportOrder {
  id: string;
  customerId: string;
  restaurantId: string;
  riderId: string | null;
  status: SupportStatus;
  total: number;
  paid: boolean;
  createdAt: Date;
  statusHistory: Array<{ status: SupportStatus; at: Date }>;
  dispatchAttempts: number;
}

export interface TrackingData {
  orderId: string;
  status: SupportStatus;
  riderLocation: { lat: number; lng: number } | null;
  etaSeconds: number | null;
  locationAgeSeconds: number | null;
}

export interface DispatchDiagnostics {
  attempts: number;
  offerCount: number;
  expiredOfferCount: number;
  latestOfferStatus: string | null;
  secondsInStatus: number;
}

export type DelayClassification = {
  category:
    | "PAYMENT_PENDING"
    | "RESTAURANT_PREPARATION"
    | "DISPATCH_QUEUED"
    | "NO_AVAILABLE_RIDER_IN_RADIUS"
    | "RIDER_OFFER_TIMEOUTS"
    | "RIDER_ASSIGNED_AWAITING_PICKUP"
    | "RIDER_LOCATION_STALE"
    | "DELIVERY_IN_PROGRESS"
    | "DELIVERED"
    | "CANCELLED";
  summary: string;
  secondsInStatus: number;
  evidence: Record<string, number | string | null>;
};

export function classifyDelayTool(
  order: SupportOrder,
  tracking: TrackingData,
  diagnostics: DispatchDiagnostics,
): DelayClassification {
  const evidence: DelayClassification["evidence"] = {
    status: order.status,
    seconds_in_status: diagnostics.secondsInStatus,
    dispatch_attempts: diagnostics.attempts,
    expired_offer_count: diagnostics.expiredOfferCount,
    rider_location_age_seconds: tracking.locationAgeSeconds,
  };
  let category: DelayClassification["category"];
  let summary: string;

  switch (order.status) {
    case "PLACED":
      category = "PAYMENT_PENDING";
      summary = order.paid
        ? "Payment is recorded; the order has not advanced from PLACED."
        : "Payment has not succeeded, so the order remains PLACED.";
      break;
    case "ACCEPTED":
      category = "RESTAURANT_PREPARATION";
      summary = "The order is waiting for the restaurant to mark it READY.";
      break;
    case "READY":
      if (order.riderId) {
        category = "RIDER_ASSIGNED_AWAITING_PICKUP";
        summary = "A rider is assigned; the order is waiting to be picked up.";
      } else if (diagnostics.expiredOfferCount > 0) {
        category = "RIDER_OFFER_TIMEOUTS";
        summary = "Previous rider offers expired without acceptance; dispatch is trying another rider.";
      } else if (diagnostics.attempts > 0) {
        category = "NO_AVAILABLE_RIDER_IN_RADIUS";
        summary = "Dispatch has not found an available rider within the configured radius.";
      } else {
        category = "DISPATCH_QUEUED";
        summary = "The READY order is queued for rider dispatch.";
      }
      break;
    case "PICKED_UP":
      if (tracking.locationAgeSeconds === null || tracking.locationAgeSeconds > 60) {
        category = "RIDER_LOCATION_STALE";
        summary = "The order is picked up, but the rider has not sent a location ping within 60 seconds.";
      } else {
        category = "DELIVERY_IN_PROGRESS";
        summary = "The rider has picked up the order and is moving toward delivery.";
      }
      break;
    case "DELIVERED":
      category = "DELIVERED";
      summary = "The order is recorded as delivered.";
      break;
    case "CANCELLED":
      category = "CANCELLED";
      summary = "The order is recorded as cancelled.";
      break;
  }

  return { category, summary, secondsInStatus: diagnostics.secondsInStatus, evidence };
}
