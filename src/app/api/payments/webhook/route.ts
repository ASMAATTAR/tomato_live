import { NextRequest, NextResponse } from "next/server";
import { createHmac, timingSafeEqual } from "crypto";
import { challengeCollections, isJsonObject, jsonError } from "@/lib/challengeDb";
import { enforceRateLimit, ipRateLimitIdentity } from "@/lib/rateLimit";

export async function POST(req: NextRequest) {
  const limited = await enforceRateLimit(ipRateLimitIdentity(req, "payment-webhook"), 300);
  if (limited) return limited;
  const rawBody = await req.text();
  let timestamp = "";
  let signature = "";
  const header = req.headers.get("x-signature") || "";
  for (const part of header.split(",")) {
    const [key, value] = part.split("=");
    if (key === "t") timestamp = value;
    if (key === "v1") signature = value;
  }
  if (!timestamp || !signature) {
    return jsonError("INVALID_SIGNATURE", "Missing payment signature", 401);
  }

  const seconds = Number(timestamp);
  if (!Number.isFinite(seconds) || Math.abs(Date.now() / 1000 - seconds) > 300) {
    return jsonError("INVALID_SIGNATURE", "Payment signature timestamp is outside the allowed window", 401);
  }
  const secret = process.env.STRIPE_WEBHOOK_SECRET || process.env.WEBHOOK_SECRET || "whsec_aiopen_r2_test";
  const expected = createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex");
  try {
    if (!timingSafeEqual(Buffer.from(signature, "hex"), Buffer.from(expected, "hex"))) {
      return jsonError("INVALID_SIGNATURE", "Invalid payment signature", 401);
    }
  } catch {
    return jsonError("INVALID_SIGNATURE", "Invalid payment signature", 401);
  }

  let bodyValue: unknown;
  try { bodyValue = JSON.parse(rawBody); } catch {
    return jsonError("VALIDATION_ERROR", "Invalid JSON");
  }
  if (!isJsonObject(bodyValue)) {
    return jsonError("VALIDATION_ERROR", "Webhook body and data must be JSON objects");
  }
  const body = bodyValue;
  const data = body.data;
  if (!isJsonObject(data)) return jsonError("VALIDATION_ERROR", "Webhook data must be a JSON object");
  const orderId = data.order_id;
  const amount = data.amount;
  if (body.type !== "payment.succeeded" || typeof orderId !== "string" || !orderId ||
      typeof body.id !== "string" || !body.id) {
    return jsonError("VALIDATION_ERROR", "A payment.succeeded event with id and data.order_id is required");
  }
  const { orders, paymentEvents } = await challengeCollections();
  const order = await orders.findOne({ _id: orderId });
  if (!order) return jsonError("NOT_FOUND", "Order not found", 404);
  if (typeof amount !== "number" || !Number.isFinite(amount) || amount !== order.total) {
    return jsonError("PAYMENT_AMOUNT_MISMATCH", "Payment amount does not match order total", 400);
  }
  if (order.paymentEventIds.includes(body.id)) {
    return jsonError("REPLAYED_EVENT", "Payment event has already been processed", 409);
  }
  if (order.status !== "PLACED") {
    return jsonError("CONFLICT", `Payment cannot be accepted while order is ${order.status}`, 409);
  }

  let eventInserted = false;
  try {
    await paymentEvents.insertOne({ _id: body.id, orderId, createdAt: new Date() });
    eventInserted = true;
  } catch (error) {
    if ((error as { code?: number }).code !== 11000) throw error;
    const existingEvent = await paymentEvents.findOne({ _id: body.id });
    if (!existingEvent || existingEvent.orderId !== orderId) {
      return jsonError("REPLAYED_EVENT", "Payment event has already been processed", 409);
    }
  }

  const now = new Date();
  const updated = await orders.findOneAndUpdate(
    { _id: orderId, status: "PLACED", paymentEventIds: { $ne: body.id } },
    {
      $set: { paid: true, status: "ACCEPTED", updatedAt: now },
      $push: { paymentEventIds: body.id, statusHistory: { status: "ACCEPTED", at: now } },
    },
    { returnDocument: "after" },
  );
  if (!updated.value) {
    if (eventInserted) await paymentEvents.deleteOne({ _id: body.id, orderId });
    const current = await orders.findOne({ _id: orderId });
    if (current?.paymentEventIds.includes(body.id)) {
      return jsonError("REPLAYED_EVENT", "Payment event has already been processed", 409);
    }
    return jsonError("CONFLICT", `Payment cannot be accepted while order is ${current?.status || "missing"}`, 409);
  }
  return NextResponse.json({ id: updated.value.id, status: updated.value.status, total: updated.value.total });
}
