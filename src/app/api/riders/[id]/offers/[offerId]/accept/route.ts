import { NextRequest, NextResponse } from "next/server";
import { authActor, challengeCollections, jsonError, randomId } from "@/lib/challengeDb";
import { actorRateLimitIdentity, enforceRateLimit } from "@/lib/rateLimit";
import { acceptDispatchBatch } from "@/lib/dispatchBatches";

export async function POST(req: NextRequest, { params }: { params: { id: string; offerId: string } }) {
  const actor = authActor(req, ["rider", "admin"]);
  if (!actor) return jsonError("UNAUTHORIZED", "Valid rider authentication is required", 401);
  if (actor.role !== "admin" && actor.id !== params.id) {
    return jsonError("FORBIDDEN", "You cannot accept for another rider", 403);
  }
  const limited = await enforceRateLimit(actorRateLimitIdentity(actor.id), 300);
  if (limited) return limited;
  const { actors, offers, orders, reservations } = await challengeCollections();
  const offer = await offers.findOne({ _id: params.offerId, riderId: params.id });
  if (!offer) {
    return jsonError("NOT_FOUND", "Offer not found", 404);
  }
  const order = await orders.findOne({ _id: offer.orderId });
  if (!order) return jsonError("NOT_FOUND", "Order not found", 404);
  if (offer.batchId) {
    const acceptedBatch = await acceptDispatchBatch(offer.batchId, offer._id, order._id, params.id);
    if (!acceptedBatch) return jsonError("CONFLICT", "Batch offer is no longer available", 409);
    return NextResponse.json({
      id: acceptedBatch.orderId,
      status: acceptedBatch.status,
      total: acceptedBatch.total,
    });
  }
  if (offer.status === "ACCEPTED" && order.riderId === params.id) {
    return NextResponse.json({ id: order.id, status: order.status, total: order.total });
  }
  if (offer.status !== "PENDING") return jsonError("CONFLICT", "Offer is no longer available", 409);
  if (offer.expiresAt.getTime() <= Date.now()) return jsonError("CONFLICT", "Offer expired", 409);
  if (order.status !== "READY" || order.riderId || order.dispatch?.offerId !== offer._id) {
    return jsonError("CONFLICT", "Order is no longer dispatchable", 409);
  }

  const rider = await actors.findOne({ _id: params.id, role: "rider" });
  if (!rider) return jsonError("NOT_FOUND", "Rider not found", 404);
  const leaseId = randomId("accept");
  const leaseUntil = new Date(Date.now() + 15_000);
  const acceptLease = await orders.updateOne(
    {
      _id: order._id,
      status: "READY",
      riderId: null,
      "dispatch.offerId": offer._id,
      $or: [
        { "dispatch.acceptLeaseUntil": { $exists: false } },
        { "dispatch.acceptLeaseUntil": { $lte: new Date() } },
      ],
    },
    { $set: { "dispatch.acceptLeaseId": leaseId, "dispatch.acceptLeaseUntil": leaseUntil } },
  );
  if (!acceptLease.modifiedCount) return jsonError("CONFLICT", "Offer is already being accepted", 409);

  const claimedOffer = await offers.findOneAndUpdate(
    { _id: offer._id, status: "PENDING", expiresAt: { $gt: new Date() } },
    { $set: { status: "ACCEPTING", claimLeaseId: leaseId, claimLeaseUntil: leaseUntil } },
    { returnDocument: "after" },
  );
  if (!claimedOffer.value) {
    await orders.updateOne(
      { _id: order._id, "dispatch.acceptLeaseId": leaseId },
      { $unset: { "dispatch.acceptLeaseId": "", "dispatch.acceptLeaseUntil": "" } },
    );
    return jsonError("CONFLICT", "Offer expired or is already being accepted", 409);
  }

  const reservation = await reservations.findOne({
    _id: offer.reservationId,
    orderId: order._id,
    riderId: params.id,
    active: true,
  });
  if (!reservation) {
    await offers.updateOne(
      { _id: offer._id, status: "ACCEPTING", claimLeaseId: leaseId },
      { $set: { status: "REJECTED" }, $unset: { claimLeaseId: "", claimLeaseUntil: "" } },
    );
    await orders.updateOne(
      { _id: order._id, status: "READY", riderId: null, "dispatch.offerId": offer._id, "dispatch.acceptLeaseId": leaseId },
      {
        $set: { "dispatch.state": "QUEUED", "dispatch.nextAttemptAt": new Date() },
        $unset: {
          "dispatch.offerId": "",
          "dispatch.riderId": "",
          "dispatch.expiresAt": "",
          "dispatch.acceptLeaseId": "",
          "dispatch.acceptLeaseUntil": "",
        },
      },
    );
    return jsonError("CONFLICT", "Offer capacity reservation is no longer available", 409);
  }

  const now = new Date();
  const assigned = await orders.findOneAndUpdate(
    {
      _id: order._id,
      status: "READY",
      riderId: null,
      "dispatch.offerId": offer._id,
      "dispatch.acceptLeaseId": leaseId,
      "dispatch.acceptLeaseUntil": { $gt: new Date() },
    },
    {
      $set: { riderId: params.id, updatedAt: now, "dispatch.state": "DONE" },
      $unset: {
        "dispatch.expiresAt": "",
        "dispatch.riderId": "",
        "dispatch.acceptLeaseId": "",
        "dispatch.acceptLeaseUntil": "",
      },
    },
    { returnDocument: "after" },
  );
  if (!assigned.value) {
    const rejectedOffer = await offers.updateOne(
      { _id: offer._id, status: "ACCEPTING", claimLeaseId: leaseId },
      { $set: { status: "REJECTED" }, $unset: { claimLeaseId: "", claimLeaseUntil: "" } },
    );
    if (rejectedOffer.modifiedCount) {
      await reservations.updateOne(
        { _id: reservation._id, active: true },
        { $set: { active: false, releasedAt: now } },
      );
      await orders.updateOne(
        {
          _id: order._id,
          status: "READY",
          riderId: null,
          "dispatch.offerId": offer._id,
          "dispatch.acceptLeaseId": leaseId,
        },
        {
          $set: { "dispatch.state": "QUEUED", "dispatch.nextAttemptAt": now },
          $unset: {
            "dispatch.offerId": "",
            "dispatch.riderId": "",
            "dispatch.expiresAt": "",
            "dispatch.acceptLeaseId": "",
            "dispatch.acceptLeaseUntil": "",
          },
        },
      );
    }
    return jsonError("CONFLICT", "Order is no longer dispatchable", 409);
  }

  await offers.updateOne(
    { _id: offer._id, status: "ACCEPTING", claimLeaseId: leaseId },
    { $set: { status: "ACCEPTED" }, $unset: { claimLeaseId: "", claimLeaseUntil: "" } },
  );
  await offers.updateMany(
    { orderId: order._id, _id: { $ne: offer._id }, status: "PENDING" },
    { $set: { status: "REJECTED" } },
  );
  return NextResponse.json({ id: assigned.value.id, status: assigned.value.status, total: assigned.value.total });
}
