import { NextRequest, NextResponse } from "next/server";
import { authActor, challengeCollections, jsonError } from "@/lib/challengeDb";
import { actorRateLimitIdentity, enforceRateLimit } from "@/lib/rateLimit";

export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  const actor = authActor(req);
  if (!actor) return jsonError("UNAUTHORIZED", "Valid authentication is required", 401);
  const limited = await enforceRateLimit(actorRateLimitIdentity(actor.id), 300);
  if (limited) return limited;
  const { orders } = await challengeCollections();
  const order = await orders.findOne({ _id: params.id });
  if (!order) return jsonError("NOT_FOUND", "Order not found", 404);
  if (actor.role !== "admin" && actor.id !== order.customerId &&
      actor.id !== order.restaurantId && actor.id !== order.riderId) {
    return jsonError("FORBIDDEN", "You cannot view this order", 403);
  }
  return NextResponse.json({
    id: order.id,
    status: order.status,
    total: order.total,
    paid: order.paid,
    rider_id: order.riderId,
    dispatch_state: order.dispatch?.state || null,
    delivery_location: order.deliveryLocation,
  });
}
