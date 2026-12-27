import assert from "node:assert/strict";
import test from "node:test";
import { config } from "dotenv";

config({ path: ".env.local" });

test("enforces and atomically shares request budgets", async () => {
  const [{ challengeCollections }, { enforceRateLimit }, clientPromiseModule] = await Promise.all([
    import("../src/lib/challengeDb"),
    import("../src/lib/rateLimit"),
    import("../src/libs/mongoConnect"),
  ]);
  const identity = `rate-limit-test:${Date.now()}:${Math.random()}`;
  const concurrentIdentity = `rate-limit-race-test:${Date.now()}:${Math.random()}`;
  const now = Date.now();
  try {
    assert.equal(await enforceRateLimit(identity, 1, now), null);
    const limited = await enforceRateLimit(identity, 1, now + 1);
    assert.equal(limited?.status, 429);
    assert.ok(Number(limited?.headers.get("Retry-After")) >= 1);
    assert.deepEqual(await limited?.json(), {
      error: { code: "RATE_LIMITED", message: "Too many requests; try again later" },
    });

    const results = await Promise.all(
      Array.from({ length: 8 }, () => enforceRateLimit(concurrentIdentity, 3, now)),
    );
    assert.equal(results.filter(result => result === null).length, 3);
    assert.equal(results.filter(result => result?.status === 429).length, 5);
  } finally {
    const firstBucket = `${identity}:${Math.floor(now / 60_000)}`;
    const concurrentBucket = `${concurrentIdentity}:${Math.floor(now / 60_000)}`;
    await (await challengeCollections()).rateLimits.deleteMany({
      _id: { $in: [firstBucket, concurrentBucket] },
    });
    await clientPromiseModule.default.then(client => client.close());
  }
});
