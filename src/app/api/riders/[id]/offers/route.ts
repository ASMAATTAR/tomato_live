import { NextRequest, NextResponse } from "next/server";
import { authActor, challengeCollections, jsonError } from "@/lib/challengeDb";
import { actorRateLimitIdentity, enforceRateLimit } from "@/lib/rateLimit";

export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  const actor = authActor(req);
  if (!actor) return jsonError("UNAUTHORIZED", "Valid authentication is required", 401);
  const limited = await enforceRateLimit(actorRateLimitIdentity(actor.id), 300);
  if (limited) return limited;
  if (actor.role !== "admin" && actor.id !== params.id) {
    return jsonError("FORBIDDEN", "You cannot view another rider's offers", 403);
  }
  const { offers: offerCollection, batches } = await challengeCollections();
  const offers = await offerCollection.find({
    riderId: params.id,
    status: "PENDING",
    expiresAt: { $gt: new Date() },
  }).sort({ createdAt: 1 }).toArray();
  const batchIds = offers.flatMap(offer => offer.batchId ? [offer.batchId] : []);
  const visibleBatchIds = new Set((await batches.find(
    { _id: { $in: batchIds }, status: "PENDING", expiresAt: { $gt: new Date() } },
    { projection: { _id: 1 } },
  ).toArray()).map(batch => batch._id));
  return NextResponse.json({
    offers: offers
      .filter(offer => !offer.batchId || visibleBatchIds.has(offer.batchId))
      .map(offer => ({ offer_id: offer._id, order_id: offer.orderId })),
  });
}
