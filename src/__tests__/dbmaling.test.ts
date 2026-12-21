import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  beregningsstorrelse,
  faser,
  fraMetrikker,
  FASTE_FUNKSJONER,
  funksjonstabell,
  FUNKSJONSVINDU_DOGN,
  lesHistorikk,
  skrivHistorikk,
  slaSammen,
  lesMetrikker,
  perioder,
  rapport,
  ROLIG_KALL_PER_TIME,
  type Maling,
} from '../drift/dbmaling'

const PROMETHEUS = `# HELP node_vmstat_pswpin x
node_boot_time_seconds{service_type="db"} 1.7938e+09
node_memory_MemTotal_bytes{service_type="db"} 4.52907008e+08
node_memory_MemAvailable_bytes{service_type="db"} 1.46e+08
node_memory_SwapTotal_bytes{service_type="db"} 1.0e+09
node_memory_SwapFree_bytes{service_type="db"} 6.0e+08
node_vmstat_pswpin{service_type="db"} 1000
node_vmstat_pswpout{service_type="db"} 2000
node_vmstat_pgmajfault{service_type="db"} 300
node_disk_reads_completed_total{device="nvme0n1"} 100
node_disk_reads_completed_total{device="nvme1n1"} 50
node_disk_reads_completed_total{device="loop0"} 99999
node_disk_writes_completed_total{device="nvme0n1"} 10
node_disk_writes_completed_total{device="nvme1n1"} 5
node_disk_read_bytes_total{device="nvme0n1"} 2e6
node_disk_written_bytes_total{device="nvme0n1"} 1e6
pg_stat_database_temp_bytes_total{server="localhost:5432"} 5e7
pg_stat_database_temp_files_total{server="localhost:5432"} 7
`

/** En syntetisk måling; tellerne og trafikken overstyres per test. */
function maling(tid: string, over: Omit<Partial<Maling>, 'teller'> & { teller?: Partial<Maling['teller']> } = {}): Maling {
  const { teller, ...rest } = over
  return {
    versjon: 1,
    tid,
    oppstart: '2026-11-05T09:38:00.000Z',
    kapasitet: { beregning: 'nano', minneMB: 453 },
    sistMigrering: '20261103093000',
    databaseMB: 534,
    minne: { ledigMB: 100, swapBruktMB: 500 },
    teller: { swapInnSider: 0, swapUtSider: 0, storeSidefeil: 0, diskOperasjoner: 0, diskMB: 0, tempMB: 0, tempFiler: 0, ...teller },
    statistikkFra: '2026-11-05T09:38:50Z',
    funksjoner: {},
    trafikk: { fra: tid, til: tid, kall: 0, feil5xx: 0, automatisert: 0, tidsavbrudd: 0, rpc: {} },
    ...rest,
  }
}

const trafikk = (kall: number, ekstra: Partial<Maling['trafikk']> = {}): Maling['trafikk'] => ({
  fra: '',
  til: '',
  kall,
  feil5xx: 0,
  automatisert: 0,
  tidsavbrudd: 0,
  rpc: {},
  ...ekstra,
})

describe('maskinens metrikker', () => {
  it('summerer diskene og hopper over loop-disker og kommentarer', () => {
    const m = lesMetrikker(PROMETHEUS)
    expect(m.get('node_disk_reads_completed_total')).toBe(150)
    expect(m.has('# HELP')).toBe(false)
  })

  it('gjør metrikkene om til et øyeblikksbilde', () => {
    const b = fraMetrikker(lesMetrikker(PROMETHEUS))
    expect(b.oppstart).toBe(new Date(1.7938e12).toISOString())
    expect(b.minneMB).toBe(453)
    expect(b.minne).toEqual({ ledigMB: 146, swapBruktMB: 400 })
    expect(b.teller).toEqual({ swapInnSider: 1000, swapUtSider: 2000, storeSidefeil: 300, diskOperasjoner: 165, diskMB: 3, tempMB: 50, tempFiler: 7 })
  })

  it('skiller prosessortiden på arbeid, tatt av andre, vent på disk og ledig, summert over kjernene', () => {
    const cpu = ['idle 900', 'user 50', 'system 20', 'steal 20', 'iowait 10']
      .flatMap((l) => [0, 1].map((kjerne) => `node_cpu_seconds_total{cpu="${kjerne}",mode="${l.split(' ')[0]}"} ${l.split(' ')[1]}`))
      .join('\n')
    expect(fraMetrikker(lesMetrikker(`${PROMETHEUS}${cpu}\n`)).teller).toMatchObject({ cpuArbeidS: 140, cpuStjaletS: 40, cpuDiskventS: 20, cpuLedigS: 1800 })
  })

  it('stopper med en tydelig feil når en metrikk mangler', () => {
    expect(() => fraMetrikker(lesMetrikker('node_load1 0.1'))).toThrow(/node_boot_time_seconds mangler/)
  })
})

describe('kapasiteten', () => {
  it('er nano uten tillegg og ellers navnet på tillegget', () => {
    expect(beregningsstorrelse({ selected_addons: [] })).toBe('nano')
    expect(beregningsstorrelse(null)).toBe('nano')
    expect(beregningsstorrelse({ selected_addons: [{ type: 'custom_domain', variant: { id: 'cd_default' } }, { type: 'compute_instance', variant: { id: 'ci_micro' } }] })).toBe('micro')
  })
})

describe('perioder mellom målingene', () => {
  const a = maling('2026-11-06T12:00:00.000Z', {
    teller: { swapInnSider: 1000, swapUtSider: 1000, storeSidefeil: 100, diskOperasjoner: 10_000, diskMB: 100, tempMB: 10 },
    funksjoner: { les_stoff: { kall: 10, totalMs: 20_000, tempBlokker: 1000 } },
  })
  const b = maling('2026-11-06T15:00:00.000Z', {
    teller: { swapInnSider: 1000 + 10_800, swapUtSider: 1000 + 21_600, storeSidefeil: 100 + 5400, diskOperasjoner: 10_000 + 1_080_000, diskMB: 100 + 1080, tempMB: 10 + 300 },
    funksjoner: { les_stoff: { kall: 30, totalMs: 60_000, tempBlokker: 1000 + 20 * 1500 } },
    trafikk: trafikk(600, { feil5xx: 6, automatisert: 300, tidsavbrudd: 2, rpc: { les_stoff: { kall: 20, feil5xx: 1, p50Ms: 900, p95Ms: 2500 } } }),
  })

  it('regner rater per sekund og time', () => {
    const [p] = perioder([b, a])
    expect(p).toMatchObject({
      fra: a.tid,
      til: b.tid,
      timer: 3,
      rolig: false,
      kallPerTime: 200,
      automatisertAndel: 0.5,
      feilAndel: 0.01,
      tidsavbrudd: 2,
      swapInnPerS: 1,
      swapUtPerS: 2,
      sidefeilPerS: 0.5,
      iops: 100,
      diskMBPerS: 0.1,
      tempMBPerTime: 100,
    })
    // (10 800 + 21 600) sider à 4 kB over 10 800 s.
    expect(p?.swapMBPerS).toBe(0.01)
    // Målingene her er fra før spredning og buffere ble målt: de feltene er tomme.
    const utenNyeTall = { stdavvikMs: null, bufferePerKall: null, kvadratsumMs: null, buffere: null }
    expect(p?.funksjoner.les_stoff).toEqual({ kall: 20, totalMs: 40_000, snittMs: 2000, tempMBPerKall: 12.3, p95Ms: 2500, feilAndel: 0.05, apiKall: 20, feil5xx: 1, ...utenNyeTall })
    expect(p?.funksjoner.les_stoffer).toEqual({ kall: 0, totalMs: 0, snittMs: null, tempMBPerKall: null, p95Ms: null, feilAndel: null, apiKall: 0, feil5xx: 0, ...utenNyeTall })
    expect(p?.tilkoblingerPerTime).toBeNull()
    expect(p?.cpu).toBeNull()
  })

  it('regner spredning og buffere per kall av tellerne, for hver funksjon med kall', () => {
    // To kall i perioden på 100 og 300 ms: snitt 200, standardavvik 100. Kvadratsummen vokser med 100² + 300².
    const for_ = { kall: 5, totalMs: 1000, tempBlokker: 0, minMs: 1, maksMs: 900, kvadratsumMs: 400_000, buffere: 5000 }
    const etter = { kall: 7, totalMs: 1400, tempBlokker: 0, minMs: 1, maksMs: 900, kvadratsumMs: 400_000 + 100 ** 2 + 300 ** 2, buffere: 5000 + 3000 }
    const [p] = perioder([
      { ...a, funksjoner: { uleste_varsler: for_, falt_ut: { ...for_, kall: 50 }, stille: for_ } },
      { ...b, funksjoner: { uleste_varsler: etter, falt_ut: for_, stille: for_ }, trafikk: trafikk(10, { rpc: { bare_feil: { kall: 4, feil5xx: 4, p50Ms: 8000, p95Ms: 8000 } } }) },
    ])
    expect(p?.funksjoner.uleste_varsler).toMatchObject({ kall: 2, totalMs: 400, snittMs: 200, stdavvikMs: 100, bufferePerKall: 1500 })
    // En funksjon som har falt ut av statistikken og kommet inn igjen, har lavere tellere enn sist og telles ikke.
    expect(p?.funksjoner.falt_ut).toBeUndefined()
    expect(p?.funksjoner.stille).toBeUndefined()
    // En funksjon som bare feiler, står ikke i statistikken, men synes i trafikken.
    expect(p?.funksjoner.bare_feil).toMatchObject({ kall: 0, snittMs: null, p95Ms: 8000, feilAndel: 1 })
  })

  it('regner nye tilkoblinger i timen og hva prosessortiden gikk til', () => {
    const cpu = (arbeid: number, stjalet: number, diskvent: number, ledig: number) => ({ cpuArbeidS: arbeid, cpuStjaletS: stjalet, cpuDiskventS: diskvent, cpuLedigS: ledig })
    const [p] = perioder([
      { ...a, teller: { ...a.teller, tilkoblinger: 1000, ...cpu(100, 10, 10, 1000) } },
      { ...b, teller: { ...b.teller, tilkoblinger: 1000 + 1800, ...cpu(100 + 2160, 10 + 1080, 10 + 540, 1000 + 17_820) } },
    ])
    expect(p?.tilkoblingerPerTime).toBe(600)
    // 21 600 prosessorsekunder på tre timer med to kjerner.
    expect(p?.cpu).toEqual({ arbeid: 0.1, stjalet: 0.05, diskvent: 0.025 })
  })

  it('regner kall i timen over trafikkvinduets egen lengde', () => {
    const vindu = trafikk(100, { fra: '2026-11-06T11:50:00.000Z', til: '2026-11-06T12:50:00.000Z' })
    const [p] = perioder([a, maling('2026-11-06T15:00:00.000Z', { teller: b.teller, trafikk: vindu })])
    expect(p?.kallPerTime).toBe(100)
    expect(p?.rolig).toBe(false)
  })

  it('hopper over et par der maskinen har startet på nytt', () => {
    expect(perioder([a, { ...b, oppstart: '2026-11-06T14:00:00.000Z' }])).toEqual([])
  })

  it('bruker ikke funksjonstellerne når statistikken er nullstilt mellom målingene', () => {
    const [p] = perioder([a, { ...b, statistikkFra: '2026-11-06T14:00:00Z' }])
    expect(p?.funksjoner.les_stoff?.kall).toBe(0)
    expect(p?.funksjoner.les_stoff?.snittMs).toBeNull()
    // Svartiden i API-et kommer fra loggene og gjelder fortsatt.
    expect(p?.funksjoner.les_stoff?.p95Ms).toBe(2500)
  })

  it('hopper over en periode der kapasiteten eller migreringen har endret seg', () => {
    expect(perioder([a, { ...b, sistMigrering: '20261107000000' }])).toEqual([])
    expect(perioder([a, { ...b, kapasitet: { beregning: 'micro', minneMB: 1000 } }])).toEqual([])
  })

  it('regner en periode som rolig bare under grensen', () => {
    const start = maling('2026-11-06T00:00:00.000Z')
    const rett = (kall: number) => perioder([start, maling('2026-11-06T01:00:00.000Z', { trafikk: trafikk(kall) })])[0]?.rolig
    expect(rett(ROLIG_KALL_PER_TIME - 1)).toBe(true)
    expect(rett(ROLIG_KALL_PER_TIME)).toBe(false)
  })
})

describe('faser', () => {
  it('skiller kapasitet og migrering og snitter rolig drift for seg', () => {
    const t = (h: number) => `2026-11-06T${String(h).padStart(2, '0')}:00:00.000Z`
    const nano = (h: number, swap: number, kall: number) => maling(t(h), { teller: { swapInnSider: swap, diskOperasjoner: swap }, trafikk: trafikk(kall) })
    const micro = (h: number, swap: number, kall: number) => ({
      ...nano(h, swap, kall),
      oppstart: '2026-11-06T05:00:00.000Z',
      kapasitet: { beregning: 'micro', minneMB: 1000 },
    })
    const liste = [nano(0, 0, 0), nano(1, 3600 * 100, 10), nano(2, 3600 * 300, 1000), micro(6, 0, 0), micro(7, 3600, 10)]
    const [f1, f2] = faser(perioder(liste))
    expect(f1?.fase).toBe('nano · migrering 20261103093000')
    expect(f1?.perioder).toBe(2)
    // Bare den rolige timen (100 sider/s) teller i snittet for rolig drift.
    expect(f1?.rolig?.iops).toBe(100)
    expect(f1?.alle.iops).toBe(150)
    expect(f2?.fase).toBe('micro · migrering 20261103093000')
    expect(f2?.rolig?.iops).toBe(1)
  })
})

describe('andelene i en fase', () => {
  it('regnes av summen av kall, ikke som snitt av periodene', () => {
    const t = (h: number) => `2026-11-06T${String(h).padStart(2, '0')}:00:00.000Z`
    const liste = [
      maling(t(0)),
      maling(t(1), { trafikk: trafikk(1, { automatisert: 1, feil5xx: 1 }) }),
      maling(t(2), { trafikk: trafikk(999) }),
    ]
    const [f] = faser(perioder(liste))
    expect(f?.alle.automatisertAndel).toBe(0.001)
    expect(f?.alle.feilAndel).toBe(0.001)
  })
})

describe('rapporten og historikken', () => {
  it('sier fra når det er for få målinger', () => {
    expect(rapport([maling('2026-11-06T12:00:00.000Z')])).toMatch(/For få målinger/)
  })

  it('viser fasene og de siste periodene', () => {
    const tekst = rapport([maling('2026-11-06T12:00:00.000Z'), maling('2026-11-06T15:00:00.000Z', { trafikk: trafikk(30) })])
    expect(tekst).toMatch(/### Faser/)
    expect(tekst).toMatch(/\| nano · migrering 20261103093000 \|/)
    expect(tekst).toMatch(/11-06 12:00–15:00 \(rolig\)/)
  })

  it('viser funksjonene som har brukt mest tid, med spredning og sammenligning med vinduet før', () => {
    const dag = (n: number) => new Date(Date.parse('2026-12-01T00:00:00.000Z') + n * 86_400_000).toISOString()
    const teller = (kall: number, ms: number) => ({ kall, totalMs: kall * ms, tempBlokker: 0, minMs: 1, maksMs: 7900, kvadratsumMs: kall * ms ** 2, buffere: kall * 100 })
    // Fire målinger: uleste_varsler brukte 300 ms per kall i vinduet før og 20 ms i det siste.
    const liste = [
      maling(dag(0), { funksjoner: { uleste_varsler: teller(0, 0), liten: teller(0, 0) } }),
      maling(dag(FUNKSJONSVINDU_DOGN), { funksjoner: { uleste_varsler: teller(100, 300), liten: teller(0, 0) } }),
      maling(dag(FUNKSJONSVINDU_DOGN + 1), { funksjoner: { uleste_varsler: { ...teller(100, 300), kall: 150, totalMs: 31_000, kvadratsumMs: 100 * 300 ** 2 + 50 * 20 ** 2, buffere: 15_000 }, liten: teller(1, 5) } }),
      maling(dag(2 * FUNKSJONSVINDU_DOGN), {
        funksjoner: { uleste_varsler: { ...teller(100, 300), kall: 200, totalMs: 32_000, kvadratsumMs: 100 * 300 ** 2 + 100 * 20 ** 2, buffere: 20_000 }, liten: teller(1, 5) },
        trafikk: trafikk(60, { rpc: { uleste_varsler: { kall: 60, feil5xx: 3, p50Ms: 200, p95Ms: 900 } } }),
      }),
    ]
    const rader = funksjonstabell(perioder(liste), dag(2 * FUNKSJONSVINDU_DOGN))
    expect(rader.map((r) => r.navn)).toEqual(['uleste_varsler', 'liten'])
    expect(rader[0]).toEqual({
      navn: 'uleste_varsler',
      kall: 100,
      totalS: 2,
      snittMs: 20,
      stdavvikMs: 0,
      bufferePerKall: 100,
      tempMBPerKall: 0,
      p95Ms: 900,
      feilAndel: 0.05,
      for: { kall: 100, snittMs: 300 },
    })
    expect(rader[1]).toMatchObject({ navn: 'liten', kall: 1, snittMs: 5, for: { kall: 0, snittMs: null } })
    // Bare de som har brukt mest tid, vises.
    expect(funksjonstabell(perioder(liste), dag(2 * FUNKSJONSVINDU_DOGN), FUNKSJONSVINDU_DOGN, 1).map((r) => r.navn)).toEqual(['uleste_varsler'])
    // De faste står likevel når de har kall, også de som bare har trafikk i API-et; en fast funksjon uten kall vises ikke.
    const medFaste = liste.map((m, nr) => (nr < 3 ? m : { ...m, funksjoner: { ...m.funksjoner, les_stoffer_utvalg: teller(2, 4) }, trafikk: { ...m.trafikk, rpc: { ...m.trafikk.rpc, les_sideinteraksjoner: { kall: 4, feil5xx: 4, p50Ms: 8000, p95Ms: 8000 } } } }))
    medFaste[2] = { ...medFaste[2]!, funksjoner: { ...medFaste[2]!.funksjoner, les_stoffer_utvalg: teller(0, 0) } }
    expect(FASTE_FUNKSJONER).toEqual(expect.arrayContaining(['les_stoff', 'les_stoffer', 'les_stoffsideversjoner', 'les_stoffer_utvalg', 'les_interaksjoner', 'les_sideinteraksjoner']))
    expect(funksjonstabell(perioder(medFaste), dag(2 * FUNKSJONSVINDU_DOGN), FUNKSJONSVINDU_DOGN, 1).map((r) => [r.navn, r.kall, r.feilAndel])).toEqual([
      ['uleste_varsler', 100, 0.05],
      ['les_stoffer_utvalg', 2, null],
      ['les_sideinteraksjoner', 0, 1],
    ])
    const tekst = rapport(liste)
    expect(tekst).toMatch(/### Funksjoner/)
    expect(tekst).toContain('| uleste_varsler | 100 | 2 | 20 | 0 | 1–7900 | 100 | 0 | 900 ms | 5 % | 300 (100) |')
  })

  it('viser de planlagte jobbene og sier tydelig fra når en kjøring ikke har lyktes', () => {
    const jobb = (feilet: number, feilet30: number) => ({ plan: '*/5 * * * *', aktiv: true, kjoringer: 288, feilet, feilet30, maksS: 1.4, sisteFeil: feilet30 ? '2026-12-17T10:35:00.000378+00:00' : null })
    const med = (jobber: Maling['jobber']) => rapport([maling('2026-12-20T09:00:00.000Z'), maling('2026-12-20T12:00:00.000Z', { jobber })])
    expect(med(undefined)).not.toMatch(/Planlagte jobber/)
    expect(med({ enhetsvarsler: { ...jobb(0, 0), plan: '* * * * *', kjoringer: 1440 } })).toMatch(/Ingen kjøringer har mislyktes de siste 30 døgnene\./)
    const eldre = med({ 'mobilinnlogging-rydd': jobb(0, 2), enhetsvarsler: jobb(0, 0) })
    expect(eldre).toMatch(/Alle kjøringene det siste døgnet lyktes; 2 lyktes ikke de siste 30 døgnene\./)
    expect(eldre).toContain('| mobilinnlogging-rydd | `*/5 * * * *` | 288 | 0 | 2 | 12-17 10:35 | 1.4 s |')
    expect(med({ 'mobilinnlogging-rydd': jobb(3, 5), 'nanomeldinger-rydd': jobb(1, 1) })).toMatch(/\*\*4 kjøringer lyktes ikke det siste døgnet\.\*\*/)
  })

  it('hopper over tomme, ødelagte og ukjente linjer', () => {
    const m = maling('2026-11-06T12:00:00.000Z')
    expect(lesHistorikk(`${JSON.stringify(m)}\n\n{ødelagt\n${JSON.stringify({ versjon: 2 })}\n`)).toEqual([m])
  })

  it('slår sammen historikker med én måling per tidspunkt, sortert, og leser tilbake det som skrives', () => {
    const a = maling('2026-11-06T12:00:00.000Z')
    const b = maling('2026-11-06T15:00:00.000Z')
    const nyereB = { ...b, databaseMB: b.databaseMB + 1 }
    const sammen = slaSammen([b, a], [nyereB])
    expect(sammen).toEqual([a, nyereB])
    expect(lesHistorikk(skrivHistorikk(sammen))).toEqual(sammen)
    expect(skrivHistorikk([])).toBe('')
  })
})

describe('arbeidsflyten', () => {
  const flyt = readFileSync(new URL('../../.github/workflows/db-maling.yml', import.meta.url), 'utf8')

  it('måler hver tredje time og for hånd, bare fra main, og lagrer historikken uten å pushe noe eller vise den', () => {
    expect(flyt).toMatch(/schedule:\n\s+- cron: '50 \*\/3 \* \* \*'\n\s+workflow_dispatch:/)
    expect(flyt).toContain("if: github.ref == 'refs/heads/main'")
    expect(flyt).toContain('permissions: {}')
    expect(flyt).toContain('environment: produksjon')
    // Historikken ligger i databasen: ingen push, så verken CI eller Vercel starter av målingene,
    // og verken artefakt eller sammendrag, som alle kan se i et offentlig repo.
    expect(flyt).not.toMatch(/git (push|commit|clone)|contents: write/)
    expect(flyt).toMatch(/permissions:\n\s+contents: read\n\s+steps:/)
    expect(flyt).not.toMatch(/upload-artifact|download-artifact|gh run download|GITHUB_STEP_SUMMARY|actions: read/)
    expect(flyt).toContain('npm run -s db:maling -- maling')
    expect(flyt).not.toMatch(/SUPABASE_SECRET_KEY|SUPABASE_DB_PASSWORD|db push|apply_migration/)
    for (const linje of flyt.split('\n').filter((l) => /^\s*- uses: /.test(l))) expect(linje, linje).toMatch(/@[0-9a-f]{40} # v/)
    // Uttrykk står bare som verdien til en nøkkel (som `env`), aldri inne i et skript.
    for (const linje of flyt.split('\n').filter((l) => l.includes('${{'))) expect(linje, linje).toMatch(/^\s*(?!run:)[A-Za-z_-]+:\s/)
    // Tilgangstokenet er bare med i steget som måler, etter at avhengighetene er installert.
    expect(flyt.match(/secrets\.SUPABASE_ACCESS_TOKEN/g)).toHaveLength(1)
    expect(flyt.indexOf('secrets.SUPABASE_ACCESS_TOKEN')).toBeGreaterThan(flyt.indexOf('npm ci --ignore-scripts'))
  })
})
