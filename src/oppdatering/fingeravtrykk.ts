/**
 * Korte fingeravtrykk av tekst, til å se om noe er det samme som før uten å
 * ta vare på hele teksten: en figur i historikken, et skjema eller et
 * dokument som skal tas vare på gjennom en oppdatering av appen.
 *
 * Modulen har ingen importer, så serverendepunktene kan bruke den direkte.
 */

/** FNV-1a, 32 bit, som 8 heksadesimale tegn. */
export function fnv1a(tekst: string, start = 0x811c9dc5): string {
  let h = start
  for (let i = 0; i < tekst.length; i++) {
    h ^= tekst.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(16).padStart(8, '0')
}

/**
 * Et fingeravtrykk som skiller tekster pålitelig nok til å avgjøre om et
 * dokument er det samme: lengden og to uavhengige FNV-1a-summer (64 bit).
 */
export function tekstavtrykk(tekst: string): string {
  return `${tekst.length.toString(36)}-${fnv1a(tekst)}${fnv1a(tekst, 0x01000193)}`
}
