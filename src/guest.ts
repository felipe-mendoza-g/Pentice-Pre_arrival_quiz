export interface GuestName {
  reservationCode: string;
  lastName: string;
}

/** Same key for the same guest, whatever the capitals, spaces and accents: "hb-1 López" and "HB-1 LOPEZ". */
export function guestKey({ reservationCode, lastName }: GuestName): string {
  return `${simplify(reservationCode)} ${simplify(lastName)}`;
}

/** NFD separates each accent from its letter, so that it can be removed. */
function simplify(text: string): string {
  return text.normalize("NFD").replace(/[\p{M}\s]/gu, "").toUpperCase();
}
