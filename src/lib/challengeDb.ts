import { Collection, Db } from "mongodb";
import clientPromise from "../libs/mongoConnect";
import type { Role } from "./challengeAuth";

export { authActor, createToken, verifyToken } from "./challengeAuth";
export { distanceKm, locationCell } from "./geo";
export type { Actor, Role } from "./challengeAuth";

export type OrderStatus =
  | "PLACED"
  | "ACCEPTED"
  | "READY"
  | "PICKED_UP"
  | "DELIVERED"
  | "CANCELLED";

export interface Point {
  type: "Point";
  coordinates: [number, number];
}

export interface ChallengeOrder {
  _id: string;
  id: string;
  customerId: string;
  restaurantId: string;
  riderId: string | null;
  status: OrderStatus;
  total: number;
  paid: boolean;
  pickupLocation: { lat: number; lng: number };
  pickupCell?: string;
  deliveryLocation: { lat: number; lng: number };
  idempotencyKey?: string;
  paymentEventIds: string[];
  statusHistory: Array<{ status: OrderStatus; at: Date }>;
  dispatch?: {
    state: "QUEUED" | "PROCESSING" | "OFFERED" | "DONE";
    nextAttemptAt?: Date;
    leaseId?: string;
    leaseUntil?: Date;
    offerId?: string;
    riderId?: string;
    expiresAt?: Date;
    acceptLeaseId?: string;
    acceptLeaseUntil?: Date;
    batchId?: string;
    attempts?: number;
  };
  createdAt: Date;
  updatedAt: Date;
}

export interface RiderLocation {
  _id: string;
  location: Point;
  cell?: string;
  updatedAt: Date;
}

export interface Offer {
  _id: string;
  orderId: string;
  riderId: string;
  status: "PENDING" | "ACCEPTING" | "ACCEPTED" | "EXPIRED" | "REJECTED";
  expiresAt: Date;
  reservationId: string;
  batchId?: string;
  claimLeaseId?: string;
  claimLeaseUntil?: Date;
  createdAt: Date;
}

export interface Reservation {
  _id: string;
  orderId: string;
  riderId: string;
  slot: number;
  active: boolean;
  createdAt: Date;
}

export interface DispatchBatch {
  _id: string;
  orderIds: string[];
  offerIds: string[];
  reservationIds: string[];
  riderId: string;
  status: "PREPARING" | "PENDING" | "ACCEPTING" | "ACCEPTED" | "EXPIRED" | "REJECTED";
  expiresAt: Date;
  createdAt: Date;
  acceptedAt?: Date;
  acceptLeaseId?: string;
  acceptLeaseUntil?: Date;
}

export interface ApiRateLimit {
  _id: string;
  count: number;
  expiresAt: Date;
}

export interface DispatchWorkerHeartbeat {
  _id: string;
  updatedAt: Date;
}

export interface ChallengeCollections {
  db: Db;
  actors: Collection<{ _id: string; role: Role; capacity?: number }>;
  orders: Collection<ChallengeOrder>;
  locations: Collection<RiderLocation>;
  offers: Collection<Offer>;
  reservations: Collection<Reservation>;
  batches: Collection<DispatchBatch>;
  paymentEvents: Collection<{ _id: string; orderId: string; createdAt: Date }>;
  rateLimits: Collection<ApiRateLimit>;
  dispatchHeartbeats: Collection<DispatchWorkerHeartbeat>;
}

declare global {
  var tomatoChallengeIndexes: Promise<void> | undefined;
}

export async function challengeCollections(): Promise<ChallengeCollections> {
  const client = await clientPromise;
  const db = client.db();
  if (!global.tomatoChallengeIndexes) {
    global.tomatoChallengeIndexes = createIndexes(db);
  }
  await global.tomatoChallengeIndexes;
  return {
    db,
    actors: db.collection("challengeActors"),
    orders: db.collection("challengeOrders"),
    locations: db.collection("challengeRiderLocations"),
    offers: db.collection("challengeOffers"),
    reservations: db.collection("challengeRiderReservations"),
    batches: db.collection("challengeDispatchBatches"),
    paymentEvents: db.collection("challengePaymentEvents"),
    rateLimits: db.collection("challengeApiRateLimits"),
    dispatchHeartbeats: db.collection("challengeDispatchHeartbeats"),
  };
}

async function createIndexes(db: Db) {
  await Promise.all([
    db.collection("challengeActors").createIndex({ role: 1 }),
    db.collection("challengeOrders").createIndex(
      { customerId: 1, idempotencyKey: 1 },
      { unique: true, partialFilterExpression: { idempotencyKey: { $exists: true } } },
    ),
    db.collection("challengeOrders").createIndex({ status: 1, "dispatch.state": 1, "dispatch.nextAttemptAt": 1 }),
    db.collection("challengeOrders").createIndex({ status: 1, pickupCell: 1, riderId: 1 }),
    db.collection("challengeOrders").createIndex({ "dispatch.leaseUntil": 1 }),
    db.collection("challengeRiderLocations").createIndex({ location: "2dsphere" }),
    db.collection("challengeRiderLocations").createIndex({ updatedAt: 1 }),
    db.collection("challengeRiderLocations").createIndex({ cell: 1, updatedAt: 1 }),
    db.collection("challengeOffers").createIndex(
      { orderId: 1 },
      { unique: true, partialFilterExpression: { status: "PENDING" } },
    ),
    db.collection("challengeOffers").createIndex({ orderId: 1, riderId: 1 }),
    db.collection("challengeOffers").createIndex({ status: 1, expiresAt: 1 }),
    db.collection("challengeOffers").createIndex({ batchId: 1, status: 1 }),
    db.collection("challengeRiderReservations").createIndex(
      { riderId: 1, slot: 1 },
      { unique: true, partialFilterExpression: { active: true } },
    ),
    db.collection("challengeRiderReservations").createIndex(
      { orderId: 1 },
      { unique: true, partialFilterExpression: { active: true } },
    ),
    db.collection("challengePaymentEvents").createIndex({ orderId: 1 }),
    db.collection("challengeDispatchBatches").createIndex({ status: 1, expiresAt: 1 }),
    db.collection("challengeDispatchBatches").createIndex({ status: 1, acceptLeaseUntil: 1 }),
    db.collection("challengeDispatchBatches").createIndex({ orderIds: 1 }),
    db.collection("challengeApiRateLimits").createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
  ]);
}

export function jsonError(code: string, message: string, status = 400) {
  return Response.json({ error: { code, message } }, { status });
}

export async function readJsonObject(
  req: Request,
): Promise<{ body: Record<string, unknown> } | { error: Response }> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return { error: jsonError("VALIDATION_ERROR", "Invalid JSON") };
  }
  if (!isJsonObject(body)) {
    return { error: jsonError("VALIDATION_ERROR", "Request body must be a JSON object") };
  }
  return { body };
}

export function isJsonObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export function isCoordinateLocation(value: unknown): value is { lat: number; lng: number } {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const location = value as Record<string, unknown>;
  return typeof location.lat === "number" && Number.isFinite(location.lat) &&
    location.lat >= -90 && location.lat <= 90 &&
    typeof location.lng === "number" && Number.isFinite(location.lng) &&
    location.lng >= -180 && location.lng <= 180;
}

export function randomId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function toPoint(location: { lat: number; lng: number }): Point {
  return { type: "Point", coordinates: [location.lng, location.lat] };
}

export function fromPoint(point?: Point): { lat: number; lng: number } | null {
  return point ? { lat: point.coordinates[1], lng: point.coordinates[0] } : null;
}
