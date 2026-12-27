import { createHmac } from "node:crypto";
import { config } from "dotenv";

config({ path: ".env.local" });

const base = process.env.BASE_URL || "http://localhost:3000";
const orderCount = Number(process.env.RACE_ORDERS || 16);
const acceptanceAttempts = Number(process.env.RACE_ACCEPTS || 8);
const runId = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
const testCenter = { lat: 40.7128, lng: -74.0060 };

type ActorToken = { id: string; token: string; capacity?: number };

async function main() {
  if (!Number.isInteger(orderCount) || orderCount < 1 ||
      !Number.isInteger(acceptanceAttempts) || acceptanceAttempts < 2) {
    throw new Error("RACE_ORDERS must be positive and RACE_ACCEPTS must be at least 2");
  }
  const [databaseModule, workerModule, mongoModule] = await Promise.all([
    import("../src/lib/challengeDb"),
    import("../src/lib/dispatchWorker"),
    import("../src/libs/mongoConnect"),
  ]);
  const { challengeCollections } = databaseModule;
  const { dispatchOneOrder } = workerModule;
  const clientPromise = mongoModule.default;
  const collections = await challengeCollections();
  let actorIds: string[] = [];
  let orderIds: string[] = [];
  let paymentEventIds: string[] = [];

  try {
    const actorSet = await request("/api/eval/actors", {
      method: "POST",
      body: {
        riders: Math.ceil(orderCount / 2),
        restaurants: 1,
        customers: orderCount,
        near: testCenter,
        rider_capacity: 2,
      },
    });
    const riders = actorSet.riders as ActorToken[];
    const restaurant = actorSet.restaurants[0] as ActorToken;
    const customers = actorSet.customers as ActorToken[];
    actorIds = [...riders, restaurant, ...customers].map(actor => actor.id);
    if (riders.length * 2 < orderCount) throw new Error("Simulator has insufficient aggregate rider capacity");

    await allOrThrow(customers.map(async (customer, index) => {
      const order = await request("/api/orders", {
        method: "POST",
        token: customer.token,
        headers: { "Idempotency-Key": `dispatch-race-${runId}-${index}` },
        body: {
          restaurant_id: restaurant.id,
          total: 100 + index,
          pickup_location: testCenter,
          delivery_location: { lat: testCenter.lat + 0.001 + index * 0.00001, lng: testCenter.lng + 0.001 + index * 0.00001 },
        },
      });
      orderIds.push(order.id);
      const eventId = `dispatch-race-payment-${runId}-${index}`;
      paymentEventIds.push(eventId);
      await sendPayment(order.id, order.total, eventId);
      await request(`/api/orders/${order.id}/status`, {
        method: "POST",
        token: restaurant.token,
        body: { status: "READY" },
      });
    }));

    await allOrThrow(Array.from({ length: orderCount * 4 }, () => dispatchOneOrder()));

    const offerDeadline = Date.now() + 20_000;
    let offersByRider: Array<Array<{ offer_id: string; order_id: string }>> = [];
    do {
      offersByRider = await Promise.all(riders.map(async rider => {
        const result = await request(`/api/riders/${rider.id}/offers`, { token: rider.token });
        return result.offers as Array<{ offer_id: string; order_id: string }>;
      }));
      if (offersByRider.reduce((count, riderOffers) => count + riderOffers.length, 0) === orderCount) break;
      await new Promise(resolve => setTimeout(resolve, 250));
    } while (Date.now() < offerDeadline);
    const offers = offersByRider.flatMap((riderOffers, riderIndex) =>
      riderOffers.map(offer => ({ ...offer, rider: riders[riderIndex] })),
    );
    const offersByOrder = new Map<string, number>();
    for (const offer of offers) {
      offersByOrder.set(offer.order_id, (offersByOrder.get(offer.order_id) || 0) + 1);
    }
    if (offers.length !== orderCount || offersByOrder.size !== orderCount ||
        Array.from(offersByOrder.values()).some(count => count !== 1)) {
      const [testOrders, testBatches] = await Promise.all([
        collections.orders.find({ _id: { $in: orderIds } }, {
          projection: { _id: 1, status: 1, "dispatch.state": 1, "dispatch.nextAttemptAt": 1, "dispatch.riderId": 1 },
        }).toArray(),
        collections.batches.find({ orderIds: { $in: orderIds } }).toArray(),
      ]);
      console.error("Dispatch race state:", JSON.stringify({
        orders: testOrders.map(order => ({
          id: order._id,
          status: order.status,
          dispatch: order.dispatch,
        })),
        batches: testBatches.map(batch => ({ id: batch._id, status: batch.status, orderIds: batch.orderIds })),
      }));
      throw new Error(`Expected one distinct pending offer per order; got ${offers.length} offers`);
    }

    const ridersById = new Map(riders.map(rider => [rider.id, rider]));
    const acceptResults = await allOrThrow(offers.map(async offer => {
      const rider = offer.rider;
      const results = await Promise.all(Array.from({ length: acceptanceAttempts }, async () => {
        const response = await fetch(`${base}/api/riders/${rider.id}/offers/${offer.offer_id}/accept`, {
          method: "POST",
          headers: { Authorization: `Bearer ${rider.token}` },
        });
        const payload = await response.json();
        if (response.status !== 200 && response.status !== 409) {
          throw new Error(`Offer acceptance returned ${response.status}: ${JSON.stringify(payload)}`);
        }
        return response.status;
      }));
      if (!results.includes(200)) {
        throw new Error(`No request accepted offer ${offer.offer_id}`);
      }
      return results;
    }));

    const orders = await collections.orders.find({ _id: { $in: orderIds } }).toArray();
    if (orders.length !== orderCount || orders.some(order => !order.riderId)) {
      throw new Error("Not every race-test order was assigned exactly one rider");
    }
    const assignedCounts = new Map<string, number>();
    for (const order of orders) {
      assignedCounts.set(order.riderId!, (assignedCounts.get(order.riderId!) || 0) + 1);
    }
    assignedCounts.forEach((count, riderId) => {
      const capacity = ridersById.get(riderId)?.capacity || 0;
      if (count > capacity) throw new Error(`Rider ${riderId} received ${count} orders with capacity ${capacity}`);
    });
    const activeReservations = await collections.reservations.aggregate<{ _id: string; count: number }>([
      { $match: { orderId: { $in: orderIds }, active: true } },
      { $group: { _id: "$orderId", count: { $sum: 1 } } },
    ]).toArray();
    if (activeReservations.length !== orderCount ||
        activeReservations.some(reservation => reservation.count !== 1)) {
      throw new Error("Every assigned order must have exactly one active capacity reservation");
    }
    const acceptedOffers = await collections.offers.find({
      orderId: { $in: orderIds },
      status: "ACCEPTED",
    }).toArray();
    const acceptedByOrder = new Map<string, number>();
    for (const offer of acceptedOffers) {
      acceptedByOrder.set(offer.orderId, (acceptedByOrder.get(offer.orderId) || 0) + 1);
    }
    if (acceptedOffers.length !== orderCount || orders.some(order =>
      acceptedByOrder.get(order._id) !== 1 ||
      acceptedOffers.find(offer => offer.orderId === order._id)?.riderId !== order.riderId
    )) {
      throw new Error("Each order must have exactly one accepted offer from its assigned rider");
    }
    const acceptedBatches = await collections.batches.find({
      orderIds: { $in: orderIds },
      status: "ACCEPTED",
    }).toArray();
    if (orderCount >= 2 && !acceptedBatches.length) {
      throw new Error("Expected compatible race-test orders to be dispatched in a two-order batch");
    }
    if (acceptedBatches.some(batch => batch.orderIds.length !== 2 ||
        batch.orderIds.some(id => !orderIds.includes(id)))) {
      throw new Error("Dispatch batches must contain exactly two race-test orders");
    }

    console.log(JSON.stringify({
      ok: true,
      orders: orderCount,
      concurrentDispatchClaims: orderCount * 4,
      parallelAcceptRequests: acceptResults.flat().length,
      assignedRidersWithinCapacity: true,
      oneAcceptedOfferPerOrder: true,
      acceptedTwoOrderBatches: acceptedBatches.length,
    }, null, 2));
  } finally {
    if (orderIds.length) await collections.batches.deleteMany({ orderIds: { $in: orderIds } });
    if (orderIds.length) {
      await collections.offers.deleteMany({ orderId: { $in: orderIds } });
      await collections.reservations.deleteMany({ orderId: { $in: orderIds } });
      await collections.orders.deleteMany({ _id: { $in: orderIds } });
    }
    if (paymentEventIds.length) await collections.paymentEvents.deleteMany({ _id: { $in: paymentEventIds } });
    if (actorIds.length) {
      await collections.actors.deleteMany({ _id: { $in: actorIds } });
      await collections.locations.deleteMany({ _id: { $in: actorIds } });
    }
    await clientPromise.then(client => client.close());
  }
}

async function request(path: string, options: {
  method?: string;
  token?: string;
  headers?: Record<string, string>;
  body?: unknown;
} = {}) {
  const response = await fetch(`${base}${path}`, {
    method: options.method || "GET",
    headers: {
      ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
      ...(options.body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...options.headers,
    },
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });
  const text = await response.text();
  let payload: any;
  try { payload = JSON.parse(text); } catch { payload = text; }
  if (!response.ok) throw new Error(`${options.method || "GET"} ${path} returned ${response.status}: ${JSON.stringify(payload)}`);
  return payload;
}

async function sendPayment(orderId: string, amount: number, eventId: string) {
  const body = JSON.stringify({
    id: eventId,
    type: "payment.succeeded",
    data: { order_id: orderId, amount },
  });
  const timestamp = String(Math.floor(Date.now() / 1000));
  const secret = process.env.STRIPE_WEBHOOK_SECRET || process.env.WEBHOOK_SECRET || "whsec_aiopen_r2_test";
  const signature = createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
  const response = await fetch(`${base}/api/payments/webhook`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Signature": `t=${timestamp},v1=${signature}` },
    body,
  });
  if (!response.ok) throw new Error(`Payment webhook returned ${response.status}: ${await response.text()}`);
}

async function allOrThrow<T>(promises: Promise<T>[]): Promise<T[]> {
  const results = await Promise.allSettled(promises);
  return results.map(result => {
    if (result.status === "rejected") throw result.reason;
    return result.value;
  });
}

main().catch(error => {
  console.error("Dispatch race integration test failed:", error);
  process.exitCode = 1;
});
