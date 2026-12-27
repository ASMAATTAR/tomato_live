import { challengeCollections, distanceKm, fromPoint } from "./challengeDb";
import type { DispatchDiagnostics, SupportOrder, TrackingData } from "./supportClassification";

export async function getOrderTool(orderId: string): Promise<SupportOrder | null> {
  const { orders } = await challengeCollections();
  const order = await orders.findOne({ _id: orderId });
  if (!order) return null;
  return {
    id: order.id,
    customerId: order.customerId,
    restaurantId: order.restaurantId,
    riderId: order.riderId,
    status: order.status,
    total: order.total,
    paid: order.paid,
    createdAt: order.createdAt,
    statusHistory: order.statusHistory,
    dispatchAttempts: order.dispatch?.attempts || 0,
  };
}

export async function getTrackingTool(orderId: string): Promise<TrackingData | null> {
  const { orders, locations } = await challengeCollections();
  const order = await orders.findOne({ _id: orderId });
  if (!order) return null;

  const locationDoc = order.riderId ? await locations.findOne({ _id: order.riderId }) : null;
  const locationAgeSeconds = locationDoc
    ? Math.max(0, Math.floor((Date.now() - locationDoc.updatedAt.getTime()) / 1000))
    : null;
  const isOnline = locationAgeSeconds !== null && locationAgeSeconds <= 60;
  const riderLocation = isOnline && locationDoc ? fromPoint(locationDoc.location) : null;
  const etaSeconds = riderLocation && !["DELIVERED", "CANCELLED"].includes(order.status)
    ? Math.max(60, Math.round(distanceKm(riderLocation, order.deliveryLocation) / 30 * 3600))
    : null;

  return {
    orderId: order.id,
    status: order.status,
    riderLocation,
    etaSeconds,
    locationAgeSeconds,
  };
}

export async function getDispatchDiagnosticsTool(orderId: string): Promise<DispatchDiagnostics | null> {
  const { orders, offers } = await challengeCollections();
  const order = await orders.findOne({ _id: orderId });
  if (!order) return null;
  const offerRecords = await offers.find({ orderId }).sort({ createdAt: -1 }).toArray();
  const currentStatusAt = [...order.statusHistory].reverse()
    .find(entry => entry.status === order.status)?.at || order.updatedAt;

  return {
    attempts: order.dispatch?.attempts || 0,
    offerCount: offerRecords.length,
    expiredOfferCount: offerRecords.filter(offer => offer.status === "EXPIRED").length,
    latestOfferStatus: offerRecords[0]?.status || null,
    secondsInStatus: Math.max(0, Math.floor((Date.now() - currentStatusAt.getTime()) / 1000)),
  };
}
