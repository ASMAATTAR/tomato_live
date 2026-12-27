import { NextRequest, NextResponse } from "next/server";
import { authActor, jsonError } from "@/lib/challengeDb";
import { classifyDelayTool } from "@/lib/supportClassification";
import { getDispatchDiagnosticsTool, getOrderTool, getTrackingTool } from "@/lib/supportTools";
import { actorRateLimitIdentity, enforceRateLimit } from "@/lib/rateLimit";

type ToolCall = {
  name: string;
  arguments: Record<string, string>;
};

export async function POST(req: NextRequest) {
  const actor = authActor(req);
  if (!actor) return jsonError("UNAUTHORIZED", "Valid authentication is required", 401);
  const limited = await enforceRateLimit(actorRateLimitIdentity(actor.id), 300);
  if (limited) return limited;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return jsonError("VALIDATION_ERROR", "Invalid JSON");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return jsonError("VALIDATION_ERROR", "Request body must be a JSON object");
  }

  const input = body as Record<string, unknown>;
  if (typeof input.order_id !== "string" || !input.order_id.trim()) {
    return jsonError("VALIDATION_ERROR", "order_id is required");
  }
  if (typeof input.question !== "string" || !input.question.trim()) {
    return jsonError("VALIDATION_ERROR", "question is required");
  }
  if (input.intent !== undefined && input.intent !== "ask" && input.intent !== "classify_delay") {
    return jsonError("VALIDATION_ERROR", "intent must be ask or classify_delay");
  }

  const orderId = input.order_id.trim();
  const question = input.question.trim().toLowerCase();
  const wantsDelay = question.includes("late") || question.includes("delay");
  const wantsLocation = question.includes("where") || question.includes("location") ||
    question.includes("track") || question.includes("order");
  const wantsClassification = input.intent === "classify_delay" ||
    (actor.role === "admin" && (wantsDelay || question.includes("classif") || question.includes("ops")));
  if (!wantsDelay && !wantsLocation && !wantsClassification) {
    return jsonError("VALIDATION_ERROR", "Ask where the order is, why it is delayed, or request an ops delay classification");
  }
  if (wantsClassification && actor.role !== "admin") {
    return jsonError("FORBIDDEN", "Only admins can request operational delay classification", 403);
  }

  const toolCalls: ToolCall[] = [];
  toolCalls.push({ name: "get_order", arguments: { order_id: orderId } });
  const order = await getOrderTool(orderId);
  if (!order) return jsonError("NOT_FOUND", "Order not found", 404);
  if (actor.role !== "admin" && actor.id !== order.customerId &&
      actor.id !== order.restaurantId && actor.id !== order.riderId) {
    return jsonError("FORBIDDEN", "You cannot ask about this order", 403);
  }

  const needsTracking = wantsLocation || wantsDelay || wantsClassification;
  const tracking = needsTracking
    ? await (async () => {
      toolCalls.push({ name: "get_tracking", arguments: { order_id: orderId } });
      return getTrackingTool(orderId);
    })()
    : null;
  if (needsTracking && !tracking) return jsonError("NOT_FOUND", "Order not found", 404);

  const response: Record<string, unknown> = {
    order_status: order.status,
    tools_used: toolCalls.map(call => call.name),
    tool_calls: toolCalls,
  };

  if (wantsDelay || wantsClassification) {
    toolCalls.push({ name: "get_dispatch_diagnostics", arguments: { order_id: orderId } });
    const diagnostics = await getDispatchDiagnosticsTool(orderId);
    if (!diagnostics || !tracking) return jsonError("NOT_FOUND", "Order not found", 404);

    toolCalls.push({ name: "classify_delay", arguments: { order_id: orderId } });
    const classification = classifyDelayTool(order, tracking, diagnostics);
    response.answer = classification.summary;
    response.delay_reason = classification.summary;
    response.tools_used = toolCalls.map(call => call.name);
    response.tool_calls = toolCalls;
    if (actor.role === "admin") response.delay_classification = classification;
    if (wantsLocation) {
      response.rider_location = tracking.riderLocation;
      response.eta_seconds = tracking.etaSeconds;
    }
    return NextResponse.json(response);
  }

  if (tracking?.status === "DELIVERED") {
    response.answer = "The order is recorded as delivered.";
  } else if (tracking?.riderLocation) {
    response.answer = `The order is ${tracking.status.toLowerCase().replaceAll("_", " ")}. A current rider location and ETA are available.`;
  } else {
    response.answer = `The order is ${order.status.toLowerCase().replaceAll("_", " ")}. A current rider location is not available.`;
  }
  response.rider_location = tracking?.riderLocation || null;
  response.eta_seconds = tracking?.etaSeconds ?? null;
  return NextResponse.json(response);
}
