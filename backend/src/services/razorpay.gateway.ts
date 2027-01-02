import { createHmac, timingSafeEqual } from "node:crypto";
import Razorpay from "razorpay";

/* The only file that talks to Razorpay. TEST keys only. */

export interface GatewayPayment {
  id: string;
  order_id: string;
  status: string; // created | authorized | captured | refunded | failed
  amount: number;
  currency: string;
  method?: string;
}

export interface PaymentGateway {
  keyId: string;
  createOrder(amountPaise: number, receipt: string, notes: Record<string, string>): Promise<{ id: string }>;
  fetchPayment(paymentId: string): Promise<GatewayPayment>;
  capturePayment(paymentId: string, amountPaise: number): Promise<GatewayPayment>;
  verifyCheckout(orderId: string, paymentId: string, signature: string): boolean;
}

export function sameSignature(secret: string, message: string | Buffer, signature: string): boolean {
  const expected = createHmac("sha256", secret).update(message).digest("hex");
  const given = Buffer.from(String(signature));
  return given.length === expected.length && timingSafeEqual(given, Buffer.from(expected));
}

function fromEnvironment(): PaymentGateway | null {
  const keyId = process.env.RAZORPAY_KEY_ID?.trim();
  const keySecret = process.env.RAZORPAY_KEY_SECRET?.trim();
  // A live key would move real money, so it is treated as "not configured".
  if (!keyId || !keySecret || !keyId.startsWith("rzp_test_")) return null;

  const client = new Razorpay({ key_id: keyId, key_secret: keySecret });
  return {
    keyId,
    createOrder: async (amountPaise, receipt, notes) =>
      client.orders.create({ amount: amountPaise, currency: "INR", receipt, notes }),
    fetchPayment: async paymentId => (await client.payments.fetch(paymentId)) as unknown as GatewayPayment,
    capturePayment: async (paymentId, amountPaise) =>
      (await client.payments.capture(paymentId, amountPaise, "INR")) as unknown as GatewayPayment,
    verifyCheckout: (orderId, paymentId, signature) =>
      sameSignature(keySecret, `${orderId}|${paymentId}`, signature)
  };
}

let replacement: PaymentGateway | null | undefined;

/** For automated tests only; nothing reachable over HTTP calls this. */
export function setPaymentGateway(gateway: PaymentGateway | null | undefined) {
  replacement = gateway;
}

export function paymentGateway(): PaymentGateway | null {
  return replacement !== undefined ? replacement : fromEnvironment();
}
