import { parsePhoneNumberFromString, CountryCode } from "libphonenumber-js";
import { Tool, ToolError } from "../lib/types";

/**
 * Phone number normalizer: parse a phone string (optionally with a hint country)
 * into E.164 + metadata via libphonenumber-js. Pure JS, no codegen, no native
 * bindings — works on Workers. This is the one allowed dependency for Suite D.
 */

export const phone_normalize: Tool = {
  name: "phone_normalize",
  description:
    "Parse a phone number string into E.164 format with metadata. Input: {phone, " +
    "country?} where country is an optional ISO 3166-1 alpha-2 hint (e.g. 'US') used " +
    "when the number has no '+' country code. Output: {valid, e164, country, " +
    "country_calling_code, national_number, type} where type is one of " +
    "'FIXED_LINE'|'MOBILE'|'FIXED_LINE_OR_MOBILE'|'TOLL_FREE'|'PREMIUM_RATE'|" +
    "'SHARED_COST'|'VOIP'|'PERSONAL_NUMBER'|'PAGER'|'UAN'|'VOICEMAIL'|'unknown', or " +
    "{valid:false, reason} if the string cannot be parsed as a phone number for the " +
    "given/inferred country. Uses libphonenumber-js (Google's libphonenumber data " +
    "ported to JS). Deterministic given the same input and library version; no LLM.",
  price: "$0.001",
  inputSchema: {
    type: "object",
    properties: {
      phone: { type: "string", description: "The phone number text to parse, e.g. '+1 415-555-2671' or '(415) 555-2671'." },
      country: {
        type: "string",
        description: "Optional ISO 3166-1 alpha-2 country code hint (e.g. 'US', 'GB'), used when phone has no leading '+'.",
      },
    },
    required: ["phone"],
  },
  example: {
    input: { phone: "(415) 555-2671", country: "US" },
    output: {
      valid: true,
      e164: "+14155552671",
      country: "US",
      country_calling_code: "1",
      national_number: "4155552671",
      type: "FIXED_LINE_OR_MOBILE",
    },
  },
  async handler(input: { phone: string; country?: string }) {
    if (typeof input.phone !== "string" || input.phone.trim().length === 0) {
      throw new ToolError("phone must be a non-empty string");
    }
    if (input.phone.length > 1_000_000) {
      throw new ToolError("phone exceeds 1MB limit", 413);
    }
    let country: CountryCode | undefined;
    if (input.country !== undefined) {
      if (typeof input.country !== "string" || !/^[A-Za-z]{2}$/.test(input.country)) {
        throw new ToolError("country must be a 2-letter ISO 3166-1 alpha-2 code, e.g. 'US'", 422);
      }
      country = input.country.toUpperCase() as CountryCode;
    }

    let parsed;
    try {
      parsed = parsePhoneNumberFromString(input.phone, country);
    } catch (e) {
      throw new ToolError(`could not parse phone number: ${(e as Error).message}`, 422);
    }

    if (!parsed) {
      return { valid: false, reason: "not recognizable as a phone number" };
    }
    if (!parsed.isValid()) {
      return {
        valid: false,
        reason: "parsed but not a valid number for the inferred/given region",
      };
    }

    const type = parsed.getType();
    return {
      valid: true,
      e164: parsed.number,
      country: parsed.country ?? null,
      country_calling_code: parsed.countryCallingCode,
      national_number: parsed.nationalNumber,
      type: type ?? "unknown",
    };
  },
};
