import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import { authActor, createToken, verifyToken } from "../src/lib/challengeAuth";

process.env.JWT_SECRET = "auth-test-secret";

function signClaims(header: object, claims: object): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const input = `${encode(header)}.${encode(claims)}`;
  return `${input}.${createHmac("sha256", process.env.JWT_SECRET!).update(input).digest("base64url")}`;
}

test("creates and verifies a standard HS256 JWT with role claims", () => {
  const token = createToken({ id: "rider-1", role: "rider", capacity: 2 });
  const [header, payload, signature] = token.split(".");
  assert.equal(token.split(".").length, 3);
  assert.deepEqual(JSON.parse(Buffer.from(header, "base64url").toString("utf8")), {
    alg: "HS256",
    typ: "JWT",
  });
  assert.equal(signature.length > 0, true);
  assert.deepEqual(verifyToken(`Bearer ${token}`), {
    id: "rider-1",
    token,
    role: "rider",
    capacity: 2,
  });
  assert.equal(JSON.parse(Buffer.from(payload, "base64url").toString("utf8")).aud, "tomato-live-api");
});

test("rejects tampered, expired, malformed, and unsupported JWTs", () => {
  const validToken = createToken({ id: "customer-1", role: "customer" });
  const [header, payload, signature] = validToken.split(".");
  const tampered = `${header}.${payload}.${signature[0] === "a" ? "b" : "a"}${signature.slice(1)}`;
  assert.equal(verifyToken(`Bearer ${tampered}`), null);
  assert.equal(verifyToken("Bearer not.a.jwt.token"), null);
  assert.equal(verifyToken(`Bearer ${signClaims({ alg: "none", typ: "JWT" }, {
    iss: "tomato-live",
    aud: "tomato-live-api",
    sub: "attacker",
    role: "admin",
    iat: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + 60,
  })}`), null);
  assert.equal(verifyToken(`Bearer ${signClaims({ alg: "HS256", typ: "JWT" }, {
    iss: "tomato-live",
    aud: "tomato-live-api",
    sub: "expired",
    role: "customer",
    iat: 1,
    exp: 2,
  })}`), null);
});

test("enforces role authorization from JWT claims", () => {
  const token = createToken({ id: "customer-1", role: "customer" });
  const request = new Request("http://localhost/api/orders", {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(authActor(request)?.id, "customer-1");
  assert.equal(authActor(request, ["customer"])?.role, "customer");
  assert.equal(authActor(request, ["admin"]), null);
});
