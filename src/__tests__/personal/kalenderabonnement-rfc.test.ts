/**
 * Kalenderabonnementets fil (`src/personal/abonnement/ics.ts`) mot RFC 5545,
 * lest med leseren fra den uavhengige kvalitetsrevisjonen (#1072, A2V; ikke
 * koden som skriver fila). `validerIcs` gir en liste med brudd; en tom liste er
 * en gyldig fil. De tre avvikene revisjonen fant (A2V-09, A2V-10 og A2V-11), er
 * rettet i #1114, og prøvene for dem holder dem rettet.
 *
 * Bare oppdiktede hendelser.
 */
import { describe, expect, it } from 'vitest'
import { lagIcs, sekvens, type Kalenderhendelse } from '../../personal/abonnement/ics'
import { provekalender } from '../../personal/abonnement/provekalender'
import { validerIcs, lesIcs } from './kalenderabonnement-icsleser'

const OSLO = 'Europe/Oslo'
const h = (x: Partial<Kalenderhendelse> = {}): Kalenderhendelse => ({ uid: 'a@nanomol.no', tittel: 'Hjemmekontor', fra: '2027-01-11', til: '2027-01-11', ...x })
const ics = (hendelser: Kalenderhendelse[], tidssone = OSLO, navn = 'Nanomol – Fagmiljø R') => lagIcs({ navn, tidssone, hendelser })

describe('RFC 5545: formen', () => {
  it('prøvekalenderen er gyldig hver dag gjennom et år (også rundt sommertid, årsskiftet og 29.2.2028)', () => {
    const start = Date.UTC(2027, 5, 1, 9, 0)
    for (let i = 0; i < 400; i++) {
      const t = new Date(start + i * 86400000)
      const fil = lagIcs(provekalender(t, 'https://nanomol.test'))
      expect(validerIcs(fil), t.toISOString()).toEqual([])
    }
  })

  it('heldags over flere dager har eksklusiv slutt, også over årsskiftet og 29.2.2028', () => {
    const fil = ics([
      h({ uid: 'p1', tittel: 'Ferie', fra: '2027-12-27', til: '2028-01-02' }),
      h({ uid: 'p2', tittel: 'Ferie', fra: '2028-02-28', til: '2028-02-29' }),
      h({ uid: 'p3', tittel: 'Ferie', fra: '2028-02-29', til: '2028-03-01' }),
    ])
    expect(validerIcs(fil)).toEqual([])
    const e = lesIcs(fil).hendelser
    expect(e.map((x) => [x.verdi('DTSTART'), x.verdi('DTEND')])).toEqual([
      ['20271227', '20280103'],
      ['20280228', '20280301'],
      ['20280229', '20280302'],
    ])
  })

  it('titler med tegn som må maskeres, linjeskift, kontrolltegn, emoji og lange norske ord gir gyldige linjer på høyst 75 oktetter', () => {
    const titler = [
      'Møte; rom 2, bygg A\\B',
      'Linje 1\nLinje 2\r\nLinje 3',
      'BEGIN:VEVENT\r\nSUMMARY:innsmuglet',
      'æøå'.repeat(40),
      '👩‍⚕️'.repeat(30),
      'a'.repeat(74) + 'ø',
      'a'.repeat(66) + 'ø' + 'b'.repeat(80),
      '"sitat" : kolon = likhet',
      '\u0000\u0007 tab\there \u2028 slutt',
    ]
    const fil = ics(titler.map((tittel, i) => h({ uid: `t${i}`, tittel })))
    expect(validerIcs(fil)).toEqual([])
    const lest = lesIcs(fil).hendelser.map((x) => x.tekst('SUMMARY'))
    expect(lest[0]).toBe('Møte; rom 2, bygg A\\B')
    expect(lest[1]).toBe('Linje 1 Linje 2 Linje 3')
    // Ingen tittel kan lage en ny hendelse eller egenskap.
    expect(lesIcs(fil).hendelser).toHaveLength(titler.length)
    expect(lest[2]).toBe('BEGIN:VEVENT SUMMARY:innsmuglet')
    expect(lest[3]).toBe('æøå'.repeat(40))
    expect(lest[4]).toBe('👩‍⚕️'.repeat(30))
  })

  it('klokkeslett på hver side av sommertid og vintertid er riktige UTC-tider (fasit regnet for hånd)', () => {
    const fil = ics([
      h({ uid: 'v', fra: '2027-03-27', til: '2027-03-27', tid: { start: 480, slutt: 960 } }), // vintertid, UTC+1
      h({ uid: 's', fra: '2027-03-29', til: '2027-03-29', tid: { start: 480, slutt: 960 } }), // sommertid, UTC+2
      h({ uid: 'h', fra: '2027-10-31', til: '2027-10-31', tid: { start: 60, slutt: 240 } }), // 01.00 sommertid til 04.00 vintertid
      h({ uid: 'k', fra: '2027-12-31', til: '2027-12-31', tid: { start: 960, slutt: 1440 } }), // til midnatt nyttårsaften
    ])
    expect(validerIcs(fil)).toEqual([])
    const e = Object.fromEntries(lesIcs(fil).hendelser.map((x) => [x.verdi('UID'), [x.verdi('DTSTART'), x.verdi('DTEND')]]))
    expect(e.v).toEqual(['20270327T070000Z', '20270327T150000Z'])
    expect(e.s).toEqual(['20270329T060000Z', '20270329T140000Z'])
    expect(e.h).toEqual(['20271030T230000Z', '20271031T030000Z'])
    expect(e.k).toEqual(['20271231T150000Z', '20271231T230000Z'])
  })

  it('samme innhold gir samme fil, uansett rekkefølgen hendelsene kommer i', () => {
    const a = [h({ uid: 'x', fra: '2027-02-01', til: '2027-02-01' }), h({ uid: 'y', fra: '2027-01-15', til: '2027-01-15' }), h({ uid: 'b', fra: '2027-02-01', til: '2027-02-01' })]
    expect(ics(a)).toBe(ics([...a].reverse()))
  })

  it('SEQUENCE øker med endringstidspunktet og er et heltall innenfor grensen', () => {
    const fil = ics([h({ uid: 'a', endret: '2026-12-20T10:00:00+01:00' }), h({ uid: 'b', endret: '2026-12-20T10:01:00+01:00' }), h({ uid: 'c', endret: '2099-12-31T23:59:59Z' })])
    expect(validerIcs(fil)).toEqual([])
    const s = lesIcs(fil).hendelser.map((x) => Number(x.verdi('SEQUENCE')))
    // Sekunder siden 2026 (#1114): ett minutt er 60, og tallet stopper på det største et heltall kan ha (fra 2094).
    expect(s[1]! - s[0]!).toBe(60)
    expect(s[2]!).toBe(2 ** 31 - 1)
  })
})

describe('A2V-09: klokkeslett i timen som hoppes over om våren', () => {
  it('en hendelse kl. 02.00–03.00 natten klokka stilles frem, begynner kl. 03.00 og beholder lengden (DTEND er senere enn DTSTART, §3.6.1)', () => {
    const fil = ics([h({ uid: 'natt', fra: '2027-03-28', til: '2027-03-28', tid: { start: 120, slutt: 180 } })])
    expect(validerIcs(fil)).toEqual([])
    const e = lesIcs(fil).hendelser[0]!
    // 03.00 sommertid er 01.00 UTC; én time senere er 02.00 UTC.
    expect([e.verdi('DTSTART'), e.verdi('DTEND')]).toEqual(['20270328T010000Z', '20270328T020000Z'])
  })

  it('en hendelse som begynner i den timen og slutter etter den, slutter der den skulle', () => {
    const fil = ics([
      h({ uid: 'halv', fra: '2027-03-28', til: '2027-03-28', tid: { start: 150, slutt: 210 } }), // 02.30–03.30
      h({ uid: 'lang', fra: '2027-03-28', til: '2027-03-28', tid: { start: 120, slutt: 480 } }), // 02.00–08.00
    ])
    expect(validerIcs(fil)).toEqual([])
    const e = Object.fromEntries(lesIcs(fil).hendelser.map((x) => [x.verdi('UID'), [x.verdi('DTSTART'), x.verdi('DTEND')]]))
    // 02.30 finnes ikke og flyttes en time fram, til 03.30, som også er slutten: hendelsen beholder da timen sin.
    expect(e.halv).toEqual(['20270328T013000Z', '20270328T023000Z'])
    expect(e.lang).toEqual(['20270328T010000Z', '20270328T060000Z'])
  })
})

describe('A2V-10: to endringer i samme minutt', () => {
  it('gir hver sin SEQUENCE, så en app som bare oppdaterer når versjonen øker, tar med den siste', () => {
    const fil = ics([h({ uid: 'a', endret: '2026-12-20T10:00:05+01:00' }), h({ uid: 'b', endret: '2026-12-20T10:00:55+01:00' })])
    expect(validerIcs(fil)).toEqual([])
    const [a, b] = lesIcs(fil).hendelser.map((x) => Number(x.verdi('SEQUENCE')))
    expect(b! - a!).toBe(50)
  })

  it('versjonen er høyere enn den var med minutter, for samme tidspunkt, så ingen app ser den gå bakover', () => {
    const endret = new Date('2026-12-20T10:00:05+01:00')
    const minutter = Math.floor((endret.getTime() - Date.UTC(2026, 0, 1)) / 60000)
    expect(sekvens(endret)).toBeGreaterThan(minutter)
    expect(sekvens(new Date('2025-06-01T00:00:00Z'))).toBe(0)
  })
})

describe('A2V-11: tom kalender', () => {
  it('uten hendelser har fila én komponent (§3.4 krever minst én): en tidssone for UTC som ingenting viser til', () => {
    const fil = ics([])
    expect(validerIcs(fil)).toEqual([])
    expect(fil).toContain('BEGIN:VTIMEZONE\r\nTZID:UTC\r\n')
    const lest = lesIcs(fil)
    expect(lest.hendelser).toHaveLength(0)
    expect(lest.tidssoner.map((t) => [t.verdi('TZID'), t.under.map((r) => r.type)])).toEqual([['UTC', ['STANDARD']]])
    // Med hendelser står den ikke: klokkeslettene er i UTC, og appene trenger ingen tidssone.
    expect(ics([h()])).not.toContain('VTIMEZONE')
    // En kalender med bare ugyldige hendelser er også tom.
    expect(validerIcs(ics([h({ tittel: ' ' })]))).toEqual([])
  })
})
