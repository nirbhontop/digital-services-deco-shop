/**
 * Minimal client for an Esplora-compatible Litecoin mainnet API (the same API
 * family as mempool.space / litecoinspace.org). Used by the built-in live
 * wallet watcher to poll the shop's deposit address and confirmation counts.
 *
 * Endpoints:
 *   GET /blocks/tip/height
 *   GET /address/:address/txs
 *   GET /tx/:txid
 */

export interface EsploraTxStatus {
  confirmed?: boolean;
  block_height?: number;
  block_time?: number;
}

export interface EsploraVout {
  scriptpubkey_address?: string;
  value?: number;
}

export interface EsploraTx {
  txid: string;
  status?: EsploraTxStatus;
  vout?: EsploraVout[];
}

export class EsploraError extends Error {
  readonly httpStatus: number | null;

  constructor(message: string, httpStatus: number | null = null) {
    super(message);
    this.name = "EsploraError";
    this.httpStatus = httpStatus;
  }
}

export class EsploraClient {
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(
    baseUrl: string,
    options: { timeoutMs?: number; fetchImpl?: typeof fetch } = {},
  ) {
    this.baseUrl = baseUrl.trim().replace(/\/+$/, "");
    this.timeoutMs = options.timeoutMs ?? 8_000;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  private async request(path: string): Promise<{ text: string; response: Response }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method: "GET",
        headers: { Accept: "application/json, text/plain" },
        signal: controller.signal,
        cache: "no-store",
      });
      const text = await response.text();
      if (!response.ok) {
        throw new EsploraError(
          `Litecoin explorer returned HTTP ${response.status} for ${path}.`,
          response.status,
        );
      }
      return { text, response };
    } catch (error) {
      if (error instanceof EsploraError) throw error;
      if (error instanceof Error && error.name === "AbortError") {
        throw new EsploraError(
          `Litecoin explorer timed out after ${this.timeoutMs} ms.`,
        );
      }
      throw new EsploraError(
        `Could not reach the Litecoin explorer: ${error instanceof Error ? error.message : "network error"}.`,
      );
    } finally {
      clearTimeout(timer);
    }
  }

  async getTipHeight(): Promise<number> {
    const { text } = await this.request("/blocks/tip/height");
    const trimmed = text.trim();
    if (!/^\d{1,12}$/.test(trimmed)) {
      throw new EsploraError("Litecoin explorer returned an invalid tip height.");
    }
    const height = Number(trimmed);
    if (!Number.isSafeInteger(height) || height <= 0) {
      throw new EsploraError("Litecoin explorer returned an invalid tip height.");
    }
    return height;
  }

  async getAddressTxs(address: string): Promise<EsploraTx[]> {
    const { text } = await this.request(
      `/address/${encodeURIComponent(address)}/txs`,
    );
    let parsed: unknown;
    try {
      parsed = JSON.parse(text) as unknown;
    } catch {
      throw new EsploraError("Litecoin explorer returned invalid JSON.");
    }
    if (!Array.isArray(parsed)) {
      throw new EsploraError("Litecoin explorer returned an unexpected address history.");
    }
    return parsed as EsploraTx[];
  }

  async getTx(txid: string): Promise<EsploraTx> {
    if (!/^[a-f0-9]{64}$/i.test(txid)) {
      throw new EsploraError("Invalid transaction id.");
    }
    const { text } = await this.request(`/tx/${txid}`);
    let parsed: unknown;
    try {
      parsed = JSON.parse(text) as unknown;
    } catch {
      throw new EsploraError("Litecoin explorer returned invalid JSON.");
    }
    if (
      !parsed ||
      typeof parsed !== "object" ||
      Array.isArray(parsed) ||
      typeof (parsed as { txid?: unknown }).txid !== "string"
    ) {
      throw new EsploraError("Litecoin explorer returned an unexpected transaction.");
    }
    return parsed as EsploraTx;
  }
}
