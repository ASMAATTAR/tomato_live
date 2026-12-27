import { NextRequest, NextResponse } from "next/server";
import { authActor, challengeCollections, jsonError, OrderStatus, readJsonObject } from "@/lib/challengeDb";
import { actorRateLimitIdentity, enforceRateLimit } from "@/lib/rateLimit";
import { rejectPendingDispatchBatch } from "@/lib/dispatchBatches";

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const actor = authActor(req);
  if (!actor) return jsonError("UNAUTHORIZED", "Valid authentication is required", 401);
  const limited = await enforceRateLimit(actorRateLimitIdentity(actor.id), 300);
  if (limited) return limited;
  const parsed = await readJsonObject(req);
  if ("error" in parsed) return parsed.error;
  if (typeof parsed.body.status !== "string") {
    return jsonError("VALIDATION_ERROR", "status must be a string");
  }
  const nextStatus = parsed.body.status as OrderStatus;
  const { orders, reservations } = await challengeCollections();
  const order = await orders.findOne({ _id: params.id });
  if (!order) return jsonError("NOT_FOUND", "Order not found", 404);

  if (nextStatus === "CANCELLED") {
    if (!["admin", "customer", "restaurant"].includes(actor.role) ||
        (actor.role === "customer" && actor.id !== order.customerId) ||
        (actor.role === "restaurant" && actor.id !== order.restaurantId)) {
      return jsonError("FORBIDDEN", "You cannot cancel this order", 403);
    }
    if (!["PLACED", "ACCEPTED", "READY"].includes(order.status)) {
      return jsonError("CONFLICT", `Cannot cancel order in ${order.status} status`, 409);
    }
  } else if (nextStatus === "READY") {
    if (actor.role !== "restaurant" || actor.id !== order.restaurantId) {
      return jsonError("FORBIDDEN", "Only the assigned restaurant can mark an order ready", 403);
    }
  } else if (nextStatus === "PICKED_UP" || nextStatus === "DELIVERED") {
    if (actor.role !== "rider" || actor.id !== order.riderId) {
      return jsonError("FORBIDDEN", "Only the assigned rider can update this status", 403);
    }
  } else {
    return jsonError("VALIDATION_ERROR", "Unsupported status");
  }

  const legal: Record<string, OrderStatus[]> = {
    PLACED: ["CANCELLED", "ACCEPTED"],
    ACCEPTED: ["READY", "CANCELLED"],
    READY: ["PICKED_UP", "CANCELLED"],
    PICKED_UP: ["DELIVERED"],
  };
  if (nextStatus !== "CANCELLED" && !(legal[order.status] || []).includes(nextStatus)) {
    return jsonError("CONFLICT", `Illegal transition ${order.status} -> ${nextStatus}`, 409);
  }
  if (order.dispatch?.batchId) {
    const { batches } = await challengeCollections();
    const batch = await batches.findOne({ _id: order.dispatch.batchId });
    if (batch?.status === "ACCEPTING") {
      return jsonError("CONFLICT", "Batch offer acceptance is in progress; retry the status update shortly", 409);
    }
    if (nextStatus === "CANCELLED" && batch?.status === "PENDING") {
      const rejected = await rejectPendingDispatchBatch(batch._id);
      if (!rejected) {
        const currentBatch = await batches.findOne({ _id: batch._id });
        if (currentBatch?.status === "ACCEPTING") {
          return jsonError("CONFLICT", "Batch offer acceptance is in progress; retry cancellation shortly", 409);
        }
      }
    }
  }

  const now = new Date();
  const currentState = { _id: order._id, status: order.status, riderId: order.riderId };
  const update = nextStatus === "READY"
    ? await orders.findOneAndUpdate(
      currentState,
      {
        $set: {
          status: "READY",
          updatedAt: now,
          dispatch: { state: "QUEUED", nextAttemptAt: now, attempts: 0 },
        },
        $push: { statusHistory: { status: nextStatus, at: now } },
      },
      { returnDocument: "after" },
    )
    : await orders.findOneAndUpdate(
      currentState,
      {
        $set: { status: nextStatus, updatedAt: now },
        $push: { statusHistory: { status: nextStatus, at: now } },
      },
      { returnDocument: "after" },
    );
  const updatedOrder = update.value;
  if (!updatedOrder) return jsonError("CONFLICT", "Order changed; refresh and retry", 409);

  if (nextStatus === "DELIVERED" || nextStatus === "CANCELLED") {
    await reservations.updateMany(
      { orderId: order._id, active: true },
      { $set: { active: false, releasedAt: now } },
    );
  }
  return NextResponse.json({ id: updatedOrder.id, status: updatedOrder.status, total: updatedOrder.total });
}
