import type { NumberingSystem } from "./schema";

/**
 * Whether a tooth reference is a real tooth in the numbering system the model
 * says it is in.
 *
 * This is the one check that catches the most expensive misreading: a "36"
 * read as "63", or a Universal "3" reported as FDI. The model copies the
 * number. This code decides whether the number can exist.
 *
 * A reference may name several teeth: "11, 12", "11-13", "14/15". Every tooth
 * in it has to be valid.
 */

/** FDI: quadrants 1-4 with teeth 1-8 (permanent), quadrants 5-8 with 1-5 (primary). */
function isFdi(token: string): boolean {
  if (!/^\d{2}$/.test(token)) return false;
  const q = Number(token[0]);
  const t = Number(token[1]);
  if (q >= 1 && q <= 4) return t >= 1 && t <= 8;
  if (q >= 5 && q <= 8) return t >= 1 && t <= 5;
  return false;
}

/** Universal: 1-32 (permanent), A-T (primary). */
function isUniversal(token: string): boolean {
  if (/^\d{1,2}$/.test(token)) {
    const n = Number(token);
    return n >= 1 && n <= 32;
  }
  return /^[A-T]$/i.test(token);
}

/** Palmer as typed text: a quadrant (UR/UL/LR/LL) and 1-8 or A-E. */
function isPalmer(token: string): boolean {
  return /^(UR|UL|LR|LL)([1-8]|[A-E])$/i.test(token);
}

const CHECKERS: Record<Exclude<NumberingSystem, "unknown">, (t: string) => boolean> = {
  FDI: isFdi,
  Universal: isUniversal,
  Palmer: isPalmer,
};

/** Splits "11, 12", "11-13", "14/15" into single tooth tokens. */
export function toothTokens(reference: string): string[] {
  return reference
    .split(/[,;/\s]+|(?<=\w)\s*[-–]\s*(?=\w)/)
    .map((t) => t.trim())
    .filter(Boolean);
}

export type ToothCheck = "valid" | "invalid" | "unknown_system";

export function checkToothReference(reference: string, system: NumberingSystem): ToothCheck {
  if (system === "unknown") return "unknown_system";
  const tokens = toothTokens(reference);
  if (tokens.length === 0) return "invalid";
  return tokens.every(CHECKERS[system]) ? "valid" : "invalid";
}
