import { NextRequest, NextResponse } from "next/server";
import {
  authActor,
  challengeCollections,
  isCoordinateLocation,
  jsonError,
  randomId,
  readJsonObject,
  locationCell,
} from "@/lib/challengeDb";
import { actorRateLimitIdentity, enforceRateLimit } from "@/lib/rateLimit";

export async function GET(req: NextRequest) {
  const actor = authActor(req);
  if (!actor) return jsonError("UNAUTHORIZED", "Valid authentication is required", 401);
  const limited = await enforceRateLimit(actorRateLimitIdentity(actor.id), 300);
  if (limited) return limited;

  const { orders: orderCollection } = await challengeCollections();
  const scope = actor.role === "admin" ? {} :
    actor.role === "customer" ? { customerId: actor.id } :
    actor.role === "restaurant" ? { restaurantId: actor.id } :
    { riderId: actor.id };
  const orders = await orderCollection.find(scope).sort({ createdAt: -1 }).limit(200).toArray();
  return NextResponse.json({ orders: orders.map(order => ({
      id: order.id,
      status: order.status,
      total: order.total,
      paid: order.paid,
      customer_id: order.customerId,
      restaurant_id: order.restaurantId,
      rider_id: order.riderId || null,
      dispatch_state: order.dispatch?.state || null,
      delivery_location: order.deliveryLocation,
      created_at: order.createdAt.getTime(),
      updated_at: order.updatedAt.getTime(),
    })) });
}

export async function POST(req: NextRequest) {
  const actor = authActor(req, ["customer", "admin"]);
  if (!actor) return jsonError("UNAUTHORIZED", "Valid customer or admin authentication is required", 401);
  const limited = await enforceRateLimit(actorRateLimitIdentity(actor.id), 300);
  if (limited) return limited;

  const idempotencyKey = req.headers.get("idempotency-key")?.trim();
  if (!idempotencyKey || idempotencyKey.length > 255) {
    return jsonError("VALIDATION_ERROR", "Idempotency-Key header is required and must be at most 255 characters");
  }

  const parsed = await readJsonObject(req);
  if ("error" in parsed) return parsed.error;
  const body = parsed.body;
  if (typeof body.total !== "number" || !Number.isFinite(body.total) || body.total < 0) {
    return jsonError("VALIDATION_ERROR", "total must be a non-negative number");
  }
  if (typeof body.restaurant_id !== "string" || !body.restaurant_id.trim()) {
    return jsonError("VALIDATION_ERROR", "restaurant_id is required");
  }
  if (!isCoordinateLocation(body.delivery_location)) {
    return jsonError("VALIDATION_ERROR", "delivery_location must contain valid lat and lng coordinates");
  }
  if (body.customer_id !== undefined &&
      (typeof body.customer_id !== "string" || !body.customer_id.trim())) {
    return jsonError("VALIDATION_ERROR", "customer_id must be a non-empty string");
  }

  const { actors, orders } = await challengeCollections();
  const customerId = actor.role === "admin" && typeof body.customer_id === "string"
    ? body.customer_id.trim()
    : actor.id;
  const existing = await orders.findOne({ customerId, idempotencyKey });
  if (existing) {
    return NextResponse.json({ id: existing.id, status: existing.status, total: existing.total });
  }

  const restaurantId = body.restaurant_id.trim();
  const restaurant = await actors.findOne({ _id: restaurantId, role: "restaurant" });
  if (!restaurant) {
    return jsonError("VALIDATION_ERROR", "Unknown restaurant_id");
  }

  const pickupLocation = body.pickup_location || body.restaurant_location || { lat: 12.9716, lng: 77.5946 };
  if (!isCoordinateLocation(pickupLocation)) {
    return jsonError("VALIDATION_ERROR", "pickup_location must contain valid lat and lng coordinates");
  }

  const id = randomId("ord");
  const now = new Date();
  const order = {
    _id: id,
    id,
    customerId,
    restaurantId,
    riderId: null,
    status: "PLACED" as const,
    total: body.total,
    paid: false,
    pickupLocation,
    pickupCell: locationCell(pickupLocation),
    deliveryLocation: body.delivery_location,
    idempotencyKey,
    paymentEventIds: [],
    dispatch: { state: "DONE" as const },
    createdAt: now,
    updatedAt: now,
    statusHistory: [{ status: "PLACED" as const, at: now }],
  };
  try {
    await orders.insertOne(order);
  } catch (error) {
    if ((error as { code?: number }).code !== 11000) throw error;
    const duplicate = await orders.findOne({ customerId, idempotencyKey });
    if (!duplicate) throw error;
    return NextResponse.json({ id: duplicate.id, status: duplicate.status, total: duplicate.total });
  }
  return NextResponse.json({ id: order.id, status: order.status, total: order.total }, { status: 201 });
}