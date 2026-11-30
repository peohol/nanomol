/*
 * Tjenestearbeideren for varslene på enheten: om nye chatmeldinger
 * (docs/chatvarsler.md) og for de andre formålene (docs/enhetsvarsler.md).
 * Navnet er fra den gang den bare viste chatvarsler.
 *
 * Den gjør bare to ting: viser et varsel som kommer fra push-tjenesten, og
 * åpner adressen i appen når brukeren trykker på det. Den mellomlagrer ingenting og
 * svarer ikke på noen forespørsler, så appen lastes som før.
 *
 * Varselet viser alltid den samme faste teksten, uansett hva serveren sendte,
 * og åpner bare den delen av appen det gjelder (Chat, Kalender), aldri den
 * bestemte samtalen eller dagen. Så viser enheten aldri noe fra en konto,
 * heller ikke fra en tidligere konto som ikke er logget inn lenger, når
 * nettleseren ikke avsluttet abonnementet (docs/chatvarsler.md, «Hva
 * varselet viser»). Hva det gjelder, ser brukeren først i appen, logget inn.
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

/** Det varselet alltid viser. */
const TITTEL = 'OUSFAR'
const TEKST = 'Du har et nytt varsel'

/** Delen av appen en adresse hører til (`#/chat/gruppe/…` gir `#/chat`), eller forsiden. */
function del(sti) {
  return erSti(sti) ? `#/${sti.slice(2).split('/')[0]}` : '#/'
}

/** Bare delen av appen varselet gjelder; tittelen, teksten og merket fra serveren brukes ikke. */
function lesVarsel(data) {
  try {
    const v = data && data.json()
    return { sti: del(v && v.sti) }
  } catch {
    return { sti: '#/' }
  }
}

async function vis(hendelse) {
  const varsel = lesVarsel(hendelse.data)
  await self.registration.showNotification(TITTEL, {
    body: TEKST,
    tag: 'ousfar',
    renotify: true,
    icon: ikon,
    badge: ikon,
    data: { sti: varsel.sti },
  })
}

self.addEventListener('push', (hendelse) => hendelse.waitUntil(vis(hendelse)))

/** Åpner adressen i appen: i et vindu med appen som alt er åpent, ellers i et nytt. */
async function apne(sti) {
  const trygg = del(sti)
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
