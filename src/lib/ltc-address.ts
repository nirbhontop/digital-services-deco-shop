import { createHash } from "node:crypto";

/**
 * Litecoin mainnet address validation for the live-payment wallet setting.
 *
 * Accepts:
 * - Bech32 / Bech32m segwit addresses with HRP `ltc` (P2WPKH, P2WSH, P2TR).
 * - Base58Check legacy P2PKH (`L…`, version 48) and P2SH (`M…`, version 50;
 *   also legacy `3…` version 5, still accepted by Litecoin wallets).
 *
 * Rejects testnet/regtest addresses, bad checksums and unsupported scripts.
 */

export type LitecoinAddressKind =
  | "p2wpkh"
  | "p2wsh"
  | "p2tr"
  | "p2pkh"
  | "p2sh";

export type LitecoinAddressCheck =
  | { valid: true; kind: LitecoinAddressKind; normalized: string }
  | { valid: false; error: string };

const BECH32_CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
const BECH32_CONST = 1;
const BECH32M_CONST = 0x2bc830a3;
const BASE58_ALPHABET =
  "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

function bech32Polymod(values: readonly number[]): number {
  const generators = [
    0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3,
  ];
  let checksum = 1;
  for (const value of values) {
    const top = checksum >>> 25;
    checksum = ((checksum & 0x1ffffff) << 5) ^ value;
    for (let index = 0; index < 5; index += 1) {
      if (((top >>> index) & 1) === 1) {
        checksum ^= generators[index] ?? 0;
      }
    }
  }
  return checksum >>> 0;
}

function bech32HrpExpand(hrp: string): number[] {
  const result: number[] = [];
  for (let index = 0; index < hrp.length; index += 1) {
    result.push(hrp.charCodeAt(index) >>> 5);
  }
  result.push(0);
  for (let index = 0; index < hrp.length; index += 1) {
    result.push(hrp.charCodeAt(index) & 31);
  }
  return result;
}

function convertBits(
  data: readonly number[],
  from: number,
  to: number,
  pad: boolean,
): number[] | null {
  let accumulator = 0;
  let bits = 0;
  const maxValue = (1 << to) - 1;
  const result: number[] = [];
  for (const value of data) {
    if (value < 0 || value >> from !== 0) return null;
    accumulator = (accumulator << from) | value;
    bits += from;
    while (bits >= to) {
      bits -= to;
      result.push((accumulator >>> bits) & maxValue);
    }
  }
  if (pad) {
    if (bits > 0) result.push((accumulator << (to - bits)) & maxValue);
  } else if (bits >= from || ((accumulator << (to - bits)) & maxValue) !== 0) {
    return null;
  }
  return result;
}

type Bech32Decoded =
  | { ok: true; hrp: string; words: number[]; encoding: "bech32" | "bech32m" }
  | { ok: false; reason: "charset" | "checksum" | "hrp" };

function decodeBech32(address: string): Bech32Decoded {
  if (address.length < 8 || address.length > 90) {
    return { ok: false, reason: "charset" };
  }
  if (address !== address.toLowerCase() && address !== address.toUpperCase()) {
    return { ok: false, reason: "charset" };
  }
  const lower = address.toLowerCase();
  const separator = lower.lastIndexOf("1");
  if (separator < 1 || separator + 7 > lower.length) {
    return { ok: false, reason: "charset" };
  }
  const hrp = lower.slice(0, separator);
  for (const char of hrp) {
    const code = char.charCodeAt(0);
    if (code < 33 || code > 126) return { ok: false, reason: "hrp" };
  }
  const words: number[] = [];
  for (const char of lower.slice(separator + 1)) {
    const value = BECH32_CHARSET.indexOf(char);
    if (value === -1) return { ok: false, reason: "charset" };
    words.push(value);
  }
  const polymod = bech32Polymod([...bech32HrpExpand(hrp), ...words]) >>> 0;
  const encoding =
    polymod === BECH32_CONST
      ? "bech32"
      : polymod === BECH32M_CONST
        ? "bech32m"
        : null;
  if (!encoding) return { ok: false, reason: "checksum" };
  return { ok: true, hrp, words: words.slice(0, -6), encoding };
}

function decodeBase58(value: string): Buffer | null {
  let number = 0n;
  for (const char of value) {
    const index = BASE58_ALPHABET.indexOf(char);
    if (index === -1) return null;
    number = number * 58n + BigInt(index);
  }
  let hex = number === 0n ? "" : number.toString(16);
  if (hex.length % 2 === 1) hex = `0${hex}`;
  const body = hex.length > 0 ? Buffer.from(hex, "hex") : Buffer.alloc(0);
  let leadingZeros = 0;
  for (const char of value) {
    if (char === "1") leadingZeros += 1;
    else break;
  }
  return Buffer.concat([Buffer.alloc(leadingZeros), body]);
}

function decodeBase58Check(value: string): Buffer | null {
  const bytes = decodeBase58(value);
  if (!bytes || bytes.length < 5) return null;
  const payload = bytes.subarray(0, -4);
  const checksum = bytes.subarray(-4);
  const hash = createHash("sha256")
    .update(createHash("sha256").update(payload).digest())
    .digest();
  if (!hash.subarray(0, 4).equals(checksum)) return null;
  return payload;
}

function invalid(error: string): LitecoinAddressCheck {
  return { valid: false, error };
}

export function validateLitecoinAddress(raw: string): LitecoinAddressCheck {
  const trimmed = raw.trim();
  if (!trimmed) return invalid("Enter a Litecoin wallet address.");
  if (/\s/.test(trimmed)) {
    return invalid("Wallet address cannot contain spaces.");
  }
  if (trimmed.length > 128) return invalid("Wallet address is too long.");

  const lower = trimmed.toLowerCase();
  if (
    lower.startsWith("ltc1") ||
    lower.startsWith("tltc1") ||
    lower.startsWith("rltc1")
  ) {
    const decoded = decodeBech32(trimmed);
    if (!decoded.ok) {
      if (decoded.reason === "checksum") {
        return invalid("Invalid Litecoin address checksum. Check for typos.");
      }
      return invalid(
        "Invalid Litecoin address (expected ltc1…, L…, M… or 3…).",
      );
    }
    if (decoded.hrp === "tltc" || decoded.hrp === "rltc") {
      return invalid(
        "Testnet Litecoin addresses cannot be used for live payments.",
      );
    }
    if (decoded.hrp !== "ltc") {
      return invalid(
        "That is not a Litecoin address (expected ltc1…, L…, M… or 3…).",
      );
    }
    if (decoded.words.length === 0) {
      return invalid("Incomplete Litecoin address.");
    }
    const version = decoded.words[0] ?? 0;
    if (version > 16) {
      return invalid("Unsupported Litecoin witness version.");
    }
    const program = convertBits(decoded.words.slice(1), 5, 8, false);
    if (!program) return invalid("Invalid Litecoin address data.");
    if (version === 0) {
      if (decoded.encoding !== "bech32") {
        return invalid("Invalid checksum type for a Litecoin segwit address.");
      }
      if (program.length === 20) {
        return { valid: true, kind: "p2wpkh", normalized: lower };
      }
      if (program.length === 32) {
        return { valid: true, kind: "p2wsh", normalized: lower };
      }
      return invalid("Invalid Litecoin segwit program length.");
    }
    if (version === 1) {
      if (decoded.encoding !== "bech32m" || program.length !== 32) {
        return invalid("Invalid Litecoin taproot address.");
      }
      return { valid: true, kind: "p2tr", normalized: lower };
    }
    return invalid("Unsupported Litecoin witness version.");
  }

  const payload = decodeBase58Check(trimmed);
  if (!payload) {
    const looksTestnet = /^[mn2Q]/.test(trimmed);
    if (looksTestnet) {
      return invalid(
        "Testnet Litecoin addresses cannot be used for live payments.",
      );
    }
    return invalid(
      "Invalid Litecoin address (expected ltc1…, L…, M… or 3…).",
    );
  }
  if (payload.length !== 21) {
    return invalid("Invalid Litecoin address length.");
  }
  const version = payload[0];
  if (version === 48) {
    return { valid: true, kind: "p2pkh", normalized: trimmed };
  }
  if (version === 50 || version === 5) {
    return { valid: true, kind: "p2sh", normalized: trimmed };
  }
  if (version === 111 || version === 58 || version === 196) {
    return invalid(
      "Testnet Litecoin addresses cannot be used for live payments.",
    );
  }
  return invalid("Unsupported Litecoin address version.");
}

/** Human-readable label for a validated address kind. */
export function litecoinAddressKindLabel(kind: LitecoinAddressKind): string {
  switch (kind) {
    case "p2wpkh":
      return "Bech32 SegWit (P2WPKH)";
    case "p2wsh":
      return "Bech32 SegWit (P2WSH)";
    case "p2tr":
      return "Taproot (P2TR)";
    case "p2pkh":
      return "Legacy P2PKH";
    case "p2sh":
      return "P2SH";
  }
}
