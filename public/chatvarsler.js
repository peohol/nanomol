/*
 * Tjenestearbeideren for varslene på enheten: om nye chatmeldinger
 * (docs/chatvarsler.md) og for de andre formålene (docs/enhetsvarsler.md).
 * Navnet er fra den gang den bare viste chatvarsler.
 *
 * Den gjør bare to ting: viser et varsel som kommer fra push-tjenesten, og
 * åpner adressen i appen når brukeren trykker på det. Den mellomlagrer ingenting og
 * svarer ikke på noen forespørsler, så appen lastes som før.
 *
 * Varselet sier hva det gjelder («Testo har sendt deg en melding.») og åpner
 * det direkte, men bare når enheten er bundet til mottakeren: kontoen i
 * `informativt.mottaker` er den appen har ført inn som logget inn på enheten
 * (`src/chatvarsler/binding.ts`, i IndexedDB), og bindingen er ikke gått ut.
 * Ellers, og når noe mangler eller ikke har formen, viser det den faste
 * teksten og åpner bare den delen av appen det gjelder (Chat, Kalender), så
 * enheten aldri viser noe fra en konto som ikke er logget inn der
 * (docs/chatvarsler.md, «Hva varselet viser»). Bindingen kontrolleres på
 * nytt når varselet trykkes på.
 * En ny versjon tar over med en gang og fjerner varslene den forrige viste
 * (docs/chatvarsler.md, «Oppdateringen»).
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
/**
 * Det lille merket i statuslinjen og ved appnavnet. Android bruker bare
 * gjennomsiktigheten, så det må være hvitt på gjennomsiktig bunn; ellers blir
 * det en hvit firkant (kilden er `varselmerke.svg`).
 */
const merke = new URL('varselmerke.png', self.registration.scope).href

/**
 * Det varselet viser når enheten ikke er bundet til mottakeren (`FAST_VARSEL`
 * i `_delt/enhetsvarsel.ts`). Tittelen er appnavnet (`_delt/identitet.ts`);
 * en test holder dem like. Merket er en intern nøkkel og har det gamle navnet.
 */
const TITTEL = 'Nanomol'
const TEKST = 'Du har et nytt varsel'
const MERKE = 'ousfar'

/** Grensene for det informative innholdet (`MAKS_TITTEL`, `MAKS_TEKST` og `VARSELMERKE` i `_delt/enhetsvarsel.ts`). */
const MAKS_TITTEL = 80
const MAKS_TEKST = 240
const MERKEFORM = /^[A-Za-z0-9:_.-]{1,120}$/

/** Hvor appen fører inn kontoen enheten er bundet til (`src/chatvarsler/binding.ts`). */
const BINDINGSBASE = 'nanomol-varsler'
const BINDINGSLAGER = 'binding'
const BINDINGSNOKKEL = 'enhet'

/** Hvor lenge den venter på IndexedDB før den regner enheten som ubundet. */
const BINDINGSFRIST_MS = 2000

/**
 * Kontoen enheten er bundet til nå (`{ konto, utloper }`), eller `null` når
 * ingen er det, den er gått ut, eller lageret ikke svarer.
 */
function lesBinding() {
  return new Promise((ferdig) => {
    const tidtaker = setTimeout(() => ferdig(null), BINDINGSFRIST_MS)
    const svar = (verdi) => {
      clearTimeout(tidtaker)
      ferdig(verdi)
    }
    try {
      const apning = self.indexedDB.open(BINDINGSBASE, 1)
      apning.onupgradeneeded = () => apning.result.createObjectStore(BINDINGSLAGER)
      apning.onerror = () => svar(null)
      apning.onsuccess = () => {
        const db = apning.result
        try {
          const les = db.transaction(BINDINGSLAGER, 'readonly').objectStore(BINDINGSLAGER).get(BINDINGSNOKKEL)
          les.onerror = () => svar(null)
          les.onsuccess = () => {
            const b = les.result
            const gyldig =
              b &&
              typeof b.konto === 'string' &&
              b.konto !== '' &&
              (b.utloper === null || (typeof b.utloper === 'number' && b.utloper > Date.now()))
            svar(gyldig ? { konto: b.konto, utloper: b.utloper } : null)
          }
        } catch {
          svar(null)
        } finally {
          db.close()
        }
      }
    } catch {
      svar(null)
    }
  })
}

/** Om enheten er bundet til `mottaker` nå. */
async function bundetTil(mottaker) {
  if (typeof mottaker !== 'string' || mottaker === '') return false
  const binding = await lesBinding()
  return binding !== null && binding.konto === mottaker
}

/** Det informative innholdet, når det har formen; ellers `null`. */
function lesInformativt(v) {
  const i = v && v.informativt
  if (!i || typeof i !== 'object') return null
  const { mottaker, tittel, tekst, sti, merke } = i
  if (typeof mottaker !== 'string' || mottaker === '') return null
  if (typeof tittel !== 'string' || tittel.trim() === '' || tittel.length > MAKS_TITTEL) return null
  if (typeof tekst !== 'string' || tekst.length > MAKS_TEKST) return null
  if (!erSti(sti) || typeof merke !== 'string' || !MERKEFORM.test(merke)) return null
  return { mottaker, tittel, tekst, sti, merke }
}

/**
 * En ny versjon tar over med en gang, også mens faner med appen er åpne, og
 * fjerner varslene en tidligere versjon viste.
 */
async function overta() {
  await self.clients.claim()
  for (const varsel of await self.registration.getNotifications()) varsel.close()
}

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (hendelse) => hendelse.waitUntil(overta()))

/** Delen av appen en adresse hører til (`#/chat/gruppe/…` gir `#/chat`), eller forsiden. */
function del(sti) {
  return erSti(sti) ? `#/${sti.slice(2).split('/')[0]}` : '#/'
}

/**
 * Hva varselet viser: det informative innholdet når enheten er bundet til
 * mottakeren, ellers den faste teksten og bare delen av appen.
 */
async function lesVarsel(data) {
  let v = null
  try {
    v = data && data.json()
  } catch {
    v = null
  }
  const info = lesInformativt(v)
  if (info && (await bundetTil(info.mottaker))) {
    return { tittel: info.tittel, tekst: info.tekst, merke: info.merke, data: { sti: info.sti, mottaker: info.mottaker } }
  }
  return { tittel: TITTEL, tekst: TEKST, merke: MERKE, data: { sti: del(info ? info.sti : v && v.sti) } }
}

async function vis(hendelse) {
  const varsel = await lesVarsel(hendelse.data)
  await self.registration.showNotification(varsel.tittel, {
    body: varsel.tekst,
    tag: varsel.merke,
    renotify: true,
    icon: ikon,
    badge: merke,
    data: varsel.data,
  })
}

self.addEventListener('push', (hendelse) => hendelse.waitUntil(vis(hendelse)))

/**
 * Åpner adressen i appen: i et vindu med appen som alt er åpent, ellers i et
 * nytt. Hele adressen bare når enheten fortsatt er bundet til mottakeren;
 * ellers delen av appen. Appen kontrollerer tilgangen når den åpner den.
 */
async function apne(data) {
  const sti = data && data.sti
  const trygg = erSti(sti) && (await bundetTil(data.mottaker)) ? sti : del(sti)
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
  hendelse.waitUntil(apne(hendelse.notification.data))
})
