/**
 * En enkel, uavhengig leser og kontroll av iCalendar (RFC 5545), skrevet for
 * revisjonen av kalenderabonnementet (#1072, A2V). Den deler ingen kode med
 * `src/personal/abonnement/ics.ts`. I #1114 lærte den tidssonekomponenten
 * (`VTIMEZONE` med `STANDARD`/`DAYLIGHT`), som en tom kalender består av.
 *
 * Kontrollerer det abonnementet bruker: linjeslutt (CRLF), linjelengde (75
 * oktetter), bretting uten å dele et UTF-8-tegn, formen på innholdslinjene,
 * BEGIN/END, påkrevde og høyst-én-egenskaper i VCALENDAR og VEVENT,
 * verdiformatene DATE, DATE-TIME (UTC), INTEGER, DURATION og TEXT (maskering),
 * at DTEND er senere enn DTSTART og av samme type, at UID er unik i fila, og
 * at en tidssone har navn og minst én regel med start og forskyvning.
 */

export interface Egenskap {
  navn: string
  parametre: Record<string, string>
  /** Råverdien etter kolon (fortsatt maskert). */
  verdi: string
}

export interface Komponent {
  type: string
  egenskaper: Egenskap[]
  /** Komponentene inni denne (reglene i en tidssone). */
  under: Komponent[]
  /** Råverdien til den første egenskapen med navnet, eller `undefined`. */
  verdi: (navn: string) => string | undefined
  /** TEXT-verdien avmaskert. */
  tekst: (navn: string) => string | undefined
}

export interface Lest {
  kalender: Komponent
  hendelser: Komponent[]
  tidssoner: Komponent[]
  brudd: string[]
}

const dekoder = new TextDecoder('utf-8', { fatal: true })
const koder = new TextEncoder()

function avmasker(v: string): string {
  return v.replace(/\\([\\;,nN])/g, (_m, t: string) => (t === 'n' || t === 'N' ? '\n' : t))
}

function komponent(type: string): Komponent {
  const egenskaper: Egenskap[] = []
  const verdi = (navn: string) => egenskaper.find((e) => e.navn === navn)?.verdi
  return { type, egenskaper, under: [], verdi, tekst: (navn) => (verdi(navn) === undefined ? undefined : avmasker(verdi(navn)!)) }
}

const NAVN = /^[A-Za-z0-9-]+$/
const TIDSSONEREGLER = ['STANDARD', 'DAYLIGHT']
const DATO = /^\d{8}$/
const DATOTID_UTC = /^\d{8}T\d{6}Z$/

function gyldigDato(v: string): boolean {
  if (!DATO.test(v)) return false
  const [y, m, d] = [Number(v.slice(0, 4)), Number(v.slice(4, 6)), Number(v.slice(6, 8))]
  const t = new Date(Date.UTC(y, m - 1, d))
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d
}

function gyldigDatotid(v: string): boolean {
  if (!DATOTID_UTC.test(v) || !gyldigDato(v.slice(0, 8))) return false
  const [h, mi, s] = [Number(v.slice(9, 11)), Number(v.slice(11, 13)), Number(v.slice(13, 15))]
  return h < 24 && mi < 60 && s <= 60
}

/** Feil i en TEXT-verdi: et tegn som skulle vært maskert, eller en ukjent maskering. */
function tekstfeil(v: string): string | null {
  for (let i = 0; i < v.length; i++) {
    const t = v[i]!
    if (t === '\\') {
      const neste = v[i + 1]
      if (neste === undefined || !'\\;,nN'.includes(neste)) return `ukjent maskering «\\${neste ?? ''}»`
      i++
    } else if (t === ';' || t === ',') return `umaskert «${t}»`
    else if (t.charCodeAt(0) < 0x20 && t !== '\t') return 'kontrolltegn'
    else if (t.charCodeAt(0) === 0x7f) return 'kontrolltegn (DEL)'
  }
  return null
}

/** Leser fila og samler bruddene på formen. */
export function lesIcs(fil: string): Lest {
  const brudd: string[] = []
  const byte = koder.encode(fil)
  // 1. Linjeslutt: bare CRLF, og fila slutter med CRLF.
  for (let i = 0; i < byte.length; i++) {
    if (byte[i] === 0x0a && byte[i - 1] !== 0x0d) brudd.push(`LF uten CR ved byte ${i}`)
    if (byte[i] === 0x0d && byte[i + 1] !== 0x0a) brudd.push(`CR uten LF ved byte ${i}`)
  }
  if (!fil.endsWith('\r\n')) brudd.push('Fila slutter ikke med CRLF')
  // 2. Fysiske linjer: høyst 75 oktetter, og hver er gyldig UTF-8 for seg (ingen delte tegn).
  const fysiske: Uint8Array[] = []
  let start = 0
  for (let i = 0; i < byte.length - 1; i++) {
    if (byte[i] === 0x0d && byte[i + 1] === 0x0a) {
      fysiske.push(byte.subarray(start, i))
      start = i + 2
    }
  }
  const logiske: string[] = []
  fysiske.forEach((l, n) => {
    if (l.length > 75) brudd.push(`Linje ${n + 1} har ${l.length} oktetter (høyst 75)`)
    let tekst: string
    try {
      tekst = dekoder.decode(l)
    } catch {
      brudd.push(`Linje ${n + 1} deler et UTF-8-tegn`)
      tekst = new TextDecoder().decode(l)
    }
    if (l[0] === 0x20 || l[0] === 0x09) {
      if (!logiske.length) brudd.push('Fila begynner med en fortsettelseslinje')
      else logiske[logiske.length - 1] += tekst.slice(1)
    } else logiske.push(tekst)
  })
  // 3. Innholdslinjene og komponentene.
  const rot = komponent('ROT')
  const stabel: Komponent[] = [rot]
  const kalendere: Komponent[] = []
  const hendelser: Komponent[] = []
  const tidssoner: Komponent[] = []
  for (const linje of logiske) {
    if (linje === '') {
      brudd.push('Tom linje')
      continue
    }
    // name *(";" param) ":" value – parametrene kan ha kolon i anførselstegn; abonnementet bruker ingen slike.
    const m = /^([^;:]+)((?:;[^;:=]+=(?:"[^"]*"|[^;:"]*))*):(.*)$/s.exec(linje)
    if (!m) {
      brudd.push(`Ikke en innholdslinje: «${linje.slice(0, 40)}»`)
      continue
    }
    const navn = m[1]!
    if (!NAVN.test(navn)) brudd.push(`Ugyldig egenskapsnavn: «${navn}»`)
    const parametre: Record<string, string> = {}
    for (const p of m[2]!.split(';').filter(Boolean)) {
      const i = p.indexOf('=')
      parametre[p.slice(0, i).toUpperCase()] = p.slice(i + 1)
    }
    const verdi = m[3]!
    const her = stabel[stabel.length - 1]!
    if (navn === 'BEGIN') {
      const k = komponent(verdi)
      stabel.push(k)
      if (verdi === 'VCALENDAR') kalendere.push(k)
      else if (verdi === 'VEVENT') {
        if (her.type !== 'VCALENDAR') brudd.push('VEVENT utenfor VCALENDAR')
        hendelser.push(k)
      } else if (verdi === 'VTIMEZONE') {
        if (her.type !== 'VCALENDAR') brudd.push('VTIMEZONE utenfor VCALENDAR')
        tidssoner.push(k)
      } else if (TIDSSONEREGLER.includes(verdi)) {
        if (her.type !== 'VTIMEZONE') brudd.push(`${verdi} utenfor VTIMEZONE`)
        her.under.push(k)
      } else brudd.push(`Uventet komponent: ${verdi}`)
    } else if (navn === 'END') {
      if (her.type !== verdi) brudd.push(`END:${verdi} lukker ${her.type}`)
      else stabel.pop()
    } else her.egenskaper.push({ navn, parametre, verdi })
  }
  if (stabel.length !== 1) brudd.push(`Ulukket komponent: ${stabel[stabel.length - 1]!.type}`)
  if (rot.egenskaper.length) brudd.push('Egenskaper utenfor VCALENDAR')
  if (kalendere.length !== 1) brudd.push(`Fila har ${kalendere.length} VCALENDAR (ventet én)`)
  return { kalender: kalendere[0] ?? komponent('VCALENDAR'), hendelser, tidssoner, brudd }
}

const antall = (k: Komponent, navn: string) => k.egenskaper.filter((e) => e.navn === navn).length

/** Alle bruddene på RFC 5545 i fila; tom liste for en gyldig fil. */
export function validerIcs(fil: string): string[] {
  const { kalender, hendelser, tidssoner, brudd } = lesIcs(fil)
  // VCALENDAR: PRODID og VERSION påkrevd, høyst én av hver; CALSCALE og METHOD høyst én.
  for (const p of ['PRODID', 'VERSION']) if (antall(kalender, p) !== 1) brudd.push(`VCALENDAR har ${antall(kalender, p)} ${p} (skal ha én)`)
  for (const p of ['CALSCALE', 'METHOD', 'NAME', 'REFRESH-INTERVAL']) if (antall(kalender, p) > 1) brudd.push(`VCALENDAR har flere ${p}`)
  if (kalender.verdi('VERSION') !== undefined && kalender.verdi('VERSION') !== '2.0') brudd.push('VERSION er ikke 2.0')
  const intervall = kalender.egenskaper.find((e) => e.navn === 'REFRESH-INTERVAL')
  if (intervall && (intervall.parametre.VALUE !== 'DURATION' || !/^P(?:\d+W|(?:\d+D)?(?:T(?:\d+H)?(?:\d+M)?(?:\d+S)?)?)$/.test(intervall.verdi))) brudd.push('REFRESH-INTERVAL er ikke en DURATION')
  for (const p of ['NAME', 'X-WR-CALNAME']) {
    const v = kalender.verdi(p)
    const f = v === undefined ? null : tekstfeil(v)
    if (f) brudd.push(`VCALENDAR ${p}: ${f}`)
  }
  if (!hendelser.length && !tidssoner.length) brudd.push('VCALENDAR har ingen komponenter (RFC 5545 §3.4 krever minst én)')
  // VTIMEZONE (§3.6.5): TZID én gang og minst én regel; hver regel har DTSTART (lokal tid) og begge forskyvningene.
  const navn = new Set<string>()
  for (const t of tidssoner) {
    const tzid = t.verdi('TZID')
    if (antall(t, 'TZID') !== 1) brudd.push(`VTIMEZONE har ${antall(t, 'TZID')} TZID (skal ha én)`)
    else if (navn.has(tzid!)) brudd.push(`VTIMEZONE ${tzid} står flere ganger`)
    else navn.add(tzid!)
    if (!t.under.length) brudd.push(`VTIMEZONE ${tzid ?? ''} har ingen STANDARD eller DAYLIGHT`)
    for (const r of t.under) {
      for (const p of ['DTSTART', 'TZOFFSETFROM', 'TZOFFSETTO']) if (antall(r, p) !== 1) brudd.push(`${r.type} i VTIMEZONE har ${antall(r, p)} ${p} (skal ha én)`)
      if (r.verdi('DTSTART') !== undefined && !/^\d{8}T\d{6}$/.test(r.verdi('DTSTART')!)) brudd.push(`${r.type} i VTIMEZONE: DTSTART er ikke lokal tid`)
      for (const p of ['TZOFFSETFROM', 'TZOFFSETTO']) if (r.verdi(p) !== undefined && !/^[+-]\d{4}(?:\d{2})?$/.test(r.verdi(p)!)) brudd.push(`${r.type} i VTIMEZONE: ${p} er ikke en forskyvning`)
    }
  }

  const uider = new Map<string, number>()
  for (const h of hendelser) {
    const uid = h.verdi('UID') ?? '(uten UID)'
    const merke = `VEVENT ${uid.split('.')[0]!.split('@')[0]}`
    uider.set(uid, (uider.get(uid) ?? 0) + 1)
    for (const p of ['UID', 'DTSTAMP', 'DTSTART']) if (antall(h, p) !== 1) brudd.push(`${merke}: ${antall(h, p)} ${p} (skal ha én)`)
    for (const p of ['DTEND', 'SUMMARY', 'URL', 'LAST-MODIFIED', 'SEQUENCE', 'TRANSP', 'CLASS', 'CREATED', 'DESCRIPTION', 'LOCATION', 'STATUS', 'DURATION'])
      if (antall(h, p) > 1) brudd.push(`${merke}: flere ${p}`)
    if (antall(h, 'DTEND') && antall(h, 'DURATION')) brudd.push(`${merke}: både DTEND og DURATION`)
    for (const p of ['DTSTAMP', 'LAST-MODIFIED', 'CREATED']) {
      const v = h.verdi(p)
      if (v !== undefined && !gyldigDatotid(v)) brudd.push(`${merke}: ${p} er ikke en UTC-tid (${v})`)
    }
    const start = h.egenskaper.find((e) => e.navn === 'DTSTART')
    const slutt = h.egenskaper.find((e) => e.navn === 'DTEND')
    for (const e of [start, slutt]) {
      if (!e) continue
      const heldag = e.parametre.VALUE === 'DATE'
      if (heldag ? !gyldigDato(e.verdi) : !gyldigDatotid(e.verdi)) brudd.push(`${merke}: ${e.navn} har ugyldig verdi (${e.verdi})`)
      if (!heldag && Object.keys(e.parametre).length) brudd.push(`${merke}: ${e.navn} i UTC skal ikke ha parametre`)
    }
    if (start && slutt) {
      if ((start.parametre.VALUE === 'DATE') !== (slutt.parametre.VALUE === 'DATE')) brudd.push(`${merke}: DTSTART og DTEND har ulik verditype`)
      else if (!(slutt.verdi > start.verdi)) brudd.push(`${merke}: DTEND (${slutt.verdi}) er ikke senere enn DTSTART (${start.verdi})`)
    }
    for (const p of ['SUMMARY', 'UID', 'CATEGORIES']) {
      for (const e of h.egenskaper.filter((x) => x.navn === p)) {
        // CATEGORIES er en liste: komma skiller verdiene der.
        const f = tekstfeil(p === 'CATEGORIES' ? e.verdi.replace(/(?<!\\),/g, '') : e.verdi)
        if (f) brudd.push(`${merke}: ${p}: ${f}`)
      }
    }
    const sekvens = h.verdi('SEQUENCE')
    if (sekvens !== undefined && (!/^\d+$/.test(sekvens) || Number(sekvens) > 2147483647)) brudd.push(`${merke}: SEQUENCE er ikke et heltall innenfor grensen (${sekvens})`)
    const transp = h.verdi('TRANSP')
    if (transp !== undefined && transp !== 'OPAQUE' && transp !== 'TRANSPARENT') brudd.push(`${merke}: TRANSP har ukjent verdi`)
    const url = h.verdi('URL')
    if (url !== undefined && !/^[a-z][a-z0-9+.-]*:[^\s]+$/i.test(url)) brudd.push(`${merke}: URL er ikke en URI`)
    for (const forbudt of ['VALARM', 'ATTENDEE', 'ORGANIZER', 'DESCRIPTION']) if (antall(h, forbudt)) brudd.push(`${merke}: har ${forbudt}, som abonnementet aldri skal ha`)
  }
  for (const [uid, n] of uider) if (n > 1) brudd.push(`UID står ${n} ganger: ${uid.split('.')[0]}`)
  return brudd
}
