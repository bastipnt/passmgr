import type { SaveOfferView } from "./protocol";

/** What the save prompt and the popup ask for an offer. */
export function offerQuestion(offer: SaveOfferView): string {
  const who = offer.username ? ` as ${offer.username}` : "";
  return offer.kind === "update"
    ? `Update the password of ${offer.title}${who}?`
    : `Save the login for ${offer.host}${who}?`;
}
