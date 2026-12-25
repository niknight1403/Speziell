export const LEAD_PRICE_CREDITS = 2;
export const BOOST_PRICE_CREDITS = 10;
/** Preisvorschlag in Cent; vor dem Livegang festlegen. */
export const CREDIT_PACKS: Record<number, number> = { 10: 4900, 30: 12900 };

/** Erschwert die Umgehung, verhindert sie nicht (z. B. ausgeschriebene Ziffern). */
export function maskContacts(text: string): string {
  return text
    .replace(/[\w.+-]+\s*(@|\(at\)|\[at\])\s*[\w-]+(\.[\w-]+)+/gi, '[Kontakt verborgen]')
    .replace(/\b(https?:\/\/|www\.)\S+/gi, '[Link verborgen]')
    .replace(/(\+|\b(?!\d{2}\.\d{2}\.\d{4})0)\d(?:[ \/().-]{0,2}\d){6,}/g, '[Nummer verborgen]');
}

/** Known structured contact fields are never echoed through the free-text preview. */
export function maskKnownContacts(text: string, values: Array<string|null|undefined>): string {
  let masked=text;
  for(const value of values) {
    if(!value)continue;
    const escaped=value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
    masked=masked.replace(new RegExp(escaped,'gi'),'[Kontakt verborgen]');
  }
  return maskContacts(masked);
}
