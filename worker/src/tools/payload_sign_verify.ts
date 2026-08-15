import { Tool, ToolError } from "../lib/types";

/**
 * Deterministic HMAC-SHA256 sign/verify of a JSON-serializable payload, using
 * WebCrypto (available natively on Workers, no dependency).
 */

const MAX_INPUT_BYTES = 1_000_000;

/** Sort object keys recursively so the same logical payload always canonicalizes
 * to the same string, regardless of key insertion order. Arrays keep their order
 * (order is meaningful there); only plain-object key order is normalized. */
function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }
  if (value !== null && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    const sortedKeys = Object.keys(obj).sort();
    const out: Record<string, unknown> = {};
    for (const key of sortedKeys) {
      out[key] = canonicalize(obj[key]);
    }
    return out;
  }
  return value;
}

function canonicalPayload(payload: unknown): string {
  return JSON.stringify(canonicalize(payload));
}

function bytesToHex(bytes: ArrayBuffer): string {
  return Array.from(new Uint8Array(bytes))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function hexToBytes(hex: string): Uint8Array {
  if (!/^[0-9a-fA-F]+$/.test(hex) || hex.length % 2 !== 0) {
    throw new ToolError("signature must be a hex string with an even number of characters");
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.substr(i * 2, 2), 16);
  }
  return out;
}

async function importKey(secret: string): Promise<CryptoKey> {
  const enc = new TextEncoder();
  return crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
}

export const payload_sign_verify: Tool = {
  name: "payload_sign_verify",
  description:
    "Sign or verify a JSON-serializable payload with HMAC-SHA256 using a caller-supplied " +
    "secret, via WebCrypto. Before signing, the payload is canonicalized: object keys are " +
    "sorted recursively (arrays keep their order) and serialized with no whitespace, so " +
    "the same logical payload always produces the same signature regardless of key order. " +
    "Input (sign): {mode:'sign', payload, secret}. Output: {signature (lowercase hex), " +
    "canonical_payload}. Input (verify): {mode:'verify', payload, secret, signature}. " +
    "Output: {valid (boolean)}. Use this to detect tampering or confirm payload integrity " +
    "between agent hand-offs without running your own crypto code. Deterministic, no LLM.",
  price: "$0.001",
  inputSchema: {
    type: "object",
    properties: {
      mode: { type: "string", enum: ["sign", "verify"], description: "Operation to perform." },
      payload: { description: "Any JSON-serializable value to sign or verify." },
      secret: { type: "string", description: "Shared secret used as the HMAC key." },
      signature: {
        type: "string",
        description: "Lowercase hex HMAC-SHA256 signature to verify (required for mode='verify').",
      },
    },
    required: ["mode", "payload", "secret"],
  },
  example: {
    input: {
      mode: "sign",
      payload: { user: "ada", amount: 100 },
      secret: "shared-secret-key",
    },
    output: {
      signature: "82704b351755ccf1b47a08ff4ec9999460dd6d3152a1e8ddd859368fd0f9f98f",
      canonical_payload: '{"amount":100,"user":"ada"}',
    },
  },
  async handler(input: {
    mode: "sign" | "verify";
    payload: unknown;
    secret: string;
    signature?: string;
  }) {
    if (input.mode !== "sign" && input.mode !== "verify") {
      throw new ToolError("mode must be 'sign' or 'verify'");
    }
    if (typeof input.secret !== "string" || input.secret.length === 0) {
      throw new ToolError("secret must be a non-empty string");
    }
    if (input.payload === undefined) {
      throw new ToolError("payload is required");
    }

    let canonical: string;
    try {
      canonical = canonicalPayload(input.payload);
    } catch (e) {
      throw new ToolError(`payload is not JSON-serializable: ${(e as Error).message}`);
    }
    if (canonical.length > MAX_INPUT_BYTES) {
      throw new ToolError("payload exceeds 1MB limit", 413);
    }

    const key = await importKey(input.secret);
    const enc = new TextEncoder();

    if (input.mode === "sign") {
      const sigBuf = await crypto.subtle.sign("HMAC", key, enc.encode(canonical));
      return { signature: bytesToHex(sigBuf), canonical_payload: canonical };
    }

    // verify
    if (typeof input.signature !== "string" || input.signature.length === 0) {
      throw new ToolError("signature is required for mode='verify'");
    }
    let sigBytes: Uint8Array;
    try {
      sigBytes = hexToBytes(input.signature);
    } catch {
      // Not a valid hex string, so it cannot be a valid signature.
      return { valid: false };
    }
    const valid = await crypto.subtle.verify("HMAC", key, sigBytes, enc.encode(canonical));
    return { valid };
  },
};
