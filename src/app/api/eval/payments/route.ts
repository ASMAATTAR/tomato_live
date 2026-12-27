import { NextRequest, NextResponse } from "next/server";
import { createHmac } from "crypto";
import { authActor, challengeCollections, jsonError, randomId, readJsonObject } from "@/lib/challengeDb";
import { actorRateLimitIdentity, enforceRateLimit } from "@/lib/rateLimit";

export async function POST(req: NextRequest) {
  if (!["1", "true", "yes"].includes((process.env.ENABLE_EVAL_ACTORS || "").toLowerCase())) {
    return jsonError("FORBIDDEN", "Evaluation payment simulation is disabled", 403);
  }
  const actor = authActor(req, ["customer", "admin"]);
  if (!actor) return jsonError("UNAUTHORIZED", "Valid customer authentication is required", 401);
  const limited = await enforceRateLimit(actorRateLimitIdentity(actor.id), 300);
  if (limited) return limited;

  const parsed = await readJsonObject(req);
  if ("error" in parsed) return parsed.error;
  const body = parsed.body;
  if (typeof body.order_id !== "string" || !body.order_id.trim()) {
    return jsonError("VALIDATION_ERROR", "order_id is required");
  }
  const { orders } = await challengeCollections();
  const order = await orders.findOne({ _id: body.order_id.trim() });
  if (!order) return jsonError("NOT_FOUND", "Order not found", 404);
  if (actor.role !== "admin" && actor.id !== order.customerId) {
    return jsonError("FORBIDDEN", "You cannot pay for this order", 403);
  }
  if (order.status !== "PLACED") {
    return jsonError("CONFLICT", `Order cannot be paid while it is ${order.status}`, 409);
  }

  const event = {
    id: randomId("payment"),
    type: "payment.succeeded",
    data: { order_id: order.id, amount: order.total },
  };
  const rawBody = JSON.stringify(event);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const secret = process.env.STRIPE_WEBHOOK_SECRET || process.env.WEBHOOK_SECRET || "whsec_aiopen_r2_test";
  const signature = createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex");
  const response = await fetch(new URL("/api/payments/webhook", req.nextUrl.origin), {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Signature": `t=${timestamp},v1=${signature}` },
    body: rawBody,
  });
  const result = await response.json();
  return NextResponse.json(result, { status: response.status });
}
