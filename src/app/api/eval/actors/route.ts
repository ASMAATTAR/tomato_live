import { NextRequest, NextResponse } from "next/server";
import {
  challengeCollections,
  createToken,
  isCoordinateLocation,
  jsonError,
  locationCell,
  randomId,
  readJsonObject,
  toPoint,
} from "@/lib/challengeDb";
import { enforceRateLimit, ipRateLimitIdentity } from "@/lib/rateLimit";

export async function POST(req: NextRequest) {
  if (!["1", "true", "yes"].includes((process.env.ENABLE_EVAL_ACTORS || "").toLowerCase())) {
    return jsonError("FORBIDDEN", "Evaluation actor creation is disabled", 403);
  }
  const limited = await enforceRateLimit(ipRateLimitIdentity(req, "eval-actors"), 10);
  if (limited) return limited;

  const parsed = await readJsonObject(req);
  if ("error" in parsed) return parsed.error;
  const body = parsed.body;

  if (!isNonNegativeInteger(body.riders) ||
      !isNonNegativeInteger(body.restaurants) ||
      !isNonNegativeInteger(body.customers)) {
    return jsonError("VALIDATION_ERROR", "riders, restaurants and customers must be non-negative integers");
  }
  if (!isCoordinateLocation(body.near)) {
    return jsonError("VALIDATION_ERROR", "near must contain valid latitude and longitude coordinates");
  }
  const riders = body.riders;
  const restaurants = body.restaurants;
  const customers = body.customers;
  const center = body.near;
  const capacity = body.rider_capacity === undefined ? 2 : body.rider_capacity;
  if (typeof capacity !== "number" || !Number.isInteger(capacity) || capacity < 1) {
    return jsonError("VALIDATION_ERROR", "rider_capacity must be a positive integer");
  }

  const { actors, locations } = await challengeCollections();
  const responseRiders: any[] = [];
  const responseRestaurants: any[] = [];
  const responseCustomers: any[] = [];
  for (let i = 0; i < riders; i++) {
    const actor = { id: randomId("rider"), role: "rider" as const, capacity };
    responseRiders.push({ id: actor.id, capacity, token: createToken(actor) });
    await actors.insertOne({ _id: actor.id, role: actor.role, capacity });
    const near = {
      lat: i === 0 ? center.lat : center.lat + (Math.random() - 0.5) * 0.02,
      lng: i === 0 ? center.lng : center.lng + (Math.random() - 0.5) * 0.02,
    };
    await locations.insertOne({
      _id: actor.id,
      location: toPoint(near),
      cell: locationCell(near),
      updatedAt: new Date(),
    });
  }
  for (let i = 0; i < restaurants; i++) {
    const actor = { id: randomId("restaurant"), role: "restaurant" as const };
    responseRestaurants.push({ id: actor.id, token: createToken(actor) });
    await actors.insertOne({ _id: actor.id, role: actor.role });
  }
  for (let i = 0; i < customers; i++) {
    const actor = { id: randomId("customer"), role: "customer" as const };
    responseCustomers.push({ id: actor.id, token: createToken(actor) });
    await actors.insertOne({ _id: actor.id, role: actor.role });
  }

  return NextResponse.json({ riders: responseRiders, restaurants: responseRestaurants, customers: responseCustomers });
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}
