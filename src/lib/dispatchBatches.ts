import { challengeCollections, randomId } from "./challengeDb";

const ACCEPT_LEASE_MS = 15_000;
const PREPARING_LEASE_MS = 30_000;
const RECOVERY_BATCH_SIZE = 200;

async function releaseBatch(batchId: string, finalStatus: "EXPIRED" | "REJECTED"): Promise<void> {
  const { batches, orders, offers, reservations } = await challengeCollections();
  const batch = await batches.findOne({ _id: batchId });
  if (!batch) return;
  const now = new Date();
  await offers.updateMany(
    { batchId, status: { $in: ["PENDING", "ACCEPTING"] } },
    { $set: { status: finalStatus }, $unset: { claimLeaseId: "", claimLeaseUntil: "" } },
  );
  await orders.updateMany(
    { _id: { $in: batch.orderIds }, status: "READY", "dispatch.batchId": batchId },
    {
      $set: {
        riderId: null,
        updatedAt: now,
        "dispatch.state": "QUEUED",
        "dispatch.nextAttemptAt": now,
      },
      $unset: {
        "dispatch.batchId": "",
        "dispatch.offerId": "",
        "dispatch.riderId": "",
        "dispatch.expiresAt": "",
        "dispatch.acceptLeaseId": "",
        "dispatch.acceptLeaseUntil": "",
      },
    },
  );
  await reservations.updateMany(
    { _id: { $in: batch.reservationIds }, active: true },
    { $set: { active: false, releasedAt: now } },
  );
}

export async function rejectPendingDispatchBatch(batchId: string): Promise<boolean> {
  const { batches } = await challengeCollections();
  const rejected = await batches.updateOne(
    { _id: batchId, status: "PENDING" },
    { $set: { status: "REJECTED" } },
  );
  if (!rejected.modifiedCount) return false;
  await releaseBatch(batchId, "REJECTED");
  return true;
}

export async function completeDispatchBatch(batchId: string, leaseId: string): Promise<boolean> {
  const { batches, orders, offers, reservations } = await challengeCollections();
  const batch = await batches.findOne({ _id: batchId, status: "ACCEPTING", acceptLeaseId: leaseId });
  if (!batch) return false;

  const [batchOrders, batchReservations, batchOffers] = await Promise.all([
    orders.find({ _id: { $in: batch.orderIds } }).toArray(),
    reservations.find({
      _id: { $in: batch.reservationIds },
      riderId: batch.riderId,
      active: true,
    }).toArray(),
    offers.find({ _id: { $in: batch.offerIds }, batchId }).toArray(),
  ]);
  const reservationOrderIds = new Set(batchReservations.map(reservation => reservation.orderId));
  const offerOrderIds = new Set(batchOffers.map(offer => offer.orderId));
  const valid = batchOrders.length === batch.orderIds.length &&
    batchReservations.length === batch.orderIds.length &&
    batchOffers.length === batch.orderIds.length &&
    batchOrders.every(order =>
      order.status === "READY" &&
      (order.riderId === null || order.riderId === batch.riderId) &&
      order.dispatch?.batchId === batchId &&
      reservationOrderIds.has(order._id) &&
      offerOrderIds.has(order._id),
    );
  if (!valid) {
    const rejected = await batches.updateOne(
      { _id: batchId, status: "ACCEPTING", acceptLeaseId: leaseId },
      { $set: { status: "REJECTED" }, $unset: { acceptLeaseId: "", acceptLeaseUntil: "" } },
    );
    if (rejected.modifiedCount) await releaseBatch(batchId, "REJECTED");
    return false;
  }

  for (const order of batchOrders) {
    if (order.riderId === batch.riderId) continue;
    const assigned = await orders.findOneAndUpdate(
      { _id: order._id, status: "READY", riderId: null, "dispatch.batchId": batchId },
      {
        $set: {
          riderId: batch.riderId,
          updatedAt: new Date(),
          "dispatch.state": "DONE",
        },
      },
      { returnDocument: "after" },
    );
    if (!assigned.value) {
      const current = await orders.findOne({ _id: order._id });
      if (current?.status !== "READY" || current.riderId !== batch.riderId ||
          current.dispatch?.batchId !== batchId) {
        const rejected = await batches.updateOne(
          { _id: batchId, status: "ACCEPTING", acceptLeaseId: leaseId },
          { $set: { status: "REJECTED" }, $unset: { acceptLeaseId: "", acceptLeaseUntil: "" } },
        );
        if (rejected.modifiedCount) await releaseBatch(batchId, "REJECTED");
        return false;
      }
    }
  }

  const accepted = await batches.updateOne(
    { _id: batchId, status: "ACCEPTING", acceptLeaseId: leaseId },
    {
      $set: { status: "ACCEPTED", acceptedAt: new Date() },
      $unset: { acceptLeaseId: "", acceptLeaseUntil: "" },
    },
  );
  if (!accepted.modifiedCount) {
    const current = await batches.findOne({ _id: batchId });
    if (current?.status !== "ACCEPTED") return false;
  }

  await Promise.all([
    offers.updateMany(
      { batchId, status: { $in: ["PENDING", "ACCEPTING"] } },
      { $set: { status: "ACCEPTED" }, $unset: { claimLeaseId: "", claimLeaseUntil: "" } },
    ),
    orders.updateMany(
      { _id: { $in: batch.orderIds }, "dispatch.batchId": batchId },
      {
        $unset: {
          "dispatch.riderId": "",
          "dispatch.expiresAt": "",
          "dispatch.acceptLeaseId": "",
          "dispatch.acceptLeaseUntil": "",
        },
      },
    ),
  ]);
  return true;
}

export async function acceptDispatchBatch(
  batchId: string,
  offerId: string,
  orderId: string,
  riderId: string,
): Promise<{ orderId: string; status: string; total: number } | null> {
  const { batches, orders, offers } = await challengeCollections();
  for (let attempt = 0; attempt < 100; attempt++) {
    const batch = await batches.findOne({ _id: batchId, riderId });
    if (!batch || !batch.orderIds.includes(orderId) || !batch.offerIds.includes(offerId)) return null;
    if (batch.status === "ACCEPTED") {
      const order = await orders.findOne({ _id: orderId, riderId });
      return order ? { orderId: order.id, status: order.status, total: order.total } : null;
    }
    if (batch.status === "EXPIRED" || batch.status === "REJECTED" ||
        batch.status === "PREPARING" && Date.now() - batch.createdAt.getTime() < PREPARING_LEASE_MS) {
      return null;
    }
    if (batch.status === "PENDING" && batch.expiresAt.getTime() <= Date.now()) return null;

    const leaseId = randomId("batch_accept");
    const leaseUntil = new Date(Date.now() + ACCEPT_LEASE_MS);
    const claim = await batches.findOneAndUpdate(
      {
        _id: batchId,
        riderId,
        $or: [
          { status: "PENDING", expiresAt: { $gt: new Date() } },
          { status: "ACCEPTING", acceptLeaseUntil: { $lte: new Date() } },
        ],
      },
      {
        $set: {
          status: "ACCEPTING",
          acceptLeaseId: leaseId,
          acceptLeaseUntil: leaseUntil,
        },
      },
      { returnDocument: "after" },
    );
    if (claim.value) {
      await offers.updateMany(
        { batchId, status: { $in: ["PENDING", "ACCEPTING"] } },
        { $set: { status: "ACCEPTING", claimLeaseId: leaseId, claimLeaseUntil: leaseUntil } },
      );
      const completed = await completeDispatchBatch(batchId, leaseId);
      if (completed) {
        const order = await orders.findOne({ _id: orderId, riderId });
        return order ? { orderId: order.id, status: order.status, total: order.total } : null;
      }
      const current = await batches.findOne({ _id: batchId });
      if (current?.status === "ACCEPTED") {
        const order = await orders.findOne({ _id: orderId, riderId });
        return order ? { orderId: order.id, status: order.status, total: order.total } : null;
      }
      return null;
    }

    const latest = await batches.findOne({ _id: batchId, riderId });
    if (latest?.status !== "ACCEPTING" || latest.acceptLeaseUntil && latest.acceptLeaseUntil <= new Date()) {
      continue;
    }
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  return null;
}

export async function recoverDispatchBatches(): Promise<void> {
  const { batches, offers } = await challengeCollections();
  const now = new Date();
  const preparing = await batches.find({
    status: "PREPARING",
    createdAt: { $lte: new Date(now.getTime() - PREPARING_LEASE_MS) },
  }).limit(RECOVERY_BATCH_SIZE).toArray();
  for (const batch of preparing) {
    const rejected = await batches.updateOne(
      { _id: batch._id, status: "PREPARING" },
      { $set: { status: "REJECTED" } },
    );
    if (rejected.modifiedCount) await releaseBatch(batch._id, "REJECTED");
  }

  const expired = await batches.find({ status: "PENDING", expiresAt: { $lte: now } })
    .limit(RECOVERY_BATCH_SIZE).toArray();
  for (const batch of expired) {
    const markedExpired = await batches.updateOne(
      { _id: batch._id, status: "PENDING", expiresAt: { $lte: now } },
      { $set: { status: "EXPIRED" } },
    );
    if (markedExpired.modifiedCount) await releaseBatch(batch._id, "EXPIRED");
  }

  const expiredClaims = await batches.find({
    status: "ACCEPTING",
    acceptLeaseUntil: { $lte: now },
  }).limit(RECOVERY_BATCH_SIZE).toArray();
  for (const batch of expiredClaims) {
    const leaseId = randomId("batch_recovery");
    const leaseUntil = new Date(Date.now() + ACCEPT_LEASE_MS);
    const claimed = await batches.updateOne(
      { _id: batch._id, status: "ACCEPTING", acceptLeaseUntil: { $lte: now } },
      { $set: { acceptLeaseId: leaseId, acceptLeaseUntil: leaseUntil } },
    );
    if (!claimed.modifiedCount) continue;
    await offers.updateMany(
      { batchId: batch._id, status: { $in: ["PENDING", "ACCEPTING"] } },
      { $set: { status: "ACCEPTING", claimLeaseId: leaseId, claimLeaseUntil: leaseUntil } },
    );
    await completeDispatchBatch(batch._id, leaseId);
  }
}
