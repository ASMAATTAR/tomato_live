import {
  challengeCollections,
  distanceKm,
  fromPoint,
  locationCell,
  randomId,
  toPoint,
} from "./challengeDb";
import {
  canBatchOrders,
  chooseSurgeCandidate,
  neighboringCells,
  selectDispatchRiderCandidates,
} from "./dispatchPolicy";
import { recoverDispatchBatches } from "./dispatchBatches";
import type { ChallengeOrder, RiderLocation } from "./challengeDb";
import type { Filter } from "mongodb";

const OFFER_LIFETIME_MS = 30_000;
const RIDER_SILENCE_MS = 60_000;
const DISPATCH_RADIUS_METERS = 15_000;
const JOB_LEASE_MS = 15_000;
const RETRY_DELAY_MS = 5_000;
const SURGE_CANDIDATE_LIMIT = 200;
const BATCH_CANDIDATE_LIMIT = 100;

type ClaimedOrder = { order: ChallengeOrder; leaseId: string };
type CapacityReservation = { orderId: string; reservationId: string };

async function chooseQueuedOrder(now: Date): Promise<ChallengeOrder | undefined> {
  const { orders, locations, actors, reservations } = await challengeCollections();
  const eligibility: Filter<ChallengeOrder> = {
    status: "READY",
    riderId: null,
    $or: [
      { "dispatch.state": "QUEUED", "dispatch.nextAttemptAt": { $lte: now } },
      { "dispatch.state": "PROCESSING", "dispatch.leaseUntil": { $lte: now } },
    ],
  };
  const candidates = await orders.find(eligibility).sort({ createdAt: 1 }).limit(SURGE_CANDIDATE_LIMIT).toArray();
  if (!candidates.length) return undefined;

  const cells = new Set<string>();
  for (const candidate of candidates) {
    for (const cell of neighboringCells(candidate.pickupCell || locationCell(candidate.pickupLocation))) {
      cells.add(cell);
    }
  }
  const cellList = Array.from(cells);
  const [readyOrderCounts, freshLocations] = await Promise.all([
    orders.aggregate<{ _id: string; count: number }>([
      {
        $match: {
          status: "READY",
          riderId: null,
          "dispatch.state": "QUEUED",
          "dispatch.nextAttemptAt": { $lte: now },
          pickupCell: { $in: cellList },
        },
      },
      { $group: { _id: "$pickupCell", count: { $sum: 1 } } },
    ]).toArray(),
    locations.find(
      { cell: { $in: cellList }, updatedAt: { $gte: new Date(now.getTime() - RIDER_SILENCE_MS) } },
      { projection: { _id: 1, cell: 1 } },
    ).toArray(),
  ]);
  const riderIds = freshLocations.map(location => location._id);
  const [riderActors, activeReservations] = await Promise.all([
    actors.find({ _id: { $in: riderIds }, role: "rider" }).toArray(),
    reservations.aggregate<{ _id: string; count: number }>([
      { $match: { active: true, riderId: { $in: riderIds } } },
      { $group: { _id: "$riderId", count: { $sum: 1 } } },
    ]).toArray(),
  ]);
  const actorById = new Map(riderActors.map(rider => [rider._id, rider]));
  const reservationsByRider = new Map(activeReservations.map(item => [item._id, item.count]));
  const readyOrdersByCell = new Map(readyOrderCounts.map(item => [item._id, item.count]));
  const availableRidersByCell = new Map<string, number>();
  for (const location of freshLocations) {
    const rider = actorById.get(location._id);
    if (!rider || !location.cell) continue;
    const capacity = typeof rider.capacity === "number" && Number.isInteger(rider.capacity) && rider.capacity > 0
      ? rider.capacity
      : 2;
    if ((reservationsByRider.get(location._id) || 0) >= capacity) continue;
    availableRidersByCell.set(location.cell, (availableRidersByCell.get(location.cell) || 0) + 1);
  }

  return chooseSurgeCandidate(candidates, readyOrdersByCell, availableRidersByCell);
}

async function claimOrder(orderId: string, now: Date): Promise<ClaimedOrder | undefined> {
  const { orders } = await challengeCollections();
  const leaseId = randomId("lease");
  const job = await orders.findOneAndUpdate(
    {
      _id: orderId,
      status: "READY",
      riderId: null,
      $or: [
        { "dispatch.state": "QUEUED", "dispatch.nextAttemptAt": { $lte: now } },
        { "dispatch.state": "PROCESSING", "dispatch.leaseUntil": { $lte: now } },
      ],
    },
    {
      $set: {
        "dispatch.state": "PROCESSING",
        "dispatch.leaseId": leaseId,
        "dispatch.leaseUntil": new Date(now.getTime() + JOB_LEASE_MS),
      },
    },
    { returnDocument: "after" },
  );
  return job.value ? { order: job.value, leaseId } : undefined;
}

async function claimBatchPartner(order: ChallengeOrder, now: Date): Promise<ClaimedOrder | undefined> {
  const { orders } = await challengeCollections();
  const candidates = await orders.find({
    _id: { $ne: order._id },
    status: "READY",
    riderId: null,
    restaurantId: order.restaurantId,
    "dispatch.state": "QUEUED",
    "dispatch.nextAttemptAt": { $lte: now },
  }).sort({ createdAt: 1 }).limit(BATCH_CANDIDATE_LIMIT).toArray();

  for (const candidate of candidates) {
    if (!canBatchOrders(order, candidate)) continue;
    const leaseId = randomId("lease");
    const claimed = await orders.findOneAndUpdate(
      {
        _id: candidate._id,
        status: "READY",
        riderId: null,
        "dispatch.state": "QUEUED",
        "dispatch.nextAttemptAt": { $lte: now },
      },
      {
        $set: {
          "dispatch.state": "PROCESSING",
          "dispatch.leaseId": leaseId,
          "dispatch.leaseUntil": new Date(now.getTime() + JOB_LEASE_MS),
        },
      },
      { returnDocument: "after" },
    );
    if (claimed.value) return { order: claimed.value, leaseId };
  }
  return undefined;
}

async function requeueClaimedOrder(claimed: ClaimedOrder): Promise<void> {
  const { orders } = await challengeCollections();
  const now = new Date();
  await orders.updateOne(
    { _id: claimed.order._id, status: "READY", riderId: null, "dispatch.leaseId": claimed.leaseId },
    {
      $set: {
        "dispatch.state": "QUEUED",
        "dispatch.nextAttemptAt": new Date(now.getTime() + RETRY_DELAY_MS),
      },
      $unset: { "dispatch.leaseId": "", "dispatch.leaseUntil": "" },
      $inc: { "dispatch.attempts": 1 },
    },
  );
}

async function reserveCapacity(
  ordersToReserve: ChallengeOrder[],
  riderId: string,
  capacity: number,
): Promise<CapacityReservation[] | undefined> {
  const { reservations } = await challengeCollections();
  const reserved: CapacityReservation[] = [];
  for (const order of ordersToReserve) {
    let reservationCreated = false;
    for (let slot = 0; slot < capacity; slot++) {
      const reservationId = randomId("slot");
      try {
        await reservations.insertOne({
          _id: reservationId,
          orderId: order._id,
          riderId,
          slot,
          active: true,
          createdAt: new Date(),
        });
        reserved.push({ orderId: order._id, reservationId });
        reservationCreated = true;
        break;
      } catch (error) {
        if ((error as { code?: number }).code !== 11000) {
          await reservations.updateMany(
            { _id: { $in: reserved.map(item => item.reservationId) }, active: true },
            { $set: { active: false, releasedAt: new Date() } },
          );
          throw error;
        }
      }
    }
    if (!reservationCreated) {
      await reservations.updateMany(
        { _id: { $in: reserved.map(item => item.reservationId) }, active: true },
        { $set: { active: false, releasedAt: new Date() } },
      );
      return undefined;
    }
  }
  return reserved;
}

async function reserveForNearestRider(
  ordersToAssign: ChallengeOrder[],
  nearbyLocations: RiderLocation[],
  actorById: Map<string, { _id: string; role: string; capacity?: number }>,
  activeCounts: Map<string, number>,
): Promise<{ riderId: string; reservations: CapacityReservation[] } | undefined> {
  const requiredSlots = ordersToAssign.length;
  for (const location of nearbyLocations) {
    const rider = actorById.get(location._id);
    const riderLocation = fromPoint(location.location);
    if (!rider || !riderLocation) continue;
    if (ordersToAssign.some(order =>
      !distanceWithinRadius(riderLocation, order.pickupLocation, DISPATCH_RADIUS_METERS)
    )) continue;
    const capacity = typeof rider.capacity === "number" &&
      Number.isInteger(rider.capacity) && rider.capacity > 0 ? rider.capacity : 2;
    const activeCount = activeCounts.get(location._id) || 0;
    if (capacity - activeCount < requiredSlots) continue;
    const reserved = await reserveCapacity(ordersToAssign, location._id, capacity);
    if (reserved) return { riderId: location._id, reservations: reserved };
  }
  return undefined;
}

function distanceWithinRadius(
  first: { lat: number; lng: number },
  second: { lat: number; lng: number },
  radiusMeters: number,
): boolean {
  return distanceKm(first, second) * 1000 <= radiusMeters;
}

export async function dispatchOneOrder(): Promise<boolean> {
  const now = new Date();
  const selectedOrder = await chooseQueuedOrder(now);
  if (!selectedOrder) return false;
  const primary = await claimOrder(selectedOrder._id, now);
  if (!primary) return false;
  let partner = await claimBatchPartner(primary.order, now);
  let groupedOrders = partner ? [primary.order, partner.order] : [primary.order];

  const { orders, locations, actors, reservations, offers, batches } = await challengeCollections();
  const alreadyOffered = new Set<string>();
  for (const groupedOrder of groupedOrders) {
    const pastOffers = await offers.find(
      { orderId: groupedOrder._id },
      { projection: { riderId: 1 } },
    ).toArray();
    pastOffers.forEach(offer => alreadyOffered.add(offer.riderId));
  }
  const nearbyLocations = await locations.find({
    location: {
      $near: {
        $geometry: toPoint(primary.order.pickupLocation),
        $maxDistance: DISPATCH_RADIUS_METERS,
      },
    },
    updatedAt: { $gte: new Date(Date.now() - RIDER_SILENCE_MS) },
  }).limit(200).toArray();
  const preferredLocations = selectDispatchRiderCandidates(nearbyLocations, alreadyOffered);

  const riderIds = nearbyLocations.map(location => location._id);
  const riderActors = await actors.find({ _id: { $in: riderIds }, role: "rider" }).toArray();
  const actorById = new Map(riderActors.map(rider => [rider._id, rider]));
  const activeCounts = new Map<string, number>();
  const counts = await reservations.aggregate<{ _id: string; count: number }>([
    { $match: { active: true, riderId: { $in: riderIds } } },
    { $group: { _id: "$riderId", count: { $sum: 1 } } },
  ]).toArray();
  for (const count of counts) activeCounts.set(count._id, count.count);

  let riderAssignment = await reserveForNearestRider(groupedOrders, preferredLocations, actorById, activeCounts);
  if (!riderAssignment && partner) {
    await requeueClaimedOrder(partner);
    partner = undefined;
    groupedOrders = [primary.order];
    riderAssignment = await reserveForNearestRider(groupedOrders, preferredLocations, actorById, activeCounts);
  }
  if (!riderAssignment && preferredLocations.length < nearbyLocations.length) {
    riderAssignment = await reserveForNearestRider(groupedOrders, nearbyLocations, actorById, activeCounts);
  }
  if (!riderAssignment) {
    await requeueClaimedOrder(primary);
    return true;
  }

  const batchId = groupedOrders.length === 2 ? randomId("batch") : undefined;
  const offerIds = groupedOrders.map(() => randomId("off"));
  const expiresAt = new Date(Date.now() + OFFER_LIFETIME_MS);
  try {
    if (batchId) {
      await batches.insertOne({
        _id: batchId,
        orderIds: groupedOrders.map(order => order._id),
        offerIds,
        reservationIds: riderAssignment.reservations.map(reservation => reservation.reservationId),
        riderId: riderAssignment.riderId,
        status: "PREPARING",
        expiresAt,
        createdAt: new Date(),
      });
    }
    await offers.insertMany(groupedOrders.map((order, index) => ({
      _id: offerIds[index],
      orderId: order._id,
      riderId: riderAssignment!.riderId,
      status: "PENDING" as const,
      expiresAt,
      reservationId: riderAssignment!.reservations[index].reservationId,
      ...(batchId ? { batchId } : {}),
      createdAt: new Date(),
    })));
    for (let index = 0; index < groupedOrders.length; index++) {
      const claimedOrder = index === 0 ? primary : partner;
      if (!claimedOrder) throw new Error("Batch partner lease was lost");
      const updated = await orders.updateOne(
        { _id: claimedOrder.order._id, status: "READY", riderId: null, "dispatch.leaseId": claimedOrder.leaseId },
        {
          $set: {
            "dispatch.state": "OFFERED",
            "dispatch.offerId": offerIds[index],
            "dispatch.riderId": riderAssignment.riderId,
            "dispatch.expiresAt": expiresAt,
            ...(batchId ? { "dispatch.batchId": batchId } : {}),
          },
          $unset: { "dispatch.leaseId": "", "dispatch.leaseUntil": "", "dispatch.nextAttemptAt": "" },
        },
      );
      if (!updated.modifiedCount) throw new Error(`Lost dispatch lease for order ${claimedOrder.order._id}`);
    }
    if (batchId) {
      const activated = await batches.updateOne(
        { _id: batchId, status: "PREPARING" },
        { $set: { status: "PENDING" } },
      );
      if (!activated.modifiedCount) throw new Error(`Could not activate dispatch batch ${batchId}`);
    }
  } catch (error) {
    if (batchId) {
      await batches.updateOne(
        { _id: batchId, status: { $in: ["PREPARING", "PENDING"] } },
        { $set: { status: "REJECTED" } },
      );
      await offers.updateMany(
        { batchId, status: "PENDING" },
        { $set: { status: "REJECTED" } },
      );
    } else {
      await offers.updateMany(
        { _id: { $in: offerIds }, status: "PENDING" },
        { $set: { status: "REJECTED" } },
      );
    }
    await reservations.updateMany(
      { _id: { $in: riderAssignment.reservations.map(reservation => reservation.reservationId) }, active: true },
      { $set: { active: false, releasedAt: new Date() } },
    );
    await orders.updateMany(
      {
        _id: { $in: groupedOrders.map(order => order._id) },
        status: "READY",
        riderId: null,
      },
      {
        $set: { "dispatch.state": "QUEUED", "dispatch.nextAttemptAt": new Date() },
        $unset: {
          "dispatch.leaseId": "",
          "dispatch.leaseUntil": "",
          "dispatch.offerId": "",
          "dispatch.riderId": "",
          "dispatch.expiresAt": "",
          "dispatch.batchId": "",
        },
      },
    );
    throw error;
  }
  return true;
}

export async function expireDueOffers(): Promise<void> {
  const { offers, orders, reservations } = await challengeCollections();
  const now = new Date();
  const due = await offers.find({
    status: "PENDING",
    batchId: { $exists: false },
    expiresAt: { $lte: now },
  }).limit(200).toArray();
  for (const offer of due) {
    const expired = await offers.updateOne(
      { _id: offer._id, status: "PENDING", expiresAt: { $lte: now } },
      { $set: { status: "EXPIRED" } },
    );
    if (!expired.modifiedCount) continue;
    await orders.updateOne(
      {
        _id: offer.orderId,
        status: "READY",
        riderId: null,
        "dispatch.offerId": offer._id,
      },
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
    await reservations.updateOne(
      { _id: offer.reservationId, active: true },
      { $set: { active: false, releasedAt: new Date() } },
    );
  }
}

export async function recoverAcceptingOffers(): Promise<void> {
  const { offers, orders, reservations } = await challengeCollections();
  const expiredClaims = await offers.find({
    status: "ACCEPTING",
    batchId: { $exists: false },
    claimLeaseUntil: { $lte: new Date() },
  }).limit(200).toArray();
  for (const offer of expiredClaims) {
    const order = await orders.findOne({ _id: offer.orderId });
    if (order?.riderId === offer.riderId) {
      await offers.updateOne(
        { _id: offer._id, status: "ACCEPTING", claimLeaseId: offer.claimLeaseId },
        { $set: { status: "ACCEPTED" }, $unset: { claimLeaseId: "", claimLeaseUntil: "" } },
      );
      continue;
    }
    if (offer.expiresAt > new Date()) {
      await offers.updateOne(
        { _id: offer._id, status: "ACCEPTING", claimLeaseId: offer.claimLeaseId },
        { $set: { status: "PENDING" }, $unset: { claimLeaseId: "", claimLeaseUntil: "" } },
      );
      await orders.updateOne(
        { _id: offer.orderId, "dispatch.acceptLeaseId": offer.claimLeaseId },
        { $unset: { "dispatch.acceptLeaseId": "", "dispatch.acceptLeaseUntil": "" } },
      );
      continue;
    }
    const expired = await offers.updateOne(
      { _id: offer._id, status: "ACCEPTING", claimLeaseId: offer.claimLeaseId },
      { $set: { status: "EXPIRED" }, $unset: { claimLeaseId: "", claimLeaseUntil: "" } },
    );
    if (expired.modifiedCount) {
      await orders.updateOne(
        { _id: offer.orderId, status: "READY", riderId: null, "dispatch.offerId": offer._id },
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
      await reservations.updateOne(
        { _id: offer.reservationId, active: true },
        { $set: { active: false, releasedAt: new Date() } },
      );
    }
  }
}

export async function repairReservations(): Promise<void> {
  const { orders, offers, reservations } = await challengeCollections();
  const now = new Date();
  const expired = await reservations.find({
    active: true,
    createdAt: { $lte: new Date(now.getTime() - JOB_LEASE_MS * 2) },
  }).limit(200).toArray();
  for (const reservation of expired) {
    const order = await orders.findOne({ _id: reservation.orderId });
    if (order?.riderId === reservation.riderId &&
        ["READY", "PICKED_UP"].includes(order.status)) continue;
    const activeOffer = await offers.findOne({
      reservationId: reservation._id,
      status: { $in: ["PENDING", "ACCEPTING"] },
      $or: [
        { status: "PENDING", expiresAt: { $gt: now } },
        { status: "ACCEPTING", claimLeaseUntil: { $gt: now } },
      ],
    });
    if (activeOffer) continue;
    await reservations.updateOne(
      { _id: reservation._id, active: true },
      { $set: { active: false, releasedAt: new Date() } },
    );
  }
}

export async function runDispatchWorker() {
  const { db, dispatchHeartbeats } = await challengeCollections();
  console.log(`Tomato Live dispatch worker connected to ${db.databaseName}`);
  let nextHeartbeatAt = 0;
  while (true) {
    try {
      if (Date.now() >= nextHeartbeatAt) {
        const now = new Date();
        await dispatchHeartbeats.updateOne(
          { _id: "dispatch" },
          { $set: { updatedAt: now } },
          { upsert: true },
        );
        nextHeartbeatAt = now.getTime() + 5_000;
      }
      await recoverDispatchBatches();
      await expireDueOffers();
      await recoverAcceptingOffers();
      await repairReservations();
      const worked = await Promise.all(Array.from({ length: 8 }, () => dispatchOneOrder()));
      if (!worked.some(Boolean)) await new Promise(resolve => setTimeout(resolve, 250));
    } catch (error) {
      console.error("Dispatch worker cycle failed:", error);
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
  }
}
