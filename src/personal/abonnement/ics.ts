/**
 * Kalenderabonnementets filformat: iCalendar (RFC 5545), slik Outlook,
 * Google Kalender og Apple Kalender leser det (#993, docs/personal-kalenderabonnement.md).
 *
 * Bare det abonnementet trenger, ingen generell iCalendar-pakke:
 *
 * - hver hendelse er én forekomst med en stabil `UID`; gjentakelser er alt
 *   regnet ut av kalenderen selv, så det finnes ingen `RRULE`, `EXDATE` eller
 *   `RECURRENCE-ID` å tolke ulikt (se dokumentet, «Gjentakelser»);
 * - heldagshendelser har `VALUE=DATE` og eksklusiv sluttdato;
 * - klokkeslett gjøres om til UTC (`…Z`) fra fagmiljøets tidssone, så
 *   overgangen mellom sommer- og vintertid avgjøres her, med plattformens
 *   tidssonedata, og ikke av en `VTIMEZONE` hver app tolker selv; en hendelse
 *   i timen som hoppes over om våren, beholder lengden sin (slutten er alltid
 *   etter starten, RFC 5545 §3.6.1);
 * - en kalender uten hendelser har én komponent likevel (§3.4 krever minst
 *   én): en `VTIMEZONE` for UTC som ingenting viser til;
 * - fritekst renses for kontrolltegn og maskeres (`\\`, `;`, `,`, linjeskift),
 *   så en tittel aldri kan lage nye linjer eller egenskaper;
 * - linjene brettes etter 75 byte uten å dele et tegn, og avsluttes med CRLF;
 * - ingen påminnelser (`VALARM`), deltakere eller beskrivelser.
 *
 * Utdataene avhenger bare av inndataene (ingen klokke), så uendret innhold
 * gir samme fil og samme `ETag`.
 */
import { addDays, isIsoDate } from '@delt/personal/dates'
import type { IsoDate } from '@delt/personal/types'

/** Én hendelse i abonnementet. */
export interface Kalenderhendelse {
  /** Stabil og unik så lenge hendelsen er den samme; brukes som `UID`. */
  uid: string
  tittel: string
  /** Første dag. */
  fra: IsoDate
  /** Siste dag (med), for heldagshendelser over flere dager. */
  til: IsoDate
  /** Klokkeslett i minutter etter midnatt i fagmiljøets tidssone, bare når `fra === til`. */
  tid?: { start: number; slutt: number } | null
  /** Sist endret, når kalenderen vet det; ellers står `DTSTAMP` fast. */
  endret?: string | null
  /** Lenke tilbake til dagen i Nanomol. */
  url?: string | null
  /** Kategorien appene kan farge etter («Vakt», «Status», «Aktivitet»). */
  kategori?: string | null
}

export interface Kalenderinnhold {
  /** Kalendernavnet appene viser (`X-WR-CALNAME`). */
  navn: string
  /** Fagmiljøets tidssone (IANA), som klokkeslettene gjelder i. */
  tidssone: string
  hendelser: readonly Kalenderhendelse[]
}

/** Hvor ofte vi ber appene hente på nytt. De fleste bestemmer selv; dette er et ønske. */
export const ONSKET_INTERVALL = 'PT1H'

/** Brukes for `DTSTAMP` når kalenderen ikke vet når hendelsen ble endret: fast, så filen ikke endres for hver henting. */
const FAST_STEMPEL = '20260101T000000Z'

const PRODUKT = '-//Nanomol//Personalkalender//NO'

const SEKVENS_FRA = Date.UTC(2026, 0, 1)

/**
 * Versjonsnummeret for en hendelse endret `endret`: øker med tiden, 0 før 2026. Sekunder, så to endringer i samme
 * minutt får hvert sitt (#1114); tallet er alltid høyere enn minuttene det var før, og stopper på det største et
 * heltall kan ha i iCalendar (31 bit, fra 2094).
 */
export const sekvens = (endret: Date): number => Math.min(2 ** 31 - 1, Math.max(0, Math.floor((endret.getTime() - SEKVENS_FRA) / 1000)))

/** Komponenten en kalender uten hendelser har (RFC 5545 §3.4): UTC, som ingen hendelse viser til. */
const TOM_KALENDER = ['BEGIN:VTIMEZONE', 'TZID:UTC', 'BEGIN:STANDARD', 'DTSTART:19700101T000000', 'TZOFFSETFROM:+0000', 'TZOFFSETTO:+0000', 'END:STANDARD', 'END:VTIMEZONE']

/** Fjerner kontrolltegn (også linjeskift) og maskerer det iCalendar gir mening i tekst. */
export function icsTekst(verdi: string): string {
  return verdi
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[\\;,]/g, (t) => `\\${t}`)
}

const koder = new TextEncoder()

/** Bretter en linje etter høyst 75 byte, uten å dele et tegn (RFC 5545 §3.1). */
export function brett(linje: string): string {
  const deler: string[] = []
  let del = ''
  let lengde = 0
  for (const tegn of linje) {
    const n = koder.encode(tegn).length
    // Første linje har 75 byte; fortsettelsene har én mindre fordi de starter med et mellomrom.
    if (lengde + n > (deler.length ? 74 : 75)) {
      deler.push(del)
      del = ''
      lengde = 0
    }
    del += tegn
    lengde += n
  }
  deler.push(del)
  return deler.join('\r\n ')
}

const to = (n: number) => String(n).padStart(2, '0')
const kompaktDato = (d: IsoDate) => d.replaceAll('-', '')

/** Tidspunktet som `YYYYMMDDTHHMMSSZ`. */
export function utcStempel(t: Date): string {
  return `${t.getUTCFullYear()}${to(t.getUTCMonth() + 1)}${to(t.getUTCDate())}T${to(t.getUTCHours())}${to(t.getUTCMinutes())}${to(t.getUTCSeconds())}Z`
}

const formater = new Map<string, Intl.DateTimeFormat>()

/** Hvor mange minutter tidssonen ligger foran UTC i øyeblikket `t`. */
function forskyvning(tidssone: string, t: number): number {
  let f = formater.get(tidssone)
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tidssone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' })
    formater.set(tidssone, f)
  }
  const deler = f.formatToParts(new Date(t))
  const del = (type: string) => Number(deler.find((p) => p.type === type)?.value ?? 0)
  const lokal = Date.UTC(del('year'), del('month') - 1, del('day'), del('hour'), del('minute'))
  return Math.round((lokal - Math.floor(t / 60000) * 60000) / 60000)
}

/**
 * Øyeblikket et lokalt klokkeslett i tidssonen svarer til. Et klokkeslett som
 * ikke finnes (i timen som hoppes over om våren), flyttes fram like mye; et
 * som finnes to ganger (om høsten), er det første.
 */
export function lokalTilUtc(dag: IsoDate, minutter: number, tidssone: string): Date {
  const naiv = Date.parse(`${dag}T00:00:00Z`) + minutter * 60000
  // Forskyvningen før og etter en mulig overgang samme døgn.
  const for_ = forskyvning(tidssone, naiv - 14 * 3600000)
  const etter = forskyvning(tidssone, naiv + 14 * 3600000)
  const gyldige = [...new Set([for_, etter])]
    .map((f) => naiv - f * 60000)
    .filter((t) => naiv - forskyvning(tidssone, t) * 60000 === t)
  return new Date(gyldige.length ? Math.min(...gyldige) : naiv - for_ * 60000)
}

/** Om tidssonen er en IANA-sone plattformen kjenner. */
export function gyldigTidssone(tidssone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tidssone })
    return true
  } catch {
    return false
  }
}

/** Én hendelse som linjer, eller ingen når den er ugyldig (feil dato, tom tittel). */
function hendelseslinjer(h: Kalenderhendelse, tidssone: string): string[] {
  const tittel = icsTekst(h.tittel)
  if (!tittel || !h.uid || !isIsoDate(h.fra) || !isIsoDate(h.til) || h.til < h.fra) return []
  const endret = h.endret ? new Date(h.endret) : null
  const stempel = endret && !Number.isNaN(endret.getTime()) ? utcStempel(endret) : FAST_STEMPEL
  const linjer = ['BEGIN:VEVENT', `UID:${icsTekst(h.uid)}`, `DTSTAMP:${stempel}`]
  const tid = h.tid && h.fra === h.til && h.tid.slutt > h.tid.start && h.tid.start >= 0 && h.tid.slutt <= 1440 ? h.tid : null
  if (tid) {
    const start = lokalTilUtc(h.fra, tid.start, tidssone)
    const slutt = lokalTilUtc(h.fra, tid.slutt, tidssone)
    // I timen som hoppes over om våren, flyttes starten fram til slutten: hendelsen beholder da lengden sin fra den nye starten.
    const etter = slutt > start ? slutt : new Date(start.getTime() + (tid.slutt - tid.start) * 60000)
    linjer.push(`DTSTART:${utcStempel(start)}`, `DTEND:${utcStempel(etter)}`)
  } else {
    linjer.push(
      `DTSTART;VALUE=DATE:${kompaktDato(h.fra)}`,
      `DTEND;VALUE=DATE:${kompaktDato(addDays(h.til, 1))}`,
      'X-MICROSOFT-CDO-ALLDAYEVENT:TRUE',
    )
  }
  linjer.push(`SUMMARY:${tittel}`)
  if (h.kategori) linjer.push(`CATEGORIES:${icsTekst(h.kategori)}`)
  if (h.url && /^https:\/\/[^\s"<>\\]+$/.test(h.url)) linjer.push(`URL:${h.url}`)
  // Noen apper (særlig Google) oppdaterer en hendelse med samme UID bare når
  // versjonen øker: `SEQUENCE` følger endringstidspunktet (sekunder siden 2026).
  if (endret && !Number.isNaN(endret.getTime())) linjer.push(`LAST-MODIFIED:${stempel}`, `SEQUENCE:${sekvens(endret)}`)
  // Abonnementet er til orientering: det skal ikke gjøre noen opptatt i møteplanleggingen.
  linjer.push('TRANSP:TRANSPARENT', 'X-MICROSOFT-CDO-BUSYSTATUS:FREE', 'END:VEVENT')
  return linjer
}

/** Hele kalenderfilen, med CRLF og brettede linjer. */
export function lagIcs(k: Kalenderinnhold): string {
  const tidssone = gyldigTidssone(k.tidssone) ? k.tidssone : 'UTC'
  const linjer = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    `PRODID:${PRODUKT}`,
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${icsTekst(k.navn)}`,
    `NAME:${icsTekst(k.navn)}`,
    `X-WR-TIMEZONE:${tidssone}`,
    `REFRESH-INTERVAL;VALUE=DURATION:${ONSKET_INTERVALL}`,
    `X-PUBLISHED-TTL:${ONSKET_INTERVALL}`,
  ]
  const hendelser = [...k.hendelser]
    .sort((a, b) => (a.fra === b.fra ? (a.uid < b.uid ? -1 : a.uid > b.uid ? 1 : 0) : a.fra < b.fra ? -1 : 1))
    .flatMap((h) => hendelseslinjer(h, tidssone))
  linjer.push(...(hendelser.length ? hendelser : TOM_KALENDER), 'END:VCALENDAR')
  return `${linjer.map(brett).join('\r\n')}\r\n`
}
