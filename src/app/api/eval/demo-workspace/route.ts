import { NextRequest, NextResponse } from "next/server";
import {
  challengeCollections,
  createToken,
  jsonError,
  locationCell,
  toPoint,
  type Role,
} from "@/lib/challengeDb";
import { enforceRateLimit, ipRateLimitIdentity } from "@/lib/rateLimit";

const center = { lat: 12.9716, lng: 77.5946 };
const riders = Array.from({ length: 5 }, (_, index) => ({
  id: `demo_rider_${index + 1}`,
  role: "rider" as const,
  capacity: 2,
  location: {
    lat: center.lat,
    lng: center.lng + (index === 0 ? 0 : (index % 2 ? -1 : 1) * Math.ceil(index / 2) * 0.005),
  },
}));
const restaurants = Array.from({ length: 3 }, (_, index) => ({
  id: `demo_restaurant_${index + 1}`,
  role: "restaurant" as const,
}));
const customers = Array.from({ length: 3 }, (_, index) => ({
  id: `demo_customer_${index + 1}`,
  role: "customer" as const,
}));
const admin = { id: "demo_admin", role: "admin" as const };

export async function POST(req: NextRequest) {
  if (!["1", "true", "yes"].includes((process.env.ENABLE_EVAL_ACTORS || "").toLowerCase())) {
    return jsonError("FORBIDDEN", "Demo workspace creation is disabled", 403);
  }
  const limited = await enforceRateLimit(ipRateLimitIdentity(req, "demo-workspace"), 30);
  if (limited) return limited;

  const { actors, locations } = await challengeCollections();
  const configuredActors: Array<{ id: string; role: Role; capacity?: number }> = [
    ...riders.map(({ id, role, capacity }) => ({ id, role, capacity })),
    ...restaurants,
    ...customers,
    admin,
  ];

  await Promise.all(configuredActors.map(actor =>
    actors.updateOne(
      { _id: actor.id },
      { $set: { role: actor.role, ...(actor.capacity ? { capacity: actor.capacity } : {}) } },
      { upsert: true },
    ),
  ));
  await Promise.all(riders.map(rider =>
    locations.updateOne(
      { _id: rider.id },
      { $set: { location: toPoint(rider.location), cell: locationCell(rider.location), updatedAt: new Date() } },
      { upsert: true },
    ),
  ));

  return NextResponse.json({
    riders: riders.map(({ id, capacity }) => ({
      id,
      capacity,
      token: createToken({ id, role: "rider", capacity }),
    })),
    restaurants: restaurants.map(({ id }) => ({
      id,
      token: createToken({ id, role: "restaurant" }),
    })),
    customers: customers.map(({ id }) => ({
      id,
      token: createToken({ id, role: "customer" }),
    })),
    admin: { id: admin.id, token: createToken(admin) },
  });
}
