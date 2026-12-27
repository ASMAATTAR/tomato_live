import { authActor, challengeCollections, distanceKm, fromPoint, jsonError } from "@/lib/challengeDb";
import { actorRateLimitIdentity, enforceRateLimit } from "@/lib/rateLimit";

export async function GET(req: Request, { params }: { params: { id: string } }) {
  const actor = authActor(req);
  if (!actor) return jsonError("UNAUTHORIZED", "Valid authentication is required", 401);
  const limited = await enforceRateLimit(actorRateLimitIdentity(actor.id), 300);
  if (limited) return limited;
  const { orders, locations } = await challengeCollections();
  const order = await orders.findOne({ _id: params.id });
  if (!order) return jsonError("NOT_FOUND", "Order not found", 404);
  if (actor.role !== "admin" && actor.id !== order.customerId &&
      actor.id !== order.restaurantId && actor.id !== order.riderId) {
    return jsonError("FORBIDDEN", "You cannot track this order", 403);
  }

  const encoder = new TextEncoder();
  let timer: ReturnType<typeof setInterval>;
  let sending = false;
  const stream = new ReadableStream({
    start(controller) {
      const send = async () => {
        if (sending) return;
        sending = true;
        try {
          const current = await orders.findOne({ _id: params.id });
          if (!current) {
            controller.enqueue(encoder.encode("event: error\ndata: {\"code\":\"NOT_FOUND\",\"message\":\"Order not found\"}\n\n"));
            clearInterval(timer);
            controller.close();
            return;
          }
          const locationDoc = current.riderId ? await locations.findOne({ _id: current.riderId }) : null;
          const isOnline = locationDoc && Date.now() - locationDoc.updatedAt.getTime() <= 60_000;
          const riderLocation = isOnline ? fromPoint(locationDoc.location) : null;
          let etaSeconds: number | null = null;
          if (!["DELIVERED", "CANCELLED"].includes(current.status) &&
              riderLocation) {
            const nextStop = current.status === "PICKED_UP"
              ? current.deliveryLocation
              : current.pickupLocation;
            etaSeconds = Math.max(0, Math.round(distanceKm(riderLocation, nextStop) / 30 * 3600));
          }
          const payload = {
            order_id: current.id,
            status: current.status,
            dispatch_state: current.dispatch?.state || null,
            rider_location: riderLocation,
            eta_seconds: etaSeconds,
          };
          controller.enqueue(encoder.encode(`event: tracking\ndata: ${JSON.stringify(payload)}\n\n`));
        } catch (error) {
          console.error("Order tracking stream failed:", error);
          clearInterval(timer);
          controller.error(error);
        } finally {
          sending = false;
        }
      };
      timer = setInterval(() => { void send(); }, 1000);
      void send();
    },
    cancel() {
      clearInterval(timer);
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      "Connection": "keep-alive",
    },
  });
}
