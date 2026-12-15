/**
 * Filformatet i kalenderabonnementet (#993, docs/personal-kalenderabonnement.md):
 * iCalendar slik RFC 5545 krever det, med fasiten skrevet for hånd (UTC-tidene
 * for Oslo er regnet ut fra overgangene til og fra sommertid, ikke av koden),
 * og prøvekalenderen og svarene fra endepunktet.
 */
import { describe, expect, it } from 'vitest'
import { behandleKalender, PROVEFIL } from '../../personal/abonnement/endepunkt'
import { brett, icsTekst, lagIcs, lokalTilUtc, utcStempel, type Kalenderhendelse } from '../../personal/abonnement/ics'
import { provekalender } from '../../personal/abonnement/provekalender'

const OSLO = 'Europe/Oslo'
const utc = (dag: string, min: number, sone = OSLO) => utcStempel(lokalTilUtc(dag, min, sone))

/** Linjene slik en app leser dem: brettingen fjernet (RFC 5545 §3.1). */
const utfoldet = (ics: string) => ics.replace(/\r\n[ \t]/g, '').split('\r\n')

function hendelser(ics: string): Record<string, string>[] {
  const ut: Record<string, string>[] = []
  let h: Record<string, string> | null = null
  for (const l of utfoldet(ics)) {
    if (l === 'BEGIN:VEVENT') h = {}
    else if (l === 'END:VEVENT' && h) (ut.push(h), (h = null))
    else if (h) {
      const i = l.indexOf(':')
      h[l.slice(0, i)] = l.slice(i + 1)
    }
  }
  return ut
}

const hendelse = (h: Partial<Kalenderhendelse> = {}): Kalenderhendelse => ({ uid: 'a@nanomol.no', tittel: 'Hjemmekontor', fra: '2027-01-11', til: '2027-01-11', ...h })

describe('tid', () => {
  it('gjør klokkeslett i Oslo om til UTC, også rundt sommertid', () => {
    expect(utc('2027-01-11', 9 * 60)).toBe('20270111T080000Z')
    expect(utc('2027-07-01', 9 * 60)).toBe('20270701T070000Z')
    // Siste søndag i mars 2027 er 28.3.: kl. 02.00 blir 03.00.
    expect(utc('2027-03-27', 8 * 60)).toBe('20270327T070000Z')
    expect(utc('2027-03-28', 8 * 60)).toBe('20270328T060000Z')
    expect(utc('2027-03-28', 60)).toBe('20270328T000000Z')
    // 02.30 finnes ikke den natten; den flyttes en time fram, til 03.30 sommertid.
    expect(utc('2027-03-28', 150)).toBe('20270328T013000Z')
    // Siste søndag i oktober 2027 er 31.10.: 02.30 finnes to ganger; den første gjelder.
    expect(utc('2027-10-31', 150)).toBe('20271031T003000Z')
    expect(utc('2027-10-31', 8 * 60)).toBe('20271031T070000Z')
    // Midnatt ved dagens slutt (24.00) er neste dag 00.00.
    expect(utc('2027-01-11', 1440)).toBe('20270111T230000Z')
  })

  it('følger fagmiljøets tidssone', () => {
    expect(utc('2027-01-11', 9 * 60, 'America/New_York')).toBe('20270111T140000Z')
    expect(utc('2027-01-11', 9 * 60, 'UTC')).toBe('20270111T090000Z')
  })
})

describe('tekst', () => {
  it('maskerer tegnene som har mening i iCalendar', () => {
    expect(icsTekst('a\\b;c,d')).toBe('a\\\\b\\;c\\,d')
  })

  it('kan ikke lage nye linjer eller egenskaper', () => {
    const tittel = 'Ferie\r\nEND:VEVENT\r\nBEGIN:VEVENT\nSUMMARY:Falsk X\u0000Y'
    const ics = lagIcs({ navn: 'K', tidssone: OSLO, hendelser: [hendelse({ tittel })] })
    expect(hendelser(ics)).toHaveLength(1)
    expect(utfoldet(ics).filter((l) => l.startsWith('SUMMARY:'))).toEqual(['SUMMARY:Ferie END:VEVENT BEGIN:VEVENT SUMMARY:Falsk X Y'])
    expect(utfoldet(ics).filter((l) => l === 'BEGIN:VEVENT')).toHaveLength(1)
  })

  it('bretter etter høyst 75 byte uten å dele et tegn, og bruker CRLF', () => {
    const lang = `SUMMARY:${'æøå'.repeat(60)}`
    const brettet = brett(lang)
    for (const l of brettet.split('\r\n')) expect(new TextEncoder().encode(l).length).toBeLessThanOrEqual(75)
    expect(brettet.replace(/\r\n /g, '')).toBe(lang)
    expect(brettet).not.toContain('�')
    const ics = lagIcs({ navn: 'Nanomol – OUS Klinisk farmakologi', tidssone: OSLO, hendelser: [hendelse({ tittel: 'Ø'.repeat(200) })] })
    expect(ics.endsWith('\r\n')).toBe(true)
    expect(ics.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/)
  })
})

describe('hendelsene', () => {
  it('har heldagshendelser med eksklusiv sluttdato, og flere dager som én hendelse', () => {
    const ics = lagIcs({ navn: 'K', tidssone: OSLO, hendelser: [hendelse(), hendelse({ uid: 'b', fra: '2027-12-30', til: '2028-01-02' })] })
    const [en, flere] = hendelser(ics)
    expect(en).toMatchObject({ 'DTSTART;VALUE=DATE': '20270111', 'DTEND;VALUE=DATE': '20270112', 'X-MICROSOFT-CDO-ALLDAYEVENT': 'TRUE' })
    expect(flere).toMatchObject({ 'DTSTART;VALUE=DATE': '20271230', 'DTEND;VALUE=DATE': '20280103' })
  })

  it('har klokkeslett i UTC, og ingen påminnelser, deltakere eller beskrivelser', () => {
    const ics = lagIcs({ navn: 'K', tidssone: OSLO, hendelser: [hendelse({ tid: { start: 8 * 60 + 15, slutt: 9 * 60 } })] })
    expect(hendelser(ics)[0]).toMatchObject({ DTSTART: '20270111T071500Z', DTEND: '20270111T080000Z', TRANSP: 'TRANSPARENT' })
    expect(ics).not.toMatch(/VALARM|ATTENDEE|ORGANIZER|DESCRIPTION|RRULE|VTIMEZONE/)
  })

  it('gir samme fil for samme innhold, uavhengig av rekkefølgen', () => {
    const a = hendelse({ uid: 'a' })
    const b = hendelse({ uid: 'b', fra: '2027-01-10', til: '2027-01-10' })
    expect(lagIcs({ navn: 'K', tidssone: OSLO, hendelser: [a, b] })).toBe(lagIcs({ navn: 'K', tidssone: OSLO, hendelser: [b, a] }))
  })

  it('hopper over ugyldige hendelser og ugyldige lenker', () => {
    const ics = lagIcs({
      navn: 'K',
      tidssone: OSLO,
      hendelser: [hendelse({ tittel: '  ' }), hendelse({ uid: 'b', fra: '2027-01-12', til: '2027-01-11' }), hendelse({ uid: 'c', url: 'javascript:alert(1)' })],
    })
    expect(hendelser(ics)).toHaveLength(1)
    expect(ics).not.toContain('URL:')
  })
})

describe('prøvekalenderen', () => {
  const naa = new Date('2026-12-16T09:14:00Z')
  const k = provekalender(naa, 'https://nanomol.no')
  const ics = lagIcs(k)
  const alle = hendelser(ics)
  const med = (del: string) => alle.find((h) => h.SUMMARY?.includes(del))

  it('har det utprøvingen trenger', () => {
    expect(med('Sist hentet 16.12.')).toMatchObject({ 'DTSTART;VALUE=DATE': '20261216' })
    expect(med('Ferie')).toMatchObject({ 'DTSTART;VALUE=DATE': '20261223', 'DTEND;VALUE=DATE': '20261226' })
    expect(med('Møte kl. 09.00')).toMatchObject({ DTSTART: '20261218T080000Z', DTEND: '20261218T093000Z' })
    expect(med('(vintertid)')).toMatchObject({ DTSTART: '20270326T070000Z' })
    expect(med('(sommertid)')).toMatchObject({ DTSTART: '20270329T060000Z' })
    expect(med('Æ Ø Å')?.SUMMARY).toContain('\\, komma\\, semikolon\\; og \\\\ skråstrek')
    expect(alle.filter((h) => h.SUMMARY === 'Prøve: Fagmøte hver onsdag')).toHaveLength(6)
    expect(med('denne gangen torsdag')?.UID).toMatch(/^prove-fagmote-\d{4}-\d{2}-\d{2}@nanomol\.no$/)
    expect(new Set(alle.map((h) => h.UID)).size).toBe(alle.length)
  })

  it('endrer, flytter og sletter noe fra dag til dag', () => {
    const imorgen = hendelser(lagIcs(provekalender(new Date('2026-12-17T09:14:00Z'), 'https://nanomol.no')))
    const flyttes = (l: Record<string, string>[]) => l.find((h) => h.UID === 'prove-flyttes@nanomol.no')?.['DTSTART;VALUE=DATE']
    expect([flyttes(alle), flyttes(imorgen)]).toEqual(['20261219', '20261220'])
    expect(alle.some((h) => h.UID === 'prove-partall@nanomol.no')).toBe(true)
    expect(imorgen.some((h) => h.UID === 'prove-partall@nanomol.no')).toBe(false)
  })
})

describe('endepunktet', () => {
  const adresse = (fil: string) => `https://nanomol.no/api/kalender/${fil}`

  it('gir prøvekalenderen uten mellomlagring hos andre, og 304 når den er uendret', async () => {
    const naa = () => new Date('2026-12-16T09:14:00Z')
    const svar = await behandleKalender(new Request(adresse(PROVEFIL)), {}, naa)
    expect(svar.status).toBe(200)
    expect(svar.headers.get('content-type')).toBe('text/calendar; charset=utf-8')
    expect(svar.headers.get('cache-control')).toBe('private, no-cache')
    expect(svar.headers.get('vercel-cdn-cache-control')).toBe('no-store')
    const etag = svar.headers.get('etag')!
    expect((await svar.text()).startsWith('BEGIN:VCALENDAR\r\n')).toBe(true)
    const igjen = await behandleKalender(new Request(adresse(PROVEFIL), { headers: { 'if-none-match': `W/${etag}` } }), {}, naa)
    expect(igjen.status).toBe(304)
    expect(await igjen.text()).toBe('')
    const hode = await behandleKalender(new Request(adresse(PROVEFIL), { method: 'HEAD' }), {}, naa)
    expect([hode.status, await hode.text(), hode.headers.get('etag')]).toEqual([200, '', etag])
  })

  it('avviser ukjente kalendere og andre metoder', async () => {
    for (const fil of ['ukjent.ics', 'prove', '..%2Fprove.ics', 'prove.ics.exe']) {
      const svar = await behandleKalender(new Request(adresse(fil)))
      expect(svar.status, fil).toBe(404)
      expect(svar.headers.get('cache-control')).toBe('no-store')
    }
    expect((await behandleKalender(new Request(adresse(PROVEFIL), { method: 'POST' }))).status).toBe(405)
  })
})
