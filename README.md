# Tomato Live
Tomato Live is an order-dispatch and live-tracking challenge built with Next.js 14. The home page is a role-based delivery operations workspace; the challenge APIs are documented at `/docs`.

## Tomato Live challenge backend

Customer, restaurant, rider, and operations workspaces use the same challenge APIs as external clients.

## Setup

The challenge backend requires MongoDB. Start a local MongoDB server or provide a MongoDB Atlas URI before starting the app.

```powershell
npm install
Copy-Item .env.example .env.local
```

Set `MONGODB_URI`, `JWT_SECRET`, and `SECRET` in `.env.local`. Run the web app and dispatch worker in separate terminals:

```powershell
npm run dev
```

```powershell
npm run worker:dispatch
```

Open `http://localhost:3000/docs` for the OpenAPI UI.
Open `http://localhost:3000` for the operations workspace. Switch between roles using the tabs above the workspace. Manual mode lets you advance the customer, restaurant, and rider steps yourself. Select Live mode and start a live order to run payment, restaurant preparation, real queue dispatch, rider acceptance, five-second moving location pings, and delivery automatically; the live run stays visible when you switch role tabs.

Set `ENABLE_EVAL_ACTORS=true` to enable the evaluation actor and demo workspace routes.
Set `STRIPE_WEBHOOK_SECRET=whsec_aiopen_r2_test` for signed mock payment tests.
The UI's demo admin and simulated payment routes are also gated by `ENABLE_EVAL_ACTORS`.
The dispatch worker is required for READY orders to receive rider offers; it processes durable MongoDB dispatch jobs independently of HTTP requests. The dashboard reports whether its heartbeat is fresh, and Live mode checks worker health before creating an order. In Manual mode, a READY order first receives a 30-second offer; it is assigned only after the offered rider accepts. Use the Rider selector to find which demo rider has the current offer.
Compatible READY orders from the same restaurant can be offered together when pickups are within 500 m, drop-offs are within 1 km, and a rider has capacity for both. Accepting either offer assigns both orders to that rider. Dispatch prioritizes local zones by READY-order pressure relative to fresh riders with available capacity, while selecting the nearest eligible rider within the dispatch radius.
Challenge API limits are shared across instances: 300 requests per minute per authenticated actor, 10 per minute per IP for evaluation actor creation, 30 per minute per IP for the demo workspace, and 300 per minute per IP for signed payment webhooks. Limited requests return the standard error body with HTTP 429 and a `Retry-After` header. These limits allow the default simulator traffic.

Test logins:

- The home dashboard creates or reuses a stable demo actor set through `POST /api/eval/demo-workspace`, so offers remain visible after page reloads.
- Use `POST /api/eval/actors` to create customer, restaurant, and rider actors.
- Every actor response contains a JWT bearer token.
- `POST /api/eval/admin` creates a separate demo operations actor.
- Send it as `Authorization: Bearer <token>`.
- Evaluation actors are disabled unless `ENABLE_EVAL_ACTORS` is true.

## Challenge test commands

```powershell
npm run test:auth
npm run test:support
npm run test:dispatch-policy
npm run test:dispatch-rotation
npm run test:rate-limit
npm run challenge:smoke
npm run challenge:dispatch-races
npm run challenge:simulate
npm run build
```

`challenge:smoke` exercises order idempotency, signed payment, READY dispatch, offer acceptance, pickup, delivery, customer support tool calls, and admin delay classification. `challenge:dispatch-races` requires the web app and MongoDB but invokes concurrent dispatch claims itself; it verifies a single offer/assignment per order, paired batch acceptance, and rider capacity under parallel acceptance, then deletes its test data.

`challenge:simulate` defaults to 200 orders and 100 riders. It creates and pays for READY orders, moves rider locations every five seconds, accepts offers, simulates deliveries, and runs for 180 seconds after order creation. Override `ORDERS`, `RIDERS`, `SIMULATION_SECONDS`, and `DELIVERY_SECONDS` as needed. Keep the dispatch worker running during the simulation.

## Required endpoints

- `POST /api/orders`
- `POST /api/orders/:id/status`
- `POST /api/riders/:id/location`
- `POST /api/riders/:id/offers/:offerId/accept`
- `GET /api/riders/:id/offers`
- `GET /api/orders/:id`
- `GET /api/orders`
- `GET /api/orders/:id/track`
- `GET /api/dispatch/health`
- `POST /api/payments/webhook`
- `POST /api/support/ask`
- `POST /api/eval/actors`
- `POST /api/eval/demo-workspace` (stable demo workspace only)
- `POST /api/eval/admin` (demo workspace only)
- `POST /api/eval/payments` (demo payment signer only)

### Authentication and order examples

Except for the signed payment webhook and evaluation actor factory, API requests use `Authorization: Bearer <token>`. The evaluation actor token is returned by `POST /api/eval/actors`.

```http
POST /api/orders
Authorization: Bearer <customer-token>
Idempotency-Key: checkout-001
Content-Type: application/json

{"restaurant_id":"<restaurant-id>","total":499,"delivery_location":{"lat":12.9725,"lng":77.5955}}
```

The response contains `id`, `status`, and `total`. Repeating the request for the same customer with the same idempotency key returns the existing order. The order detail and status endpoints also include those three fields.
All menu prices, order totals, and checkout charges are denominated in Indian rupees (INR).

### Live tracking (SSE)

`GET /api/orders/:id/track` is an authenticated Server-Sent Events stream. The caller must be the order's customer, restaurant, assigned rider, or an admin. For example, use `curl.exe` in PowerShell:

```powershell
curl.exe -N -H "Authorization: Bearer <customer-token>" http://localhost:3000/api/orders/<order-id>/track
```

The server sends an immediate `tracking` event and then updates about once per second:

```text
event: tracking
data: {"order_id":"<order-id>","status":"READY","dispatch_state":"OFFERED","rider_location":{"lat":12.9716,"lng":77.5946},"eta_seconds":120}
```

`dispatch_state` distinguishes queued work from an offer awaiting rider acceptance; it does not expose the rider selected for that offer. `rider_location` and `eta_seconds` are `null` until a rider accepts and a fresh location is available. Rider locations older than 60 seconds are treated as offline. The current ETA is a straight-line estimate, not a road-route estimate. The stream also sends an `error` event if the order disappears while connected.

### Evaluation actors and offers

Enable the actor factory with `ENABLE_EVAL_ACTORS=true`. Its request and response contract is:

```json
{"riders":1,"restaurants":1,"customers":1,"near":{"lat":12.9716,"lng":77.5946},"rider_capacity":2}
```

```json
{"riders":[{"id":"<rider-id>","token":"<jwt>","capacity":2}],"restaurants":[{"id":"<restaurant-id>","token":"<jwt>"}],"customers":[{"id":"<customer-id>","token":"<jwt>"}]}
```

`GET /api/riders/:id/offers` returns `{"offers":[{"offer_id":"<offer-id>","order_id":"<order-id>"}]}` and requires that rider's bearer token (or an admin token).

### Payment webhook signature

Set `STRIPE_WEBHOOK_SECRET=whsec_aiopen_r2_test` for the challenge deployment. `POST /api/payments/webhook` receives the raw JSON body and an `X-Signature` header in the form `t=<unix seconds>,v1=<hex digest>`. The `v1` value is the lowercase hex HMAC-SHA256 of `<t>.<raw body>` using the configured secret. Timestamps more than five minutes from server time and replayed event IDs are rejected.

## Feature status

- Role-based customer, restaurant, rider, and operations workspace: implemented
- Order creation, simulated signed payment, restaurant preparation, rider offers, pickup, and delivery UI: implemented
- Customer live tracking through authenticated SSE: implemented
- Five-second simulated rider location pings: implemented
- Manual workflow and API-driven live delivery mode with moving route visualization: implemented
- JWT role authorization and validation: implemented
- Order state machine and idempotency: implemented
- Rider location pings and 60-second offline threshold: implemented
- MongoDB-backed order, actor, offer, reservation, location, and payment-event persistence: implemented
- Asynchronous nearest-rider dispatch worker with 30-second offers: implemented
- Two-order same-restaurant batching with a shared rider acceptance lease: implemented
- Surge-aware dispatch queue priority using local READY-order and available-rider pressure: implemented
- MongoDB-backed shared API rate limits with standard 429 responses: implemented
- Conditional order assignment and unique capacity-slot reservations across app instances: implemented
- SSE live tracking and ETA: implemented
- Signed, replay-guarded payment webhook: implemented
- Standard HS256 JWTs with issuer, audience, expiry, and role validation: implemented
- Tool-backed support answers grounded in stored order/tracking/dispatch data: implemented
- Admin delay classification with supporting operational evidence: implemented
- Concurrent dispatch/capacity integration test: included; requires MongoDB and the web app
- 200-order/100-moving-rider simulator: included
- Production-scale 50,000-orders/day load target: not benchmarked
- Road-network ETA and push-based tracking: not implemented; ETA is straight-line and SSE polls persisted state

## AI usage log

AI assistance was used to implement the API, state machine, dispatch flow, webhook verification, SSE tracking, tool-backed support, documentation, smoke test, and simulator. Support executes deterministic local data tools and does not send order data to an external model.
