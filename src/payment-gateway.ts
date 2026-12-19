// A FAKE payment provider (think Stripe or Razorpay). Pure module: no database.
import { randomUUID } from "node:crypto";

export type ChargeResult = { ok: true; reference: string } | { ok: false; reason: string };

// Every call is recorded, so tests (and you) can count how many times "the bank" was asked to charge.
export const gatewayCalls: { amountCents: number; token: string }[] = [];

export function resetGatewayCalls(): void {
  gatewayCalls.length = 0;
}

// Magic tokens, like the test cards real providers give you:
//   tok_ok        -> the charge succeeds
//   tok_declined  -> the card is declined
//   anything else -> invalid token
export async function chargeCard(input: { amountCents: number; token: string }): Promise<ChargeResult> {
  gatewayCalls.push({ amountCents: input.amountCents, token: input.token });
  await new Promise((resolve) => setTimeout(resolve, 20)); // pretend network delay
  if (input.token === "tok_ok") return { ok: true, reference: `fake_${randomUUID()}` };
  if (input.token === "tok_declined") return { ok: false, reason: "card_declined" };
  return { ok: false, reason: "invalid_token" };
}