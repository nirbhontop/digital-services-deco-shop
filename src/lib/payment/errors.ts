/** Shared error shape for payment provider/quote failures surfaced to checkout. */
export class PaymentProviderError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "PaymentProviderError";
    this.status = status;
    this.code = code;
  }
}
