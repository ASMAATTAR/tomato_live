import { createHmac } from "node:crypto";
import { config } from "dotenv";

config({ path: ".env.local" });
const base = process.env.BASE_URL || "http://localhost:3000";
const orderCount = Number(process.env.ORDERS || 200);
const riderCount = Number(process.env.RIDERS || 100);
const simulationSeconds = Number(process.env.SIMULATION_SECONDS || 180);
const deliverySeconds = Number(process.env.DELIVERY_SECONDS || 15);
const center = { lat: 40.7128, lng: -74.0060 };
const runId = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

if (!Number.isInteger(orderCount) || orderCount < 1 ||
    !Number.isInteger(riderCount) || riderCount < 1 ||
    !Number.isInteger(simulationSeconds) || simulationSeconds < 1 ||
    !Number.isInteger(deliverySeconds) || deliverySeconds < 1) {
  throw new Error("ORDERS, RIDERS, SIMULATION_SECONDS, and DELIVERY_SECONDS must be positive integers");
}

async function request(path, { method = "GET", token, headers = {}, body } = {}) {
  const response = await fetch(base + path, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await response.text();
  let payload;
  try { payload = JSON.parse(text); } catch { payload = text; }
  if (!response.ok) throw new Error(`${method} ${path} returned ${response.status}: ${JSON.stringify(payload)}`);
  return payload;
}

async function createAndReadyOrder(customer, restaurant, index) {
  const total = 300 + index;
  const order = await request("/api/orders", {
    method: "POST",
    token: customer.token,
    headers: { "Idempotency-Key": `sim_${runId}_${index}` },
    body: {
      restaurant_id: restaurant.id,
      total,
      pickup_location: center,
      delivery_location: {
        lat: center.lat + ((index % 20) - 10) * 0.001,
        lng: center.lng + ((index % 20) - 10) * 0.001,
      },
    },
  });
  const event = {
    id: `sim_payment_${runId}_${index}`,
    type: "payment.succeeded",
    data: { order_id: order.id, amount: total },
  };
  const rawBody = JSON.stringify(event);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const secret = process.env.STRIPE_WEBHOOK_SECRET || process.env.WEBHOOK_SECRET || "whsec_aiopen_r2_test";
  const signature = createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex");
  const paymentResponse = await fetch(`${base}/api/payments/webhook`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Signature": `t=${timestamp},v1=${signature}` },
    body: rawBody,
  });
  if (!paymentResponse.ok) {
    throw new Error(`Payment webhook returned ${paymentResponse.status}: ${await paymentResponse.text()}`);
  }
  await request(`/api/orders/${order.id}/status`, {
    method: "POST",
    token: restaurant.token,
    body: { status: "READY" },
  });
}

async function main() {
  const actors = await request("/api/eval/actors", {
    method: "POST",
    body: {
      riders: riderCount,
      restaurants: Math.min(10, orderCount),
      customers: orderCount,
      near: center,
      rider_capacity: 2,
    },
  });

  let movementTick = 0;
  let locationPings = 0;
  let acceptedOffers = 0;
  let deliveredOrders = 0;
  let locationBusy = false;
  let offersBusy = false;
  let stopping = false;
  let failure;
  const handledOffers = new Set();
  const deliveryTasks = new Set();

  function reportFailure(error) {
    if (failure) return;
    failure = error;
    console.error("Simulator loop failed:", error);
  }

  async function moveRiders() {
    if (locationBusy || stopping || failure) return;
    locationBusy = true;
    try {
      movementTick++;
      await Promise.all(actors.riders.map(async (rider, index) => {
        const angle = movementTick * 0.14 + index * Math.PI * 2 / riderCount;
        const location = {
          lat: center.lat + Math.sin(angle) * 0.002,
          lng: center.lng + Math.cos(angle) * 0.002,
        };
        await request(`/api/riders/${rider.id}/location`, {
          method: "POST",
          token: rider.token,
          body: location,
        });
        locationPings++;
      }));
    } catch (error) {
      reportFailure(error);
    } finally {
      locationBusy = false;
    }
  }

  function scheduleDelivery(rider, orderId) {
    const task = (async () => {
      await new Promise(resolve => setTimeout(resolve, deliverySeconds * 1000));
      await request(`/api/orders/${orderId}/status`, {
        method: "POST",
        token: rider.token,
        body: { status: "DELIVERED" },
      });
      deliveredOrders++;
    })().catch(reportFailure);
    deliveryTasks.add(task);
    void task.finally(() => deliveryTasks.delete(task));
  }

  async function pollOffers() {
    if (offersBusy || stopping || failure) return;
    offersBusy = true;
    try {
      await Promise.all(actors.riders.map(async rider => {
        const { offers } = await request(`/api/riders/${rider.id}/offers`, { token: rider.token });
        for (const offer of offers) {
          if (handledOffers.has(offer.offer_id)) continue;
          handledOffers.add(offer.offer_id);
          const response = await fetch(`${base}/api/riders/${rider.id}/offers/${offer.offer_id}/accept`, {
            method: "POST",
            headers: { Authorization: `Bearer ${rider.token}` },
          });
          const text = await response.text();
          if (response.status === 409) continue;
          if (!response.ok) throw new Error(`Offer acceptance returned ${response.status}: ${text}`);
          const accepted = JSON.parse(text);
          await request(`/api/orders/${accepted.id}/status`, {
            method: "POST",
            token: rider.token,
            body: { status: "PICKED_UP" },
          });
          acceptedOffers++;
          scheduleDelivery(rider, accepted.id);
        }
      }));
    } catch (error) {
      reportFailure(error);
    } finally {
      offersBusy = false;
    }
  }

  await moveRiders();
  const locationTimer = setInterval(() => { void moveRiders(); }, 5_000);
  const offersTimer = setInterval(() => { void pollOffers(); }, 1_000);
  try {
    for (let start = 0; start < orderCount; start += 20) {
      const end = Math.min(start + 20, orderCount);
      await Promise.all(Array.from({ length: end - start }, (_, offset) => {
        const index = start + offset;
        return createAndReadyOrder(
          actors.customers[index],
          actors.restaurants[index % actors.restaurants.length],
          index,
        );
      }));
      if (failure) throw failure;
      console.log(`Created and queued ${end}/${orderCount} orders`);
    }

    console.log(`Simulation running for ${simulationSeconds}s; rider pings continue every 5s.`);
    await new Promise(resolve => setTimeout(resolve, simulationSeconds * 1000));
  } finally {
    stopping = true;
    clearInterval(locationTimer);
    clearInterval(offersTimer);
  }

  while (locationBusy || offersBusy) await new Promise(resolve => setTimeout(resolve, 50));
  await Promise.all(deliveryTasks);
  if (failure) throw failure;

  console.log(JSON.stringify({
    ok: true,
    ordersCreated: orderCount,
    ridersMoving: riderCount,
    riderLocationPings: locationPings,
    offersAccepted: acceptedOffers,
    ordersDelivered: deliveredOrders,
    simulationSeconds,
  }, null, 2));
}

main().catch(error => {
  console.error("Tomato Live simulator failed:", error);
  process.exitCode = 1;
});
