/**
 * Varslene om nye chatmeldinger på denne enheten (docs/chatvarsler.md):
 * tjenestearbeideren, tillatelsen i nettleseren og abonnementet hos
 * push-tjenesten, og hvem på enheten det hører til.
 *
 * Valget er per enhet: å slå på her gir varsler bare i denne nettleseren.
 * Abonnementet avsluttes når brukeren slår av eller logger ut, og når en
 * annen konto logger inn i den samme nettleseren.
 *
 * Abonnementet, tjenestearbeideren og eieren i det lokale lageret er felles
 * for alle faner i nettleseren. Derfor går hver operasjon på enheten alene
 * blant alle fanene (Web Locks, `laas`), og hver av dem gjelder bare kontoen
 * som er logget inn når den kjører. Bryteren står på bare når abonnementet
 * hører til kontoen som ser den; det en annen konto har slått på, vises som av.
 * Eieren står sammen med endepunktet den gjelder, så en operasjon for ett
 * abonnement aldri glemmer eieren av et annet. Ingen operasjon holder enheten
 * lenger enn operasjonsfristen; når den går, slippes enheten, og operasjonen
 * endrer ingenting etterpå. Tillatelsen i nettleseren spørres om før enheten
 * holdes. Ved avslag og utlogging avsluttes abonnementet på enheten før noe
 * venter på serveren. Varselet selv viser aldri noe om hva det gjelder
 * (`public/chatvarsler.js`).
 *
 * Nettleseren nås bare gjennom `Enhetsavhengigheter`, så logikken kan prøves
 * uten en ekte nettleser.
 */
import { utenGrunnlag } from '@delt/pushtjenester'
import { AnnenKonto } from '../auth/annenkonto'

/** Hvordan det står til med varslene på enheten. */
export type Varseltilstand =
  /** Nettleseren kan ikke vise varsler fra appen. */
  | 'ustottet'
  /** iPhone og iPad: varsler krever at appen er lagt til på Hjem-skjermen og åpnet derfra. */
  | 'hjemskjerm'
  /** Brukeren har sagt nei til varsler for siden i nettleseren. */
  | 'blokkert'
  | 'av'
  | 'pa'

/** Det tjenestearbeideren sender når et varsel er trykket på (`public/chatvarsler.js`). */
export const APNE_MELDING = 'ousfar-chatvarsel-apne'

/** Fila med tjenestearbeideren, ved siden av `index.html`. */
export const TJENESTEARBEIDER = 'chatvarsler.js'

/** Nøkkelen i det lokale lageret for hvilken konto abonnementet på enheten hører til, med endepunktet (`Eierskap`). */
export const EIERNOKKEL = 'ousfar/chatvarsler/eierskap'

/**
 * Nøkkelen versjonene før runde 8 brukte, med bare kontoen. Den skrives
 * fortsatt sammen med {@link EIERNOKKEL}, så en fane som ennå ikke er lastet
 * på nytt etter oppdateringen, ser den samme eieren, og den leses når
 * {@link EIERNOKKEL} ikke finnes (et abonnement fra før oppdateringen): da
 * gjelder den abonnementet som står, til synkroniseringen har fått det
 * bekreftet hos serveren for kontoen (docs/chatvarsler.md, «Oppdateringen»).
 */
export const TIDLIGERE_EIERNOKKEL = 'ousfar/chatvarsler/eier'

/** Navnet på låsen som lar én operasjon på enheten kjøre om gangen, i alle faner. */
export const LAASNAVN = 'ousfar/chatvarsler/enhet'

/** `Varselserver.lagre`: endepunktet står på en annen konto hos serveren, så abonnementet er ikke lagret for denne. */
export class EndepunktOpptatt extends Error {
  constructor() {
    super('Varsler kan ikke slås på akkurat nå. Prøv igjen.')
    this.name = 'EndepunktOpptatt'
  }
}

const UTEN_LAGER = 'Varsler kan ikke slås på i denne nettleseren, fordi den ikke lagrer valget.'
export const IKKE_AVSLUTTET = 'Nettleseren avsluttet ikke varslene på denne enheten. Prøv igjen, eller slå av varsler for siden i nettleserens innstillinger.'
const SVARER_IKKE = 'Serveren svarte ikke. Prøv igjen.'
const AVBRUTT = 'Operasjonen på enheten tok for lang tid og ble stoppet. Prøv igjen.'
const IKKE_LEST = 'Nettleseren svarte ikke om varslene på denne enheten. Prøv igjen.'
export const IKKE_PROVEVARSEL = 'Prøvevarselet kunne ikke vises. Prøv igjen.'

/**
 * Prøvevarselet (docs/chatvarsler.md, «Tydelige varsler på Android»): vist av
 * appen selv, i den samme varselkanalen som varslene fra serveren, så det kan
 * brukes til å åpne telefonens innstillinger for dem.
 */
export const PROVEVARSEL = {
  tittel: 'Nanomol',
  tekst: 'Prøvevarsel. Hold fingeren på varselet for å velge at varslene skal dukke opp på skjermen.',
  merke: 'nanomol-provevarsel',
} as const

/** Abonnementet slik databasen lagrer det. */
export interface Lagretabonnement {
  endepunkt: string
  p256dh: string
  auth: string
}

/** Kallene mot serveren (`api.ts`). */
export interface Varselserver {
  nokkel: () => Promise<string>
  /**
   * Lagrer abonnementet for `bruker`, bare med hens innlogging (`auth/kontobundet.ts`).
   * Står endepunktet på en annen konto hos serveren, kastes {@link EndepunktOpptatt}.
   */
  lagre: (abonnement: Lagretabonnement, bruker: string) => Promise<void>
  /** Sletter abonnementet for `bruker`, bare med hens innlogging. */
  slett: (endepunkt: string, bruker: string) => Promise<void>
}

export interface Enhetsavhengigheter {
  navigator: Navigator
  vindu: Pick<Window, 'matchMedia' | 'isSecureContext'> & { Notification?: typeof Notification; PushManager?: unknown }
  lager: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null
  server: Varselserver
  /** Kontoen som er logget inn i fanen nå, eller `null`. */
  innlogget: () => Promise<string | null>
  /**
   * Innloggingen som gjelder nå: den samme så lenge den samme innloggingen
   * varer, og en annen etter en ny innlogging, også med den samme kontoen
   * (standard: kontoen).
   */
  innlogging?: () => Promise<string | null>
  /**
   * Kjører `operasjon` alene blant alle faner i nettleseren, i den rekkefølgen
   * de ber om det (`navigator.locks`), eller `null` når nettleseren ikke kan
   * det: da kan varsler ikke slås på.
   */
  laas: (<T>(operasjon: () => Promise<T>) => Promise<T>) | null
  /** Kaller `lytter` når det lokale lageret er endret i en annen fane (`storage`); gir en funksjon som slutter å lytte. */
  vedLagerendring: (lytter: (nokkel: string | null) => void) => () => void
  /** Millisekunder nettleseren får til hvert kall på enheten: å avslutte og å lese abonnementet, og å lese innloggingen (standard 1000). */
  frist?: number
  /** Millisekunder serveren og registreringen av tjenestearbeideren får for hvert kall (standard 8000). */
  serverfrist?: number
  /** Millisekunder en operasjon kan holde enheten før den slippes og stoppes (standard 15000). */
  operasjonsfrist?: number
  /** Adressen tjenestearbeideren hentes fra og gjelder for (mappa `index.html` ligger i). */
  grunnadresse: string
}

/** Hvem abonnementet med `endepunkt` hører til, og når det ble knyttet til hen. */
interface Eierskap {
  konto: string
  endepunkt: string
  kl: number
}

/**
 * Eiernøklene slik denne fanen sist leste eller skrev dem: `uendret` er sant
 * bare når ingen annen fane har skrevet dem siden (heller ikke en med
 * versjonen fra før, som ikke holder låsen). Eieren skrives og glemmes bare
 * da, så en sen opprydding eller bekreftelse aldri skriver over en nyere eier.
 */
interface Eiervakt {
  uendret(): boolean
  /** Godtar nøklene slik de står nå; bare før de leses for en avgjørelse, og etter egne skrivinger. */
  les(): void
}

/** En operasjon som holder enheten: `sjekk` kaster når fristen har gått, så ingenting endres etter det. */
interface Operasjon {
  sjekk(): void
  eiere: Eiervakt
}

/** Et abonnement på enheten som ikke hører til kontoen som spør: endepunktet, eller `null` når nettleseren ikke svarte. */
export interface Uavklart {
  endepunkt: string | null
  /** Nettleseren kan ikke styre varslene fra appen (uten lås eller lager): abonnementet kan høre til hvem som helst. */
  utenStyring: boolean
}

/** Android: telefonen avgjør om et varsel fra nettleseren dukker opp på skjermen. */
export function erAndroid(navigator: Pick<Navigator, 'userAgent'>): boolean {
  return /Android/i.test(navigator.userAgent)
}

/** iPhone og iPad, også iPad som utgir seg for å være en Mac. */
function erIos(navigator: Navigator): boolean {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
}

function base64url(buffer: ArrayBuffer | null): string {
  if (!buffer) return ''
  let binar = ''
  for (const b of new Uint8Array(buffer)) binar += String.fromCharCode(b)
  return btoa(binar).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fraBase64url(kodet: string): Uint8Array<ArrayBuffer> {
  const vanlig = kodet.replace(/-/g, '+').replace(/_/g, '/')
  const binar = atob(vanlig + '='.repeat((4 - (vanlig.length % 4)) % 4))
  return Uint8Array.from(binar, (c) => c.charCodeAt(0))
}

/** Abonnementet i formen databasen lagrer. */
export function tilLagret(abonnement: PushSubscription): Lagretabonnement {
  return {
    endepunkt: abonnement.endpoint,
    p256dh: base64url(abonnement.getKey('p256dh')),
    auth: base64url(abonnement.getKey('auth')),
  }
}

export function lagChatvarsler(avh: Enhetsavhengigheter) {
  const { navigator, vindu, server } = avh
  const omfang = new URL('./', avh.grunnadresse).href
  const frist = avh.frist ?? 1000
  const serverfrist = avh.serverfrist ?? 8000
  const operasjonsfrist = avh.operasjonsfrist ?? 15000

  const lesEierskap = (): Eierskap | null => {
    try {
      const e = JSON.parse(avh.lager?.getItem(EIERNOKKEL) ?? 'null') as Partial<Eierskap> | null
      return e && typeof e.konto === 'string' && typeof e.endepunkt === 'string' ? { konto: e.konto, endepunkt: e.endepunkt, kl: Number(e.kl) || 0 } : null
    } catch {
      return null
    }
  }
  const lesTidligere = (): string | null => {
    try {
      return avh.lager?.getItem(TIDLIGERE_EIERNOKKEL) || null
    } catch {
      return null
    }
  }
  /**
   * Kontoen `abonnement` hører til ifølge lageret, eller `null` når ingen vet
   * det, og om det er bekreftet. Kontoen er den i {@link TIDLIGERE_EIERNOKKEL}:
   * den skriver både denne versjonen og en fane med versjonen fra før, så den
   * er alltid den siste som slo på eller tok over enheten. Bekreftet er den
   * bare når {@link EIERNOKKEL} sier det samme for akkurat dette endepunktet;
   * ellers (et abonnement fra en fane med den forrige versjonen, eller fra før
   * oppdateringen) gjelder den bare til serveren har bekreftet at endepunktet
   * står på kontoen (`synkroniser`), og bare for den kontoen.
   */
  const eierskapAv = (abonnement: PushSubscription): { konto: string | null; bekreftet: boolean } => {
    const konto = lesTidligere()
    const e = lesEierskap()
    return { konto, bekreftet: konto !== null && e?.konto === konto && e.endepunkt === abonnement.endpoint }
  }
  const eierAv = (abonnement: PushSubscription): string | null => eierskapAv(abonnement).konto
  /** Begge eiernøklene som tekst, eller `null` når lageret ikke kan leses. */
  const nokler = (): string | null => {
    try {
      return JSON.stringify([avh.lager?.getItem(EIERNOKKEL) ?? null, avh.lager?.getItem(TIDLIGERE_EIERNOKKEL) ?? null])
    } catch {
      return null
    }
  }
  /**
   * Endringer i eiernøklene fra andre faner: også en som skriver det samme
   * tilbake (av og på igjen i en fane med den forrige versjonen), regnes som
   * en endring.
   */
  let endringer = 0
  const eiervakt = (): Eiervakt => {
    const naa = () => {
      const n = nokler()
      return n === null ? null : `${endringer}:${n}`
    }
    let sist = naa()
    return {
      uendret: () => sist !== null && naa() === sist,
      les: () => void (sist = naa()),
    }
  }
  /**
   * `kl` er når påslaget begynte (en utlogging som begynte etterpå, rører det
   * ikke). Gir `'endret'` uten å skrive noe når en annen fane har endret
   * eieren siden `vakt` leste den (den fanen avgjør, og denne avklarer etter
   * den), og `'uten lager'` når lageret ikke tok imot det: da vet ingen hvem
   * abonnementet hører til.
   */
  const settEier = (konto: string, endepunkt: string, kl: number, vakt: Eiervakt): 'ok' | 'endret' | 'uten lager' => {
    if (!vakt.uendret()) return 'endret'
    try {
      avh.lager?.setItem(EIERNOKKEL, JSON.stringify({ konto, endepunkt, kl }))
      avh.lager?.setItem(TIDLIGERE_EIERNOKKEL, konto)
      vakt.les()
      const e = lesEierskap()
      return e?.konto === konto && e.endepunkt === endepunkt ? 'ok' : 'uten lager'
    } catch {
      return 'uten lager'
    }
  }
  /** Glemmer eieren, bare når ingen annen fane har endret den siden `vakt` leste den. */
  const glemAlt = (vakt: Eiervakt) => {
    if (!vakt.uendret()) return
    try {
      avh.lager?.removeItem(EIERNOKKEL)
      avh.lager?.removeItem(TIDLIGERE_EIERNOKKEL)
    } catch {
      // Står eieren, gjelder den et endepunkt som er borte.
    }
    vakt.les()
  }
  /**
   * Glemmer eieren etter at `endepunkt` er avsluttet: når den står for det
   * endepunktet, eller ikke står for noe som finnes på enheten lenger (en fane
   * med den forrige versjonen kan ha byttet abonnementet uten å endre den).
   * Eieren av et annet abonnement som står, røres ikke, og heller ikke en
   * eier en annen fane har skrevet siden `vakt` leste den (også mens
   * abonnementet ble lest her), eller etter at operasjonen er stoppet.
   */
  const glemEier = async (endepunkt: string, vakt: Eiervakt, op?: Operasjon) => {
    const e = lesEierskap()
    if (e !== null && e.endepunkt !== endepunkt) {
      const naa = await abonnementet().catch(() => undefined)
      if (naa === undefined || naa?.endpoint === e.endepunkt) return
    }
    op?.sjekk()
    glemAlt(vakt)
  }

  /**
   * Uten abonnement på enheten (en avslutning nettleseren ble ferdig med etter
   * fristen) gjelder eieren ingenting: den glemmes, så de andre fanene leser
   * enheten på nytt. Bare under låsen.
   */
  const glemUtenAbonnement = (op: Operasjon) => {
    op.sjekk()
    if (lesEierskap() || lesTidligere()) glemAlt(op.eiere)
  }

  /** Push i nettleseren: nok til å lese og avslutte et abonnement som står, også et fra før oppdateringen. */
  const harPush = () => vindu.isSecureContext && 'serviceWorker' in navigator && vindu.PushManager !== undefined && vindu.Notification !== undefined
  /**
   * Lås og lager: uten dem kan ikke fanene vite hvem abonnementet hører til,
   * eller holde seg unna hverandre. Da kan varsler ikke slås på, og et
   * abonnement som står, hører ikke til noen: det avsluttes, og
   * innloggingssiden og varselinnstillingene sier fra om det til da. Det
   * samme gjelder en nettleser hvis push-tjeneste ikke har et dokumentert
   * grunnlag for overføringen (`utenGrunnlag`, docs/databehandlere.md §2.4).
   */
  const kanStyres = () => avh.laas !== null && avh.lager !== null && !utenGrunnlag(navigator.userAgent)
  const stottes = () => harPush() && kanStyres()

  const FORSENT = Symbol('forsent')
  /** `kall`, eller `FORSENT` når det ikke har svart innen `ms`. */
  const innenFrist = <T>(kall: Promise<T>, ms = frist): Promise<T | typeof FORSENT> => {
    let tidtaker: ReturnType<typeof setTimeout> | undefined
    const forsent = new Promise<typeof FORSENT>((ok) => (tidtaker = setTimeout(() => ok(FORSENT), ms)))
    return Promise.race([kall, forsent]).finally(() => clearTimeout(tidtaker))
  }
  /**
   * `kall` innen `ms`, ellers feilen `melding`. Kallet selv stoppes ikke:
   * kommer svaret senere, brukes det ikke.
   */
  const iTide = async <T>(kall: Promise<T>, melding = SVARER_IKKE, ms = serverfrist): Promise<T> => {
    kall.catch(() => undefined)
    const svar = await innenFrist(kall, ms)
    if (svar === FORSENT) throw new Error(melding)
    return svar
  }

  /** Kontoen som er logget inn nå. */
  const konto = () => iTide(avh.innlogget(), SVARER_IKKE, frist)
  /** Innloggingen som gjelder nå (en annen etter hver ny innlogging), eller `null` når den ikke kan leses. */
  const innlogging = () => iTide((avh.innlogging ?? avh.innlogget)(), SVARER_IKKE, frist).catch(() => null)

  /** Registreringen som gjelder appen, uten å lage en ny. */
  const registrering = async (): Promise<ServiceWorkerRegistration | undefined> =>
    harPush() ? iTide(navigator.serviceWorker.getRegistration(omfang), IKKE_LEST, frist) : undefined

  const abonnementet = async (): Promise<PushSubscription | null> => {
    const reg = await registrering()
    return reg ? iTide(reg.pushManager.getSubscription(), IKKE_LEST, frist) : null
  }

  /** Fjerner varslene som vises fra appen, der nettleseren lar det skje. */
  const lukkVarsler = async () => {
    const reg = await registrering().catch(() => undefined)
    const vist = reg?.getNotifications ? await innenFrist(reg.getNotifications().catch(() => [])) : []
    if (vist !== FORSENT) for (const v of vist) v.close()
  }

  /**
   * Tilstanden for `bruker`: «på» bare når abonnementet på enheten hører til
   * hen. Et abonnement som hører til en annen konto, eller som ingen vet hvem
   * hører til, er av for `bruker` (synkroniseringen ved innlogging avslutter
   * det).
   */
  async function tilstand(bruker: string): Promise<Varseltilstand> {
    if (!stottes()) return erIos(navigator) ? 'hjemskjerm' : 'ustottet'
    if (vindu.Notification!.permission === 'denied') return 'blokkert'
    if (vindu.Notification!.permission !== 'granted') return 'av'
    const abonnement = await abonnementet()
    if (!abonnement) return 'av'
    // Ubekreftet (fra en fane med den forrige versjonen, eller fra før oppdateringen) står det av til synkroniseringen har bekreftet det hos serveren.
    const { konto: eier, bekreftet } = eierskapAv(abonnement)
    return eier === bruker && bekreftet ? 'pa' : 'av'
  }

  /** Om `abonnement` fortsatt er det som står på enheten; `false` også når nettleseren ikke svarer. */
  /**
   * Om `abonnement` fortsatt er det som står på enheten: `'ukjent'` når
   * nettleseren ikke svarer eller avviser avlesningen, som ikke sier at det
   * er byttet.
   */
  const gjelderFortsatt = async (abonnement: PushSubscription): Promise<'ja' | 'nei' | 'ukjent'> => {
    const naa = await abonnementet().catch(() => undefined)
    return naa === undefined ? 'ukjent' : naa?.endpoint === abonnement.endpoint ? 'ja' : 'nei'
  }

  /** Om abonnementet med `endepunkt` fortsatt er på enheten: `null` når nettleseren ikke svarer, som ikke er det samme som borte. */
  const fortsatt = (endepunkt: string): Promise<boolean | null> =>
    abonnementet().then(
      (a) => a?.endpoint === endepunkt,
      () => null,
    )

  /**
   * Avslutter akkurat `abonnement` på enheten, uten å vente på serveren: da
   * tar push-tjenesten ikke imot flere varsler til det, også om raden hos
   * serveren står til slettingen kommer frem. Bare `true` fra nettleseren,
   * eller en avlesning som viser at det er borte, regnes som avsluttet; ellers
   * kastes en feil, og eieren står: enheten kan fortsatt få varsler (med den
   * faste teksten), og bryteren sier det. Tjenestearbeideren avregistreres
   * aldri: en avregistrering som kom frem etter fristen, ville tatt med seg
   * abonnementet til den som slo på etterpå. Eieren glemmes bare for dette
   * endepunktet, og bare når ingen annen fane har endret den imens (uten
   * operasjon, i utloggingen uten lås: siden avslutningen begynte).
   */
  async function avsluttLokalt(abonnement: PushSubscription, op?: Operasjon): Promise<void> {
    op?.sjekk()
    const vakt = op?.eiere ?? eiervakt()
    const endepunkt = abonnement.endpoint
    const avsluttet = await innenFrist(abonnement.unsubscribe().catch(() => false))
    if (avsluttet !== true && (await fortsatt(endepunkt)) !== false) throw new Error(IKKE_AVSLUTTET)
    await glemEier(endepunkt, vakt, op)
  }

  /**
   * Sletter `endepunkt` hos serveren for `bruker`, bare med hens innlogging.
   * Kallet sendes med en gang og ventes på utenfor låsen, så et kall som
   * henger, aldri holder enheten for den neste.
   */
  const slett = (endepunkt: string, bruker: string): Promise<void> => {
    const kall = server.slett(endepunkt, bruker)
    kall.catch(() => undefined)
    return kall
  }

  /** Om `abonnement` hører til `bruker`, eller ingen. */
  const egetEllerIngens = (bruker: string, abonnement: PushSubscription) => {
    const eier = eierAv(abonnement)
    return eier === null || eier === bruker
  }

  /** Kalles når enheten kan være endret: etter hver operasjon her, og når eieren er endret i en annen fane. */
  const lyttere = new Set<() => void>()
  const meld = () => {
    for (const l of [...lyttere]) l()
  }
  avh.vedLagerendring((nokkel) => {
    if (nokkel === EIERNOKKEL || nokkel === TIDLIGERE_EIERNOKKEL || nokkel === null) endringer++
    // En fane med den forrige versjonen skriver bare den gamle nøkkelen og holder ikke låsen: enheten avklares med en gang.
    if (nokkel === TIDLIGERE_EIERNOKKEL || nokkel === null) void avklar()
    if (nokkel === EIERNOKKEL || nokkel === TIDLIGERE_EIERNOKKEL || nokkel === null) meld()
  })

  /** Alene blant alle faner i nettleseren (`laas`), i den rekkefølgen de ber om det. */
  const laast = <T>(operasjon: () => Promise<T>): Promise<T> => (avh.laas ? avh.laas(operasjon) : operasjon())

  /**
   * Én operasjon på enheten om gangen, i rekkefølge og i alle faner:
   * påslag, avslag, synkroniseringen ved innlogging og avslutningen ved
   * utlogging krysser aldri hverandre, så en sen operasjon fra en tidligere
   * konto aldri treffer abonnementet til den som er logget inn nå. Enheten
   * holdes høyst `operasjonsfrist`; da slippes den, og operasjonen stoppes ved
   * neste `sjekk`, før den endrer noe. Uten lås støttes ikke varslene, og
   * operasjonene gjør ingenting.
   */
  const etter = <T>(operasjon: (op: Operasjon) => Promise<T>): Promise<T> =>
    laast(async () => {
      let stoppet = false
      const kjoring = operasjon({
        sjekk: () => {
          if (stoppet) throw new Error(AVBRUTT)
        },
        eiere: eiervakt(),
      })
      kjoring.catch(() => undefined)
      const svar = await innenFrist(kjoring, operasjonsfrist)
      if (svar === FORSENT) {
        stoppet = true
        throw new Error(AVBRUTT)
      }
      return svar
    }).finally(meld)

  /** Et abonnement på enheten som ikke hører til `bruker` (eller noen, når ingen er logget inn, eller nettleseren ikke kan styre varslene). */
  const fremmed = async (bruker: string | null): Promise<PushSubscription | null> => {
    const abonnement = await abonnementet()
    return abonnement && (bruker === null || !kanStyres() || eierAv(abonnement) !== bruker) ? abonnement : null
  }

  /**
   * Abonnementet på enheten for `bruker`, under låsen: et som hører til hen,
   * lagres for hen hos serveren (ved innlogging, ellers når det ikke er
   * bekreftet), og eieren føres inn med endepunktet først når serveren har
   * det for hen. Et som hører til en annen, eller står på en annen konto hos
   * serveren, avsluttes, og varslene som vises, fjernes; det samme når
   * nettleseren ikke kan styre varslene (da slettes det også hos serveren
   * for `bruker`). Når en annen fane har endret eieren (`ved: 'endring'`),
   * avsluttes bare et ubekreftet abonnement som står for en annen konto (en
   * fane med den forrige versjonen har tatt det for en konto som ikke er
   * logget inn lenger), og et ubekreftet for `bruker` bekreftes: et uten eier
   * røres ikke (en slik fane kan være midt i et påslag og har ikke skrevet
   * eieren ennå), og heller ikke et bekreftet (denne fanen kan ennå ikke ha
   * fått med seg en ny innlogging), og tillatelsen i denne fanen telles ikke
   * (en tillatelsesdialog kan stå åpen her mens en annen fane slår på). De
   * avsluttes ved neste innlogging eller påslag.
   *
   * Har en fane med den forrige versjonen tatt et abonnement som var
   * bekreftet for `bruker`, for en annen konto (den har ikke fått med seg at
   * `bruker` har logget inn), er det fortsatt `bruker` sitt: det lagres for
   * hen og bekreftes igjen, og avsluttes bare om serveren har det på en annen
   * konto. Eieren skrives bare når ingen annen fane har endret den siden den
   * ble lest her (heller ikke mens serveren ble spurt); ellers avklares
   * enheten på nytt etter den endringen.
   */
  async function synkroniser(bruker: string, op: Operasjon, ved: 'innlogging' | 'endring'): Promise<void> {
    if ((await konto()) !== bruker) return
    const abonnement = await abonnementet()
    if (!abonnement) return glemUtenAbonnement(op)
    const { konto: lest, bekreftet } = eierskapAv(abonnement)
    const forrige = lesEierskap()
    const tatt = lest !== null && lest !== bruker && forrige?.konto === bruker && forrige.endepunkt === abonnement.endpoint
    const eier = tatt ? bruker : lest
    if (ved === 'endring' && (eier === null || bekreftet || !kanStyres())) return
    if (!kanStyres() || eier !== bruker || (ved === 'innlogging' && vindu.Notification!.permission !== 'granted')) {
      op.sjekk()
      void lukkVarsler()
      if (!kanStyres()) void slett(abonnement.endpoint, bruker)
      return avsluttLokalt(abonnement, op)
    }
    try {
      op.sjekk()
      await iTide(server.lagre(tilLagret(abonnement), bruker))
    } catch (feil) {
      if (feil instanceof EndepunktOpptatt) return avsluttLokalt(abonnement, op)
      throw feil
    }
    op.sjekk()
    if (eierskapAv(abonnement).bekreftet) return
    // En fane med den forrige versjonen har byttet abonnementet mens serveren
    // ble spurt: raden for det gamle slettes, og enheten avklares etter den.
    // Svarer ikke nettleseren, slettes ingenting: eieren føres inn så sant
    // ingen annen fane har endret den imens (vakten).
    if ((await gjelderFortsatt(abonnement)) === 'nei') return void slett(abonnement.endpoint, bruker)
    op.sjekk()
    settEier(bruker, abonnement.endpoint, tatt ? forrige.kl : 0, op.eiere)
  }

  /** Avklarer enheten for den som er logget inn her, når en annen fane har endret eieren. */
  async function avklar(): Promise<void> {
    const bruker = await konto().catch(() => null)
    if (bruker !== null) await etter((op) => synkroniser(bruker, op, 'endring')).catch(() => undefined)
  }

  /** Abonnerer på nytt med nøkkelen. */
  const nytt = (reg: ServiceWorkerRegistration, nokkel: string, op: Operasjon) => {
    op.sjekk()
    return iTide(reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fraBase64url(nokkel) }))
  }

  return {
    tilstand,

    /** Kaller `lytter` når enheten kan være endret (her eller i en annen fane); gir en funksjon som slutter å lytte. */
    lytt: (lytter: () => void): (() => void) => {
      lyttere.add(lytter)
      return () => void lyttere.delete(lytter)
    },

    /**
     * Ber om tillatelse (før enheten holdes: dialogen kan stå så lenge
     * brukeren vil), registrerer tjenestearbeideren, abonnerer og lagrer
     * abonnementet for `bruker`, bare mens hen er logget inn. Det står på
     * først når serveren har det for `bruker`.
     */
    slaPa: async (bruker: string): Promise<Varseltilstand> => {
      if (!stottes()) return tilstand(bruker)
      if ((await konto()) !== bruker) throw new AnnenKonto()
      if (vindu.Notification!.permission !== 'granted' && (await vindu.Notification!.requestPermission()) !== 'granted') return tilstand(bruker)
      const begynt = Date.now()
      return etter(async (op) => {
        // Etter dialogen: kanskje en annen har logget inn imens.
        if ((await konto()) !== bruker) throw new AnnenKonto()
        if (vindu.Notification!.permission !== 'granted') return tilstand(bruker)
        op.sjekk()
        const reg = await iTide(navigator.serviceWorker.register(new URL(TJENESTEARBEIDER, avh.grunnadresse).href, { scope: omfang }))
        await iTide(navigator.serviceWorker.ready)
        const nokkel = await iTide(server.nokkel())
        let abonnement = await iTide(reg.pushManager.getSubscription(), IKKE_LEST, frist)
        // Et abonnement som ikke hører til `bruker` (en annen konto sitt, eller
        // ingen vet hvems), eller som har en annen nøkkel (byttet på serveren),
        // brukes ikke: det avsluttes, og et nytt lages.
        if (abonnement && (eierAv(abonnement) !== bruker || base64url(abonnement.options.applicationServerKey) !== nokkel)) {
          await avsluttLokalt(abonnement, op)
          abonnement = null
        }
        let eget = abonnement ?? (await nytt(reg, nokkel, op))
        try {
          try {
            op.sjekk()
            await iTide(server.lagre(tilLagret(eget), bruker))
          } catch (feil) {
            if (!(feil instanceof EndepunktOpptatt)) throw feil
            // Endepunktet står på en annen konto hos serveren: et nytt endepunkt, én gang.
            await avsluttLokalt(eget, op)
            eget = await nytt(reg, nokkel, op)
            op.sjekk()
            await iTide(server.lagre(tilLagret(eget), bruker))
          }
        } catch (feil) {
          // Uten rad på serveren for `bruker` kommer det ingen varsler; da skal
          // bryteren ikke stå på. En lagring som kommer frem senere, gjelder et
          // endepunkt som er avsluttet: push-tjenesten avviser det, og serveren
          // sletter raden (`borte`). Er operasjonen stoppet, røres ingenting:
          // en ny operasjon kan ha tatt i bruk det samme abonnementet (en
          // nettleser har ett per registrering).
          await avsluttLokalt(eget, op).catch(() => undefined)
          throw feil
        }
        op.sjekk()
        const naa = await konto().catch(() => null)
        const fortsattEget = naa === bruker ? await gjelderFortsatt(eget) : 'ukjent'
        // Stoppet mens innloggingen ble lest: ingen eier, sletting eller avslutning etterpå.
        op.sjekk()
        // En fane med den forrige versjonen har byttet abonnementet imens: raden
        // for dette slettes, og enheten avklares etter den. En avlesning som
        // ikke svarer, sletter ingenting (vakten avgjør, som i synkroniseringen).
        if (fortsattEget === 'nei') {
          void slett(eget.endpoint, bruker)
          return tilstand(bruker)
        }
        // Logget ut, eller en annen inn, mens det ble lagret: det hører ikke
        // til den som er logget inn nå. Uten eier i lageret vet ingen fane hvem
        // det hører til.
        // `'endret'`: en fane med den forrige versjonen har endret eieren imens; den avgjør, og enheten avklares etter den.
        const skrevet = naa === bruker ? settEier(bruker, eget.endpoint, begynt, op.eiere) : null
        const feil = skrevet === null ? new AnnenKonto() : skrevet === 'uten lager' ? new Error(UTEN_LAGER) : null
        if (feil) {
          void slett(eget.endpoint, bruker)
          await avsluttLokalt(eget, op).catch(() => undefined)
          throw feil
        }
        return tilstand(bruker)
      })
    },

    /**
     * Slår av varslene på enheten for `bruker`, bare mens hen er logget inn;
     * et abonnement som hører til en annen, røres ikke. Enheten avsluttes med
     * en gang; slettingen hos serveren ventes på etter at låsen er sluppet,
     * høyst serverfristen. Tilstanden leses på nytt til slutt, for en annen
     * fane kan ha slått på imens.
     */
    slaAv: async (bruker: string): Promise<Varseltilstand> => {
      const slettinger: Promise<void>[] = []
      await etter(async (op) => {
        if ((await konto()) !== bruker) throw new AnnenKonto()
        const abonnement = await abonnementet()
        if (!abonnement) return glemUtenAbonnement(op)
        if (egetEllerIngens(bruker, abonnement)) {
          op.sjekk()
          slettinger.push(slett(abonnement.endpoint, bruker))
          await avsluttLokalt(abonnement, op)
        }
      })
      await Promise.all(slettinger.map((kall) => innenFrist(kall, serverfrist)))
      return tilstand(bruker)
    },

    /**
     * Ved innlogging: et abonnement som hører til `bruker`, lagres på nytt
     * (nettleseren kan ha byttet nøklene); et som hører til en annen, eller
     * som står på en annen konto hos serveren, avsluttes, og varslene som
     * vises fra det, fjernes.
     */
    synk: (bruker: string): Promise<void> => etter((op) => synkroniser(bruker, op, 'innlogging')),

    /**
     * Før utlogging: ingen varsler til enheten etter at `bruker` har logget
     * ut. Varslene som vises, fjernes. Mens hen fortsatt er logget inn, og uten
     * å vente på låsen eller serveren, sendes slettingen hos serveren, og
     * akkurat det abonnementet avsluttes på enheten. Både der og under låsen
     * avsluttes bare et abonnement som ingen eier, eller som `bruker` begynte å
     * slå på før utloggingen begynte (også i en annen fane, ferdig imens):
     * aldri et som er slått på etterpå, heller ikke av den samme kontoen etter
     * en ny innlogging. Har en
     * annen logget inn imens, røres ingenting. Kaster {@link IKKE_AVSLUTTET}
     * når abonnementet ikke kan bekreftes avsluttet.
     */
    vedUtlogging: async (bruker: string): Promise<void> => {
      const start = Date.now()
      void lukkVarsler()
      /** Ingen eier, eller `bruker` fra et påslag som begynte før utloggingen. */
      const fraFor = (abonnement: PushSubscription) => {
        const e = lesEierskap()
        return e?.endepunkt !== abonnement.endpoint || (e.konto === bruker && e.kl <= start)
      }
      const ved = await innlogging()
      /**
       * En annen innlogging enn den utloggingen begynte i, også med den samme
       * kontoen: det den slår på, er nyere enn utloggingen og røres ikke,
       * heller ikke et påslag den ikke har ført inn eieren for ennå.
       */
      const nyInnlogging = async () => {
        const naa = await innlogging()
        return naa !== null && naa !== ved
      }
      const slettinger: Promise<void>[] = []
      const lest = ved !== null && (await konto().catch(() => null)) === bruker ? await abonnementet().catch(() => null) : null
      // Innloggingen leses på nytt etter abonnementet: avlesningen kan ha svart sent, etter en ny innlogging og et påslag i en annen fane.
      const forst = lest && !(await nyInnlogging()) && fraFor(lest) ? lest : null
      let lokalt: Promise<void> = Promise.resolve()
      if (forst) {
        slettinger.push(slett(forst.endpoint, bruker))
        lokalt = avsluttLokalt(forst).finally(meld)
        lokalt.catch(() => undefined)
      }
      await etter(async (op) => {
        await lokalt.catch(() => undefined)
        // Avslutningen uten lås over har glemt eieren selv: nøklene leses på nytt før avgjørelsene her.
        op.eiere.les()
        const naa = await konto()
        if (naa !== null && naa !== bruker) return
        const abonnement = await abonnementet()
        if (!abonnement || !fraFor(abonnement)) return
        op.sjekk()
        // Et annet abonnement enn det over (laget imens): slettes også, mens hen er logget inn.
        if (naa === bruker && abonnement.endpoint !== forst?.endpoint) slettinger.push(slett(abonnement.endpoint, bruker))
        await avsluttLokalt(abonnement, op)
      })
      if (forst && (await fortsatt(forst.endpoint)) !== false) throw new Error(IKKE_AVSLUTTET)
      await Promise.all(slettinger)
    },

    /** Om enheten er en Android-telefon eller -nettbrett (`erAndroid`). */
    android: (): boolean => erAndroid(navigator),

    /**
     * Viser prøvevarselet fra tjenestearbeideren som står. Det har ingen
     * mottaker, så et trykk åpner bare forsiden. Som varslene fra serveren
     * varsler et nytt prøvevarsel på nytt (`renotify`), også når det forrige
     * fortsatt ligger i varsellisten, så det prøver innstillingen brukeren
     * nettopp har endret.
     */
    provevarsel: async (): Promise<void> => {
      const reg = await registrering().catch(() => undefined)
      if (!reg) throw new Error(IKKE_PROVEVARSEL)
      const ikon = new URL('ikon-192.png', omfang).href
      // `renotify` mangler i TypeScripts NotificationOptions, men nettleserne har det.
      const valg: NotificationOptions & { renotify: boolean } = {
        body: PROVEVARSEL.tekst,
        tag: PROVEVARSEL.merke,
        renotify: true,
        icon: ikon,
        badge: ikon,
        data: { sti: '#/' },
      }
      await iTide(reg.showNotification(PROVEVARSEL.tittel, valg), IKKE_PROVEVARSEL)
    },

    /**
     * Et abonnement på enheten som ikke hører til `bruker` (eller noen, når
     * ingen er logget inn): da kan den få varsler (med den faste teksten) som
     * ingen her har slått på. Lest etter operasjonene som venter.
     */
    uavklart: (bruker: string | null): Promise<Uavklart | null> =>
      laast(() =>
        fremmed(bruker).then(
          (a) => (a ? { endepunkt: a.endpoint, utenStyring: !kanStyres() } : null),
          () => ({ endepunkt: null, utenStyring: !kanStyres() }),
        ),
      ),

    /**
     * Avslutter abonnementet `uavklart` viste (`endepunkt`), uten serveren
     * (kontoen det hører til, er ikke logget inn), bare når `bruker` fortsatt
     * er den som er logget inn, og abonnementet fortsatt ikke hører til hen.
     */
    ryddEnheten: (bruker: string | null, endepunkt: string | null): Promise<void> =>
      etter(async (op) => {
        if ((await konto()) !== bruker) return
        const abonnement = await fremmed(bruker)
        if (!abonnement || (endepunkt !== null && abonnement.endpoint !== endepunkt)) return
        await avsluttLokalt(abonnement, op)
      }),
  }
}

export type Chatvarsler = ReturnType<typeof lagChatvarsler>
