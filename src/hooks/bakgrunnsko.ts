/**
 * Køen for det appen henter av seg selv i bakgrunnen: statusrunden
 * (`useStatussjekk.ts`) og det som hentes på nytt når fanen blir synlig.
 * Det i køen går **ett om gangen**, hvert når det foran har fått svar (eller
 * feilet, eller {@link KOFRIST_MS} er gått), og med én gang når ingenting
 * står foran.
 *
 * Databasen lukker ledige tilkoblinger etter et halvt minutt, så kall som går
 * samtidig, åpner hver sin nye, mens kall etter hverandre går over den samme
 * (#1076). Ingen venter på køen, så rekkefølgen koster ingenting. Det
 * brukeren selv ber om (lagringer, handlinger, det som hentes når appen
 * åpnes), går utenom og venter aldri på den.
 */

/** Noe som hentes; løftet sier når det er ferdig, så det neste kan gå. */
export type Bakgrunnshenting = () => void | Promise<unknown>

/** Så lenge venter køen høyst på én henting før den neste får gå. */
export const KOFRIST_MS = 10_000

/** Kjører `hent` med én gang; svaret kommer når den har fått svar eller har feilet. */
export function kall(hent: Bakgrunnshenting): Promise<void> {
  try {
    return Promise.resolve(hent()).then(
      () => undefined,
      () => undefined,
    )
  } catch {
    return Promise.resolve()
  }
}

/** Som {@link kall}, men venter høyst {@link KOFRIST_MS}. */
const ferdig = (hent: Bakgrunnshenting): Promise<void> =>
  new Promise((videre) => {
    const frist = window.setTimeout(videre, KOFRIST_MS)
    void kall(hent).then(() => {
      window.clearTimeout(frist)
      videre()
    })
  })

let ko: Promise<void> = Promise.resolve()
/** Hvor mange som står i køen eller er i gang. */
let iKo = 0

/** Stiller `hent` i køen. Svaret kommer når den er ferdig. */
export function iTur(hent: Bakgrunnshenting): Promise<void> {
  const tur = iKo === 0 ? ferdig(hent) : ko.then(() => ferdig(hent))
  iKo++
  ko = tur.then(() => {
    iKo--
  })
  return ko
}
