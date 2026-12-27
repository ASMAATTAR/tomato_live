import { NextRequest, NextResponse } from "next/server";
import { challengeCollections, createToken, jsonError, randomId } from "@/lib/challengeDb";
import { enforceRateLimit, ipRateLimitIdentity } from "@/lib/rateLimit";

export async function POST(req: NextRequest) {
  if (!["1", "true", "yes"].includes((process.env.ENABLE_EVAL_ACTORS || "").toLowerCase())) {
    return jsonError("FORBIDDEN", "Evaluation actor creation is disabled", 403);
  }
  const limited = await enforceRateLimit(ipRateLimitIdentity(req, "eval-admin"), 10);
  if (limited) return limited;

  const actor = { id: randomId("admin"), role: "admin" as const };
  const token = createToken(actor);
  const { actors } = await challengeCollections();
  await actors.insertOne({ _id: actor.id, role: actor.role });
  return NextResponse.json({ id: actor.id, token });
}
