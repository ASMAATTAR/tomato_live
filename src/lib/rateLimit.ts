import { challengeCollections } from "./challengeDb";

const RATE_WINDOW_MS = 60_000;

export async function enforceRateLimit(
  identity: string,
  limit: number,
  now = Date.now(),
): Promise<Response | null> {
  const windowStart = Math.floor(now / RATE_WINDOW_MS);
  const bucketId = `${identity}:${windowStart}`;
  const rateLimits = (await challengeCollections()).rateLimits;
  const update = {
    $inc: { count: 1 },
    $setOnInsert: { expiresAt: new Date((windowStart + 2) * RATE_WINDOW_MS) },
  };
  let result;
  try {
    result = await rateLimits.findOneAndUpdate(
      { _id: bucketId },
      update,
      { upsert: true, returnDocument: "after" },
    );
  } catch (error) {
    if ((error as { code?: number }).code !== 11000) throw error;
    result = await rateLimits.findOneAndUpdate(
      { _id: bucketId },
      { $inc: { count: 1 } },
      { returnDocument: "after" },
    );
  }
  if (!result.value) throw new Error("Rate-limit bucket update did not return a value");
  if (result.value.count <= limit) return null;

  const retryAfter = Math.max(1, Math.ceil(((windowStart + 1) * RATE_WINDOW_MS - now) / 1000));
  return Response.json(
    { error: { code: "RATE_LIMITED", message: "Too many requests; try again later" } },
    {
      status: 429,
      headers: {
        "Retry-After": String(retryAfter),
        "X-RateLimit-Limit": String(limit),
        "X-RateLimit-Remaining": "0",
      },
    },
  );
}

export function actorRateLimitIdentity(actorId: string): string {
  return `actor:${actorId}:api`;
}

export function ipRateLimitIdentity(req: Request, scope: string): string {
  const forwardedFor = req.headers.get("x-forwarded-for")?.split(",")[0].trim();
  const address = req.headers.get("x-real-ip")?.trim() || forwardedFor || "unknown";
  return `ip:${address}:${scope}`;
}
