# Tomato Live Architecture

## Components

- `src/lib/challengeAuth.ts`: standard HS256 JWT signing/verification, issuer/audience/expiry checks, and role authorization.
- `src/lib/challengeDb.ts`: MongoDB collections, indexes, and GeoJSON helpers.
- `src/lib/dispatchWorker.ts` and `scripts/dispatch-worker.ts`: separate worker that prioritizes durable dispatch jobs by local surge, offers compatible two-order batches, expires offers, and repairs interrupted work.
- `src/lib/dispatchBatches.ts`: durable batch acceptance leases and recovery for paired order assignment.
- `src/lib/rateLimit.ts`: atomic MongoDB fixed-window limits shared across app instances.
- `src/app/api/orders`: idempotent order creation and retrieval.
- `src/app/api/orders/[id]/status`: conditional state transitions; READY queues dispatch on the order document.
- `src/app/api/riders`: indexed location writes, offer lookup, and fenced offer acceptance.
- `src/app/api/payments/webhook`: HMAC-SHA256 payment verification and replay protection.
- `src/app/api/orders/[id]/track`: authenticated SSE tracking stream with rider location and ETA.
- `src/app/api/support/ask` and `src/lib/supportTools.ts`: real order, tracking, and dispatch-diagnostics tool calls for grounded support answers.
- `src/lib/supportClassification.ts`: deterministic delay-reason classification from persisted status, dispatch, offer, and location evidence.
- `src/app/api/eval/actors`: test actor factory enabled by `ENABLE_EVAL_ACTORS`.
- `src/app/api/eval/admin` and `src/app/api/eval/payments`: demo-only operations actor and signed mock-payment flow.
- `src/components/dashboard/TomatoDashboard.tsx`: manual customer, restaurant, rider, and operations workflows plus a live demo that exercises the same challenge APIs and dispatch worker.

## Dispatch flow

1. A signed payment moves `PLACED` to `ACCEPTED`.
2. The restaurant conditionally moves `ACCEPTED` to `READY`, storing a `QUEUED` dispatch job in the same order document.
3. The worker ranks queued zones by READY orders divided by fresh riders with free capacity in a 3×3 neighborhood of approximately 2 km grid cells. This is a queue priority; rider selection still uses nearest eligible location within 15 km.
4. Before offering a single order, the worker looks for one READY order from the same restaurant whose pickup is within 500 m and drop-off within 1 km. It creates a batch only when one rider has two free capacity slots; otherwise it falls back to a single-order offer.
5. Riders already offered either order are skipped; active reservations are counted against each rider's capacity. Each batched order keeps its own offer ID and the `GET /api/riders/:id/offers` response shape remains unchanged.
6. Before issuing offers, the worker atomically reserves each order's capacity slot. Accepting either offer claims the durable batch lease and assigns both orders to that rider. The worker resumes interrupted batch assignments after a lease expires.
7. Single-order acceptance uses the existing short-lived order/offer lease. Expired offers requeue work for the next candidate.
8. Unique active `(riderId, slot)` and `orderId` constraints, plus conditional assignments, prevent over-capacity and duplicate assignment under concurrent workers.
9. Expired worker, batch, and acceptance leases are recovered, and reservations for unassigned or terminal orders are released.

## Rider location scaling

Each ping updates one rider's GeoJSON point, approximate 2 km grid cell, and timestamp in MongoDB. The 2dsphere index supports nearest-within-radius dispatch queries; the cell index supports local surge counts. Locations older than 60 seconds are excluded. The endpoint supports the expected five-second ping cadence. A deployment should size and monitor MongoDB for its write rate and use a dedicated geospatial store or partitioning if benchmarks require it.

## Data model

- Actor: id, role, optional capacity
- Order: id, customer, restaurant, status, payment state, rider, locations, status history, idempotency key, durable dispatch state and lease
- Offer: id, order, rider, status, 30-second expiry, acceptance lease
- Reservation: order, rider, capacity slot, active/released state
- Location: GeoJSON point and updatedAt
- Payment event: unique event ID and associated order
- Dispatch batch: paired order IDs, per-order offer/reservation IDs, rider, expiry, and acceptance lease
- Rate-limit bucket: shared identity/window counter with TTL expiry

## Realtime and ETA

Customers subscribe through Server-Sent Events. The server currently polls MongoDB once per second per open stream and emits order status, fresh rider coordinates, and ETA. ETA is straight-line distance to the restaurant until pickup and to the delivery address afterward, at an assumed 30 km/h; it is not a road-route estimate. The live dashboard mode posts five-second rider pings along that route so the map marker and ETA visibly update.

## Support tools and operations classification

The support endpoint executes local `get_order`, `get_tracking`, and `get_dispatch_diagnostics` tools against MongoDB before composing its answer. It reports the stored order status and does not infer a different status. Admins can request `intent: "classify_delay"`; the classifier returns a reason category, time in the current status, and supporting evidence such as dispatch attempts, expired offers, and rider-location age. It is deterministic and does not send order data to an external model.

## Trade-offs

- MongoDB stores challenge state durably and lets multiple app instances and workers coordinate using conditional updates and unique indexes, without requiring multi-document transactions.
- Dispatch runs in a separate process; both the web app and `npm run worker:dispatch` must be running.
- Authenticated challenge actors share a 300-requests/minute MongoDB window; evaluation factories and payment webhooks have separate IP windows. The rate-limit bucket TTL index bounds storage.
- SSE's one-second polling and straight-line ETA favor a simple challenge implementation; change streams/pub-sub and a routing provider would be suitable production evolutions.
- The 50,000-orders/day target has not been load-tested. Throughput depends on MongoDB sizing, worker count, deployment topology, and open tracking streams.
- JWTs use the standard three-segment HS256 format with issuer, audience, issued-at, expiry, and role claims.
- `npm run challenge:dispatch-races` is a MongoDB-backed concurrency test; `npm run challenge:simulate` defaults to 200 orders and 100 moving riders.
