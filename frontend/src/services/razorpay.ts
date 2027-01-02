/* Opens Razorpay Checkout. The server decides the amount and later verifies the result. */

export type CheckoutStart = {
  keyId: string;
  razorpayOrderId: string;
  amountPaise: number;
  currency: string;
};

export type CheckoutProof = {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
};

export type PaymentResult = { status: string; needsRefund: boolean };

type Checkout = {
  open(): void;
  on(event: "payment.failed", handler: (response: { error?: { description?: string } }) => void): void;
};

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => Checkout;
  }
}

const SCRIPT = "https://checkout.razorpay.com/v1/checkout.js";
let loading: Promise<void> | null = null;

function load() {
  if (window.Razorpay) return Promise.resolve();
  loading ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SCRIPT;
    script.onload = () => resolve();
    script.onerror = () => {
      loading = null;
      script.remove();
      reject(new Error("Could not load Razorpay. Check the internet connection and try again."));
    };
    document.body.appendChild(script);
  });
  return loading;
}

export async function openCheckout(
  start: CheckoutStart,
  details: { description: string; name?: string; phone?: string }
): Promise<CheckoutProof> {
  await load();
  return new Promise((resolve, reject) => {
    let failure = "";
    const checkout = new window.Razorpay!({
      key: start.keyId,
      order_id: start.razorpayOrderId,
      amount: start.amountPaise,
      currency: start.currency,
      name: "TableTurn",
      description: details.description,
      prefill: { name: details.name, contact: details.phone },
      handler: (proof: CheckoutProof) => resolve(proof),
      modal: {
        ondismiss: () => reject(new Error(failure || "Payment was not completed. You can try again."))
      }
    });
    checkout.on("payment.failed", response => {
      failure = response.error?.description || "Payment failed. You can try again.";
    });
    checkout.open();
  });
}
