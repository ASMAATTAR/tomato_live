import { createHmac } from "node:crypto";
import { config } from "dotenv";

config({ path: ".env.local" });
const base = process.env.BASE_URL || "http://localhost:3000";
const testCenter = { lat: 40.7128, lng: -74.0060 };

async function request(path, { method = "GET", token, headers = {}, body } = {}) {
  const response = await fetch(base + path, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    ...(body !== undefined ? { body: typeof body === "string" ? body : JSON.stringify(body) } : {}),
  });
  const text = await response.text();
  let json;
  try { json = JSON.parse(text); } catch { json = text; }
  if (!response.ok) throw new Error(`${method} ${path} ${response.status}: ${JSON.stringify(json)}`);
  return json;
}

const actors = await request("/api/eval/actors", {
  method: "POST",
  body: { riders: 1, restaurants: 1, customers: 1, near: testCenter, rider_capacity: 2 },
});
const customer = actors.customers[0];
const restaurant = actors.restaurants[0];
const rider = actors.riders[0];
const runId = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

const order = await request("/api/orders", {
  method: "POST",
  token: customer.token,
  headers: { "Idempotency-Key": `challenge-smoke-order-${runId}` },
  body: {
    restaurant_id: restaurant.id,
    total: 499,
    pickup_location: testCenter,
    delivery_location: { lat: testCenter.lat + 0.0009, lng: testCenter.lng + 0.0009 },
  },
});
const duplicate = await request("/api/orders", {
  method: "POST",
  token: customer.token,
  headers: { "Idempotency-Key": `challenge-smoke-order-${runId}` },
  body: {
    restaurant_id: restaurant.id,
    total: 499,
    pickup_location: testCenter,
    delivery_location: { lat: testCenter.lat + 0.0009, lng: testCenter.lng + 0.0009 },
  },
});
if (order.id !== duplicate.id) throw new Error("Idempotency key returned a duplicate order");

const rawBody = JSON.stringify({
  id: `smoke_payment_${runId}`,
  type: "payment.succeeded",
  data: { order_id: order.id, amount: 499 },
});
const timestamp = Math.floor(Date.now() / 1000).toString();
const secret = process.env.STRIPE_WEBHOOK_SECRET || process.env.WEBHOOK_SECRET || "whsec_aiopen_r2_test";
const signature = createHmac("sha256", secret)
  .update(`${timestamp}.${rawBody}`)
  .digest("hex");
await request("/api/payments/webhook", {
  method: "POST",
  headers: { "X-Signature": `t=${timestamp},v1=${signature}` },
  body: rawBody,
});

await request(`/api/orders/${order.id}/status`, {
  method: "POST",
  token: restaurant.token,
  body: { status: "READY" },
});
await request(`/api/riders/${rider.id}/location`, {
  method: "POST",
  token: rider.token,
  body: testCenter,
});
let offers = { offers: [] };
const offerDeadline = Date.now() + 40_000;
while (!offers.offers.length && Date.now() < offerDeadline) {
  offers = await request(`/api/riders/${rider.id}/offers`, { token: rider.token });
  if (!offers.offers.length) await new Promise(resolve => setTimeout(resolve, 250));
}
if (offers.offers.length < 1) throw new Error("Expected a dispatch offer");
await request(`/api/riders/${rider.id}/offers/${offers.offers[0].offer_id}/accept`, {
  method: "POST",
  token: rider.token,
});

await request(`/api/orders/${order.id}/status`, {
  method: "POST",
  token: rider.token,
  body: { status: "PICKED_UP" },
});
await request(`/api/orders/${order.id}/status`, {
  method: "POST",
  token: rider.token,
  body: { status: "DELIVERED" },
});
const tracked = await request(`/api/orders/${order.id}`, { token: customer.token });
if (tracked.status !== "DELIVERED") throw new Error("Order did not reach DELIVERED");

const whereAnswer = await request("/api/support/ask", {
  method: "POST",
  token: customer.token,
  body: { order_id: order.id, question: "Where is my order?" },
});
if (whereAnswer.order_status !== "DELIVERED" ||
    whereAnswer.eta_seconds !== null ||
    !whereAnswer.tools_used.includes("get_order") ||
    !whereAnswer.tools_used.includes("get_tracking")) {
  throw new Error("Support location answer was not grounded or returned an ETA for a delivered order");
}
const lateAnswer = await request("/api/support/ask", {
  method: "POST",
  token: customer.token,
  body: { order_id: order.id, question: "Why is my order late?" },
});
if (lateAnswer.order_status !== "DELIVERED" ||
    !lateAnswer.tools_used.includes("get_dispatch_diagnostics") ||
    !lateAnswer.tools_used.includes("classify_delay")) {
  throw new Error("Support delay answer did not invoke live diagnostics and classification tools");
}
const admin = await request("/api/eval/admin", { method: "POST" });
const opsClassification = await request("/api/support/ask", {
  method: "POST",
  token: admin.token,
  body: { order_id: order.id, question: "Classify delay for operations", intent: "classify_delay" },
});
if (opsClassification.delay_classification?.category !== "DELIVERED") {
  throw new Error("Operations support did not return a grounded delay classification");
}

console.log(JSON.stringify({ ok: true, order: tracked, supportTools: whereAnswer.tools_used, opsClassification: opsClassification.delay_classification }, null, 2));
