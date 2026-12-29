/**
 * The reservation code with only its letters and digits, so that "hb-12" and "HB 12." are the same
 * reservation. NFD separates each accent from its letter, and the accent is then removed like a symbol.
 */
export function reservationKey(reservationCode: string): string {
  return reservationCode.normalize("NFD").replace(/[^\p{L}\p{N}]/gu, "").toUpperCase();
}
