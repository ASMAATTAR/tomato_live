import { NextRequest, NextResponse } from "next/server";
import {
  authActor,
  challengeCollections,
  isCoordinateLocation,
  jsonError,
  locationCell,
  readJsonObject,
  toPoint,
} from "@/lib/challengeDb";
import { actorRateLimitIdentity, enforceRateLimit } from "@/lib/rateLimit";

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const actor = authActor(req, ["rider", "admin"]);
  if (!actor) return jsonError("UNAUTHORIZED", "Valid rider authentication is required", 401);
  if (actor.role !== "admin" && actor.id !== params.id) {
    return jsonError("FORBIDDEN", "You cannot update another rider location", 403);
  }
  const limited = await enforceRateLimit(actorRateLimitIdentity(actor.id), 300);
  if (limited) return limited;
  const parsed = await readJsonObject(req);
  if ("error" in parsed) return parsed.error;
  if (!isCoordinateLocation(parsed.body)) {
    return jsonError("VALIDATION_ERROR", "lat and lng must be valid coordinates");
  }
  const location = parsed.body;
  const { actors, locations } = await challengeCollections();
  const rider = await actors.findOne({ _id: params.id, role: "rider" });
  if (!rider) return jsonError("NOT_FOUND", "Rider not found", 404);
  await locations.updateOne(
    { _id: params.id },
    { $set: { location: toPoint(location), cell: locationCell(location), updatedAt: new Date() } },
    { upsert: true },
  );
  return NextResponse.json({ ok: true });
}
