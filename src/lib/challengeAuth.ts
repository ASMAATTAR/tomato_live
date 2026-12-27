import { createHmac, timingSafeEqual } from "crypto";

export type Role = "customer" | "restaurant" | "rider" | "admin";

export interface Actor {
  id: string;
  token: string;
  role: Role;
  capacity?: number;
}

type JwtClaims = {
  iss: "tomato-live";
  aud: "tomato-live-api";
  sub: string;
  role: Role;
  capacity?: number;
  iat: number;
  exp: number;
};

const JWT_HEADER = { alg: "HS256", typ: "JWT" };
const JWT_ISSUER = "tomato-live";
const JWT_AUDIENCE = "tomato-live-api";
const TOKEN_LIFETIME_SECONDS = 24 * 60 * 60;
const allowedRoles: Role[] = ["customer", "restaurant", "rider", "admin"];

function signingSecret(): string {
  const secret = process.env.JWT_SECRET || process.env.SECRET;
  if (!secret) throw new Error("JWT_SECRET must be configured");
  return secret;
}

function base64url(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

export function createToken(actor: Omit<Actor, "token">): string {
  const now = Math.floor(Date.now() / 1000);
  const header = base64url(JWT_HEADER);
  const claims: JwtClaims = {
    iss: JWT_ISSUER,
    aud: JWT_AUDIENCE,
    sub: actor.id,
    role: actor.role,
    ...(typeof actor.capacity === "number" ? { capacity: actor.capacity } : {}),
    iat: now,
    exp: now + TOKEN_LIFETIME_SECONDS,
  };
  const payload = base64url(claims);
  const signingInput = `${header}.${payload}`;
  const signature = createHmac("sha256", signingSecret()).update(signingInput).digest("base64url");
  return `${signingInput}.${signature}`;
}

export function verifyToken(authorization?: string): Actor | null {
  const match = authorization?.match(/^Bearer\s+(\S+)$/i);
  if (!match) return null;
  const token = match[1];
  const parts = token.split(".");
  if (parts.length !== 3 || parts.some(part => !part || !/^[A-Za-z0-9_-]+$/.test(part))) return null;

  const [encodedHeader, encodedClaims, signature] = parts;
  const secret = process.env.JWT_SECRET || process.env.SECRET;
  if (!secret) return null;
  const signingInput = `${encodedHeader}.${encodedClaims}`;
  const expected = createHmac("sha256", secret).update(signingInput).digest("base64url");
  const receivedBytes = Buffer.from(signature, "ascii");
  const expectedBytes = Buffer.from(expected, "ascii");
  if (receivedBytes.length !== expectedBytes.length ||
      !timingSafeEqual(receivedBytes, expectedBytes)) return null;

  try {
    const header = JSON.parse(Buffer.from(encodedHeader, "base64url").toString("utf8"));
    const claims = JSON.parse(Buffer.from(encodedClaims, "base64url").toString("utf8")) as Record<string, unknown>;
    const now = Math.floor(Date.now() / 1000);
    if (header?.alg !== "HS256" || header?.typ !== "JWT" ||
        claims.iss !== JWT_ISSUER || claims.aud !== JWT_AUDIENCE ||
        typeof claims.sub !== "string" || !claims.sub ||
        typeof claims.role !== "string" || !allowedRoles.includes(claims.role as Role) ||
        !Number.isInteger(claims.iat) || !Number.isInteger(claims.exp) ||
        (claims.iat as number) > now + 60 || (claims.exp as number) <= now ||
        (claims.exp as number) <= (claims.iat as number) ||
        (claims.capacity !== undefined &&
          (typeof claims.capacity !== "number" || !Number.isInteger(claims.capacity) || claims.capacity < 1))) {
      return null;
    }
    return {
      id: claims.sub,
      token,
      role: claims.role as Role,
      ...(typeof claims.capacity === "number" ? { capacity: claims.capacity } : {}),
    };
  } catch {
    return null;
  }
}

export function authActor(req: Request, allowed?: Role[]): Actor | null {
  const actor = verifyToken(req.headers.get("authorization") || undefined);
  if (!actor || (allowed && !allowed.includes(actor.role))) return null;
  return actor;
}
