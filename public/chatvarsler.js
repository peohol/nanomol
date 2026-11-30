/*
 * Tjenestearbeideren for varslene på enheten: om nye chatmeldinger
 * (docs/chatvarsler.md) og for de andre formålene (docs/enhetsvarsler.md).
 * Navnet er fra den gang den bare viste chatvarsler.
 *
 * Den gjør bare to ting: viser et varsel som kommer fra push-tjenesten, og
 * åpner adressen i appen når brukeren trykker på det. Den mellomlagrer ingenting og
 * svarer ikke på noen forespørsler, så appen lastes som før.
 *
 * Varselet er kryptert for denne nettleseren og har bare tittel, tekst,
 * adressen i appen og et merke (`supabase/functions/_delt/enhetsvarsel.ts`).
 * Innholdet vises bare når kontoen som er logget inn i nettleseren, er den
 * abonnementet hører til (`src/chatvarsler/visning.ts`, lest uten nettet).
 * Ellers, og når det ikke kan leses, vises en fast tekst uten noe om hva
 * varselet gjelder: etter utlogging, etter et kontobytte, og når nettleseren
 * ikke avsluttet abonnementet.
 * Hver push viser et varsel: abonnementet er laget med `userVisibleOnly`, og
 * nettlesere som ikke får se et varsel, viser sitt eget eller slutter å levere.
 * Har mottakeren alt lest meldingen, sendes det ikke noe.
 */

/** Adressene et varsel kan åpne: en adresse i appen (`VARSELSTI` og `MAKS_STI` i `_delt/enhetsvarsel.ts`). */
const STI = /^#\/[A-Za-z0-9_./-]*$/
const MAKS_STI = 300
const erSti = (sti) => typeof sti === 'string' && sti.length <= MAKS_STI && STI.test(sti)

/** Det appen lytter etter (`src/chatvarsler/enhet.ts`). */
const MELDING = 'ousfar-chatvarsel-apne'

const ikon = new URL('ikon-192.png', self.registration.scope).href

/** Varselet uten innhold. */
const NOYTRALT = { tittel: 'OUSFAR', tekst: 'Du har et nytt varsel', sti: '#/', merke: 'ousfar' }

/** Hvem varselet kan vise innhold for (`src/chatvarsler/visning.ts`). */
const VISNINGSBASE = 'ousfar-varselvisning'
const VISNINGSTABELL = 'visning'
const VISNINGSNOKKEL = 'gjeldende'
const VISNINGSFRIST = 2000

/** Sant bare når kontoen som er logget inn, er den abonnementet hører til; ellers, og ved feil eller uten svar, usant. */
function kanViseInnhold() {
  return new Promise((ok) => {
    const tidtaker = setTimeout(() => ok(false), VISNINGSFRIST)
    const svar = (verdi) => {
      clearTimeout(tidtaker)
      ok(verdi)
    }
    try {
      const apnes = self.indexedDB.open(VISNINGSBASE, 1)
      apnes.onupgradeneeded = () => apnes.result.createObjectStore(VISNINGSTABELL)
      apnes.onerror = () => svar(false)
      apnes.onsuccess = () => {
        const db = apnes.result
        const ferdig = (verdi) => {
          db.close()
          svar(verdi)
        }
        try {
          const les = db.transaction(VISNINGSTABELL, 'readonly').objectStore(VISNINGSTABELL).get(VISNINGSNOKKEL)
          les.onsuccess = () => {
            const v = les.result
            ferdig(Boolean(v && typeof v.innlogget === 'string' && v.innlogget === v.eier))
          }
          les.onerror = () => ferdig(false)
        } catch {
          ferdig(false)
        }
      }
    } catch {
      svar(false)
    }
  })
}

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (hendelse) => hendelse.waitUntil(self.clients.claim()))

function lesVarsel(data) {
  try {
    const v = data && data.json()
    if (v && typeof v.tittel === 'string' && typeof v.tekst === 'string' && erSti(v.sti)) {
      return { tittel: v.tittel, tekst: v.tekst, sti: v.sti, merke: typeof v.merke === 'string' ? v.merke : 'ousfar' }
    }
  } catch {
    // Ukjent innhold: varselet under sier bare at det er noe nytt.
  }
  return NOYTRALT
}

async function vis(hendelse) {
  const varsel = (await kanViseInnhold()) ? lesVarsel(hendelse.data) : NOYTRALT
  await self.registration.showNotification(varsel.tittel, {
    body: varsel.tekst,
    tag: varsel.merke,
    renotify: true,
    icon: ikon,
    badge: ikon,
    data: { sti: varsel.sti },
  })
}

self.addEventListener('push', (hendelse) => hendelse.waitUntil(vis(hendelse)))

/** Åpner adressen i appen: i et vindu med appen som alt er åpent, ellers i et nytt. */
async function apne(sti) {
  const trygg = erSti(sti) ? sti : '#/'
  const adresse = new URL(self.registration.scope)
  adresse.hash = trygg
  const vinduer = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
  const vindu = vinduer.find((v) => new URL(v.url).origin === adresse.origin)
  if (vindu) {
    vindu.postMessage({ type: MELDING, sti: trygg })
    return vindu.focus()
  }
  return self.clients.openWindow(adresse.href)
}

self.addEventListener('notificationclick', (hendelse) => {
  hendelse.notification.close()
  hendelse.waitUntil(apne(hendelse.notification.data && hendelse.notification.data.sti))
})
