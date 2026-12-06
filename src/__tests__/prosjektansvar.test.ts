/**
 * Prosjektansvaret på oppgavene og PR-ene (`docs/prosjektansvar.md`): kontrollen
 * i `scripts/prosjektansvar.mjs` (prosjekt, ansvarlig systemarkitekt og
 * arbeidsoppgave), arbeidsflytene som kjører den, og at styringsdokumentet,
 * malene og prosjektinstruksene sier det samme.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  KONTROLLFILER,
  KONTROLLNAVN,
  MAKS_RUNDER,
  PROSJEKTETIKETTER,
  REGLER_STI,
  STATUSETIKETTER,
  SYSTEMARKITEKTER,
  arbeidsoppgaver,
  finnEtterligning,
  hentAktivering,
  kontrollerPr,
  lagGithub,
  lesRegler,
  prerForSak,
  prerForSha,
  somSak,
  sperrendeEtiketter,
  synkEtiketter,
  vurderAnsvarlige,
  vurderEtiketter,
  vurderOgMeld,
  vurderPr,
  // @ts-expect-error - skriptet er vanlig JavaScript uten typer.
} from '../../scripts/prosjektansvar.mjs'

type Vurdering = { ok: boolean; overgang: boolean; sperret: string[]; feil: string[]; advarsler: string[]; melding: string }
type Sak = { erPr: boolean; etiketter: string[]; ansvarlige: string[]; opprettetAv?: string; viaApp?: boolean }

const PROSJEKTER = PROSJEKTETIKETTER as Map<string, string>
const ARKITEKTER = SYSTEMARKITEKTER as Map<string, string>
const ETIKETTER = [...PROSJEKTER.keys()]
type Statusetikett = { navn: string; farge: string; beskrivelse: string; sperrer: boolean }
const STATUS = STATUSETIKETTER as Map<string, Statusetikett>
/** Pauseetiketten (docs/prosjektansvar.md §5): den eneste sperrende statusetiketten i dag. */
const PAUSET = 'status:pauset'
const REPO = 'peohol/nanomol'
const les = (sti: string) => readFileSync(new URL(`../../${sti}`, import.meta.url), 'utf8')
const oppramsing = (liste: string[]) => `${liste.slice(0, -1).join(', ')} eller ${liste.at(-1)}`
const vurder = (etiketter: string[]) => vurderEtiketter(etiketter) as { ok: boolean; melding: string; etikett?: string; prosjekt?: string }

/** Kravet om ansvarlig og arbeidsoppgave gjelder fra da; PR-ene under er opprettet senere med mindre annet er sagt. */
const AKTIVERT = '2026-11-20T10:00:00Z'
const ETTER = '2026-11-21T08:00:00Z'
const FOR = '2026-11-19T08:00:00Z'

const pr = (felt: Partial<{ nummer: number; opprettet: string; tekst: string; etiketter: string[]; ansvarlige: string[] }> = {}) => ({
  nummer: 500,
  opprettet: ETTER,
  tekst: '## Sammendrag\n\nNoe.\n\n## Arbeidsoppgave\n\n- Refs #477\n',
  etiketter: ['ansvar:dev', 'Til ChatGPT-kontroll – ikke merge'],
  ansvarlige: ['peohol'],
  ...felt,
})
const sak = (felt: Partial<Sak> = {}): Sak => ({ erPr: false, etiketter: ['ansvar:dev'], ansvarlige: ['peohol'], opprettetAv: 'peohol', viaApp: true, ...felt })
const saker = (liste: Record<number, Sak | null> = { 477: sak() }) => new Map(Object.entries(liste).map(([n, s]) => [Number(n), s]))
const vurderHele = (p = pr(), s = saker(), aktivertKl: string | null = AKTIVERT) => vurderPr({ pr: p, saker: s, aktivertKl, repo: REPO }) as Vurdering

/** En gyldig prosjektoppføring i regelfila. */
const oppforing = (navn: string, felt: Record<string, unknown> = {}) => ({ navn, farge: '1d76db', beskrivelse: `${navn} eier PR-en (docs/prosjektansvar.md)`, ...felt })
const regelfil = (prosjekter: unknown, systemarkitekter: unknown = { peohol: 'Peder' }) => JSON.stringify({ prosjekter, systemarkitekter })
type Regler = { prosjekter: Map<string, string>; etiketter: Map<string, { navn: string; farge: string; beskrivelse: string }>; statusetiketter: Map<string, Statusetikett>; systemarkitekter: Map<string, string> }
const REGELFIL = lesRegler(les(REGLER_STI)) as Regler

describe('reglene i .github/prosjektansvar.json', () => {
  it('kjenner nøyaktig de fire prosjektene', () => {
    expect(Object.fromEntries(PROSJEKTER)).toEqual({
      'ansvar:dev': 'Nanomol Dev',
      'ansvar:fag': 'Nanomol Fag',
      'ansvar:verktoy': 'Nanomol Verktøy',
      'ansvar:personal': 'Nanomol Personal',
    })
  })

  it('er den samme fila kontrollen bruker: reglene skriptet laster, er de som står i fila', () => {
    expect(PROSJEKTER).toEqual(REGELFIL.prosjekter)
    expect(ARKITEKTER).toEqual(REGELFIL.systemarkitekter)
    // Uten egne regler i kallet brukes fila, også for den nye etiketten.
    expect(vurder(['ansvar:personal'])).toMatchObject({ ok: true, etikett: 'ansvar:personal', prosjekt: 'Nanomol Personal' })
  })

  it('har farge og beskrivelse for hver etikett, som GitHub godtar, og ulike farger', () => {
    expect([...REGELFIL.etiketter.keys()]).toEqual(ETIKETTER)
    for (const [etikett, { navn, farge, beskrivelse }] of REGELFIL.etiketter) {
      expect(farge, etikett).toMatch(/^[0-9a-f]{6}$/)
      expect(beskrivelse.length, etikett).toBeLessThanOrEqual(100)
      expect(beskrivelse, etikett).toMatch(new RegExp(`^${navn} eier PR-en`))
    }
    expect(new Set([...REGELFIL.etiketter.values()].map((e) => e.farge)).size).toBe(REGELFIL.etiketter.size)
    // De eksisterende etikettene beholder fargen og beskrivelsen de har i GitHub i dag.
    expect(REGELFIL.etiketter.get('ansvar:dev')).toMatchObject({ farge: '1d76db', beskrivelse: 'Nanomol Dev eier PR-en: appens generelle UI, UX og infrastruktur (docs/prosjektansvar.md)' })
    expect(REGELFIL.etiketter.get('ansvar:fag')).toMatchObject({ farge: '0e8a16' })
    expect(REGELFIL.etiketter.get('ansvar:verktoy')).toMatchObject({ farge: 'd93f0b' })
  })

  it('kjenner systemarkitektene ved GitHub-brukeren, i dag Peder og Max', () => {
    expect(Object.fromEntries(ARKITEKTER)).toEqual({ peohol: 'Peder', hagelien: 'Max' })
  })

  it('avviser en ufullstendig eller feil regelfil', () => {
    const dev = { 'ansvar:dev': oppforing('Nanomol Dev') }
    expect(lesRegler(regelfil(dev)).prosjekter.get('ansvar:dev')).toBe('Nanomol Dev')
    expect(() => lesRegler(JSON.stringify({ prosjekter: dev }))).toThrow(/systemarkitekter/)
    expect(() => lesRegler(regelfil({}))).toThrow(/prosjekter/)
    expect(() => lesRegler(regelfil({ dev: oppforing('Nanomol Dev') }))).toThrow(/ansvar:/)
    // Navn GitHub ikke kan opprette som etikett, godtas ikke heller.
    expect(() => lesRegler(regelfil({ [`ansvar:${'x'.repeat(44)}`]: oppforing('Nanomol X') }))).toThrow(/høyst 50 tegn/)
    expect(lesRegler(regelfil({ [`ansvar:${'x'.repeat(43)}`]: oppforing('Nanomol X') })).prosjekter.size).toBe(1)
    expect(() => lesRegler(regelfil({ 'ansvar:dev ': oppforing('Nanomol Dev') }))).toThrow(/uten mellomrom/)
    expect(() => lesRegler(regelfil(dev, ['peohol']))).toThrow(/systemarkitekter/)
    // Den gamle formen uten farge og beskrivelse, og feil i feltene, godtas ikke.
    expect(() => lesRegler(regelfil({ 'ansvar:dev': 'Nanomol Dev' }))).toThrow(/ugyldig «prosjekter»: ansvar:dev/)
    expect(() => lesRegler(regelfil({ 'ansvar:dev': oppforing(' ') }))).toThrow(/ugyldig «prosjekter»/)
    expect(() => lesRegler(regelfil({ 'ansvar:dev': oppforing('Nanomol Dev', { farge: '#1d76db' }) }))).toThrow(/ugyldig «prosjekter»/)
    expect(() => lesRegler(regelfil({ 'ansvar:dev': oppforing('Nanomol Dev', { farge: '1D76DB' }) }))).toThrow(/ugyldig «prosjekter»/)
    expect(() => lesRegler(regelfil({ 'ansvar:dev': oppforing('Nanomol Dev', { beskrivelse: 'x'.repeat(101) }) }))).toThrow(/ugyldig «prosjekter»/)
    expect(() => lesRegler(regelfil({ 'ansvar:dev': oppforing('Nanomol Dev', { beskrivelse: undefined }) }))).toThrow(/ugyldig «prosjekter»/)
  })
})

describe('statusetikettene i .github/prosjektansvar.json', () => {
  const dev = { 'ansvar:dev': oppforing('Nanomol Dev') }
  const statusfil = (statusetiketter: unknown) => JSON.stringify({ prosjekter: dev, statusetiketter, systemarkitekter: { peohol: 'Peder' } })
  const pause = (felt: Record<string, unknown> = {}) => ({ navn: 'Pauset', farge: 'ededed', beskrivelse: 'På vent (docs/prosjektansvar.md)', sperrer: true, ...felt })

  it('har pauseetiketten, som sperrer, med fargen den alt har i GitHub og en beskrivelse GitHub godtar', () => {
    expect([...STATUS.keys()]).toEqual([PAUSET])
    expect(STATUS).toEqual(REGELFIL.statusetiketter)
    const p = STATUS.get(PAUSET)!
    expect(p).toMatchObject({ navn: 'Pauset', farge: 'ededed', sperrer: true })
    expect(p.beskrivelse.length).toBeLessThanOrEqual(100)
    expect(p.beskrivelse).toContain('docs/prosjektansvar.md')
    // Den er ingen prosjektetikett og kan ikke forveksles med en.
    expect(PROSJEKTER.has(PAUSET)).toBe(false)
  })

  it('er valgfri, og avviser feil prefiks, ugyldige felt og en sperre som ikke er ja/nei', () => {
    expect(lesRegler(regelfil(dev)).statusetiketter.size).toBe(0)
    expect(lesRegler(statusfil({})).statusetiketter.size).toBe(0)
    expect(lesRegler(statusfil({ 'status:pauset': pause() })).statusetiketter.get('status:pauset')).toMatchObject({ sperrer: true })
    expect(lesRegler(statusfil({ 'status:info': pause({ sperrer: undefined }) })).statusetiketter.get('status:info')).toMatchObject({ sperrer: false })
    expect(() => lesRegler(statusfil({ pauset: pause() }))).toThrow(/statusetiketten pauset skal begynne med status:/)
    expect(() => lesRegler(statusfil({ 'ansvar:pauset': pause() }))).toThrow(/skal begynne med status:/)
    expect(() => lesRegler(statusfil({ [`status:${'x'.repeat(44)}`]: pause() }))).toThrow(/høyst 50 tegn/)
    expect(() => lesRegler(statusfil({ 'status:pauset': pause({ sperrer: 'ja' }) }))).toThrow(/ugyldig «statusetiketter»: status:pauset/)
    expect(() => lesRegler(statusfil({ 'status:pauset': pause({ farge: '#ededed' }) }))).toThrow(/ugyldig «statusetiketter»/)
    expect(() => lesRegler(statusfil({ 'status:pauset': pause({ beskrivelse: 'x'.repeat(101) }) }))).toThrow(/ugyldig «statusetiketter»/)
    expect(() => lesRegler(statusfil([]))).toThrow(/statusetiketter/)
  })

  it('finner pauseetiketten uansett store og små bokstaver, og bare sperrende statusetiketter', () => {
    expect(sperrendeEtiketter(['ansvar:dev', PAUSET])).toEqual([PAUSET])
    expect(sperrendeEtiketter([' Status:Pauset '])).toEqual([PAUSET])
    expect(sperrendeEtiketter(['ansvar:dev', 'status:pause', 'pauset'])).toEqual([])
    const regler = lesRegler(statusfil({ 'status:pauset': pause(), 'status:info': pause({ navn: 'Info', sperrer: false }) })) as Regler
    expect(sperrendeEtiketter(['status:info', 'status:pauset'], regler)).toEqual(['status:pauset'])
  })
})

describe('prosjektetiketten', () => {
  it.each(ETIKETTER)('godtar %s alene, også ved siden av andre etiketter', (etikett) => {
    for (const etiketter of [[etikett], ['Til ChatGPT-kontroll – ikke merge', etikett, 'bug']]) {
      expect(vurder(etiketter)).toMatchObject({ ok: true, etikett, prosjekt: PROSJEKTER.get(etikett) })
    }
  })

  it.each(ETIKETTER)('godtar %s sammen med pauseetiketten: statusetiketten teller ikke som prosjektetikett', (etikett) => {
    expect(vurder([etikett, PAUSET, 'Til ChatGPT-kontroll – ikke merge'])).toMatchObject({ ok: true, etikett })
    expect(vurder([PAUSET]).melding).toMatch(/^PR-en mangler prosjektetikett\./)
    expect(vurder([etikett, ETIKETTER.find((e) => e !== etikett)!, PAUSET]).melding).toContain('2 prosjektetiketter')
  })

  it('avviser en PR uten prosjektetikett og sier hva som må gjøres', () => {
    for (const etiketter of [[], ['documentation', 'Til ChatGPT-kontroll – ikke merge']]) {
      const v = vurder(etiketter)
      expect(v.ok).toBe(false)
      expect(v.melding).toMatch(/^PR-en mangler prosjektetikett\./)
      expect(v.melding).toContain('ansvar:dev, ansvar:fag, ansvar:verktoy eller ansvar:personal')
      expect(v.melding).toContain('docs/prosjektansvar.md')
    }
  })

  it('avviser to eller flere prosjektetiketter og navngir dem', () => {
    const to = vurder(['ansvar:dev', 'ansvar:verktoy'])
    expect(to.ok).toBe(false)
    expect(to.melding).toContain('2 prosjektetiketter (ansvar:dev, ansvar:verktoy), men skal ha nøyaktig én')
    expect(vurder(ETIKETTER)).toMatchObject({ ok: false, melding: expect.stringContaining(`${ETIKETTER.length} prosjektetiketter`) })
  })

  it('regner en ukjent eller feilstavet ansvar-etikett som prosjektetikett, men ikke som gyldig', () => {
    expect(vurder(['ansvar:design'])).toMatchObject({ ok: false, melding: expect.stringContaining('«ansvar:design» er ikke en gyldig prosjektetikett') })
    expect(vurder(['Ansvar:Dev'])).toMatchObject({ ok: false, melding: expect.stringContaining('«Ansvar:Dev» er ikke en gyldig') })
    expect(vurder(['ansvar:dev', 'ansvar:design']).ok).toBe(false)
  })

  it('teller den samme etiketten bare én gang', () => {
    expect(vurder(['ansvar:fag', 'ansvar:fag']).ok).toBe(true)
  })
})

describe('ansvarlig systemarkitekt', () => {
  it.each([...ARKITEKTER.keys()])('godtar %s alene', (login) => {
    expect(vurderAnsvarlige([login])).toMatchObject({ ok: true, login })
  })

  it('avviser ingen, flere eller ukjente assignees med en konkret retting', () => {
    expect(vurderAnsvarlige([])).toMatchObject({ ok: false, melding: expect.stringMatching(/^PR-en har ingen ansvarlig\. Sett nøyaktig én assignee.*peohol eller hagelien.*Et navn i teksten teller ikke/) })
    expect(vurderAnsvarlige(['peohol', 'hagelien'])).toMatchObject({ ok: false, melding: expect.stringContaining('2 ansvarlige (peohol, hagelien), men skal ha nøyaktig én') })
    expect(vurderAnsvarlige(['github-actions[bot]'])).toMatchObject({ ok: false, melding: expect.stringContaining(`ikke en av systemarkitektene i ${REGLER_STI}`) })
  })

  it('kjenner Max ved GitHub-brukeren hagelien, ikke ved brukernavnet maxhag i appen', () => {
    expect(vurderAnsvarlige(['hagelien'])).toMatchObject({ ok: true, login: 'hagelien' })
    expect(vurderAnsvarlige(['maxhag'])).toMatchObject({ ok: false, melding: expect.stringContaining(`maxhag er ikke en av systemarkitektene i ${REGLER_STI}`) })
  })
})

describe('arbeidsoppgaven i PR-beskrivelsen', () => {
  it('finner Issue-ene under «## Arbeidsoppgave» i alle vanlige skrivemåter', () => {
    const tekst = [
      '## Arbeidsoppgave',
      '- Refs #477',
      '- Closes #12, fixes peohol/nanomol#13',
      '- https://github.com/peohol/nanomol/issues/14 og #477 igjen',
    ].join('\n')
    expect(arbeidsoppgaver(tekst, REPO)).toEqual([477, 12, 13, 14])
  })

  it('ser bort fra kommentarer, andre avsnitt og andre repoer', () => {
    const tekst = [
      '## Sammendrag',
      'Bygger på #400.',
      '## Arbeidsoppgave',
      '<!-- for eksempel «Refs #123» -->',
      '- Refs #',
      '- Se annen/repo#5, https://github.com/annen/repo/issues/6 og peohol/nanomol/pull/7',
      '## Ansvarlig prosjekt',
      '- Closes #401',
    ].join('\n')
    expect(arbeidsoppgaver(tekst, REPO)).toEqual([])
    expect(arbeidsoppgaver('', REPO)).toEqual([])
    expect(arbeidsoppgaver(null, REPO)).toEqual([])
  })
})

describe('vurderingen av en PR (etter overgangen)', () => {
  it('Peder i Dev: grønn, og sier hvilket ChatGPT-prosjekt og hvilken systemarkitekt som kontrollerer', () => {
    const v = vurderHele()
    expect(v).toMatchObject({ ok: true, overgang: false, feil: [], advarsler: [] })
    expect(v.melding).toContain('Nanomol Dev eier PR-en (ansvar:dev), og Peder (peohol) er ansvarlig etter Issue #477')
    expect(v.melding).toContain('«GitHub-ansvarlig: peohol»')
  })

  it('Max i Dev: grønn for Max, ikke for Peder', () => {
    const v = vurderHele(pr({ ansvarlige: ['hagelien'] }), saker({ 477: sak({ ansvarlige: ['hagelien'] }) }))
    expect(v.ok).toBe(true)
    expect(v.melding).toContain('Max (hagelien) er ansvarlig')
    expect(v.melding).toContain('«GitHub-ansvarlig: hagelien»')
    expect(v.melding).not.toContain('peohol')
  })

  it.each(ETIKETTER)('fungerer likt i %s', (etikett) => {
    const v = vurderHele(pr({ etiketter: [etikett], ansvarlige: ['hagelien'] }), saker({ 477: sak({ etiketter: [etikett], ansvarlige: ['hagelien'] }) }))
    expect(v.ok).toBe(true)
    expect(v.melding).toContain(`ChatGPT-prosjektet ${PROSJEKTER.get(etikett)}`)
  })

  it('avviser kryssende prosjektetiketter på PR og Issue', () => {
    const v = vurderHele(pr(), saker({ 477: sak({ etiketter: ['ansvar:verktoy'] }) }))
    expect(v.ok).toBe(false)
    expect(v.feil).toEqual([expect.stringContaining('Issue #477 har prosjektetiketten ansvar:verktoy, men PR-en ansvar:dev')])
  })

  it('avviser et Issue uten eller med flere prosjektetiketter', () => {
    expect(vurderHele(pr(), saker({ 477: sak({ etiketter: [] }) })).feil).toEqual([expect.stringMatching(/^Issue #477 mangler prosjektetikett/)])
    expect(vurderHele(pr(), saker({ 477: sak({ etiketter: ['ansvar:dev', 'ansvar:fag'] }) })).feil).toEqual([expect.stringContaining('Issue #477 har 2 prosjektetiketter')])
  })

  it('avviser ingen eller flere assignees på PR-en, også når navnet står i teksten', () => {
    const uten = vurderHele(pr({ ansvarlige: [], tekst: '## Sammendrag\nAnsvarlig: @peohol (Peder)\n## Arbeidsoppgave\nRefs #477' }))
    expect(uten.ok).toBe(false)
    expect(uten.feil[0]).toMatch(/^PR-en har ingen ansvarlig/)
    const flere = vurderHele(pr({ ansvarlige: ['peohol', 'hagelien'] }))
    expect(flere.ok).toBe(false)
    expect(flere.feil[0]).toContain('2 ansvarlige')
  })

  it('avviser ulik ansvarlig på PR og Issue', () => {
    const v = vurderHele(pr({ ansvarlige: ['hagelien'] }))
    expect(v.ok).toBe(false)
    expect(v.feil).toEqual([expect.stringContaining('Issue #477 er tildelt peohol, men PR-en hagelien')])
  })

  it('avviser en PR uten arbeidsoppgave, og en som viser til noe som ikke er et Issue', () => {
    expect(vurderHele(pr({ tekst: '## Sammendrag\nRefs #477' }), saker({})).feil).toEqual([expect.stringMatching(/^PR-en viser ikke til en arbeidsoppgave\. Skriv «Refs #N»/)])
    expect(vurderHele(pr(), saker({ 477: null })).feil).toEqual([expect.stringContaining('#477 under «Arbeidsoppgave» er ikke et Issue i peohol/nanomol')])
    expect(vurderHele(pr(), saker({ 477: sak({ erPr: true }) })).feil).toEqual([expect.stringContaining('er en PR, ikke et Issue')])
  })

  it('krever at alle Issue-ene PR-en viser til, stemmer', () => {
    const tekst = '## Arbeidsoppgave\nRefs #477, Closes #478'
    expect(vurderHele(pr({ tekst }), saker({ 477: sak(), 478: sak() })).ok).toBe(true)
    const v = vurderHele(pr({ tekst }), saker({ 477: sak(), 478: sak({ ansvarlige: ['hagelien'] }) }))
    expect(v.ok).toBe(false)
    expect(v.feil).toHaveLength(1)
    expect(v.feil[0]).toContain('Issue #478 er tildelt hagelien, men PR-en peohol')
  })

  it('godtar flere PR-er til samme Issue', () => {
    const del1 = vurderHele(pr({ nummer: 501 }))
    const del2 = vurderHele(pr({ nummer: 502, tekst: '## Arbeidsoppgave\nCloses #477' }))
    expect([del1.ok, del2.ok]).toEqual([true, true])
  })

  it('et ufordelt Issue stopper PR-en; et Issue opprettet direkte av en systemarkitekt gir et forslag, ikke et fra en app', () => {
    const fraApp = vurderHele(pr(), saker({ 477: sak({ ansvarlige: [], viaApp: true }) }))
    expect(fraApp.ok).toBe(false)
    expect(fraApp.feil[0]).toMatch(/^Issue #477 har ingen ansvarlig/)
    expect(fraApp.feil[0]).not.toContain('opprettet direkte')
    const direkte = vurderHele(pr(), saker({ 477: sak({ ansvarlige: [], viaApp: false, opprettetAv: 'hagelien' }) }))
    expect(direkte.ok).toBe(false)
    expect(direkte.feil[0]).toContain('Det ble opprettet direkte i GitHub av Max (hagelien)')
    const ukjent = vurderHele(pr(), saker({ 477: sak({ ansvarlige: [], viaApp: false, opprettetAv: 'noen-andre' }) }))
    expect(ukjent.feil[0]).not.toContain('opprettet direkte')
  })

  it('en grønn PR blir rød når bare assignee endres, og grønn igjen etter en uttrykkelig overføring av begge', () => {
    expect(vurderHele().ok).toBe(true)
    const baarePr = vurderHele(pr({ ansvarlige: ['hagelien'] }))
    expect(baarePr.ok).toBe(false)
    const baareSak = vurderHele(pr(), saker({ 477: sak({ ansvarlige: ['hagelien'] }) }))
    expect(baareSak.ok).toBe(false)
    const overfort = vurderHele(pr({ ansvarlige: ['hagelien'] }), saker({ 477: sak({ ansvarlige: ['hagelien'] }) }))
    expect(overfort.ok).toBe(true)
    expect(overfort.melding).toContain('«GitHub-ansvarlig: hagelien»')
  })

  it('samler alle feilene, også feil prosjektetikett', () => {
    const v = vurderHele(pr({ etiketter: [], ansvarlige: [], tekst: '' }), saker({}))
    expect(v.ok).toBe(false)
    expect(v.feil).toHaveLength(3)
    expect(v.melding.split('\n')).toHaveLength(3)
  })
})

describe('pauseordningen (status:pauset)', () => {
  const pausetPr = (felt: Parameters<typeof pr>[0] = {}) => pr({ etiketter: ['ansvar:dev', PAUSET], ...felt })
  const pausetSak = (felt: Partial<Sak> = {}) => sak({ etiketter: ['ansvar:dev', PAUSET], ...felt })

  it('stopper en PR som selv er pauset, med en forklaring og ellers gyldig merking', () => {
    const v = vurderHele(pausetPr())
    expect(v).toMatchObject({ ok: false, sperret: [PAUSET] })
    expect(v.feil).toEqual([expect.stringMatching(/^Pauset: PR-en har etiketten status:pauset, som sperrer kontroll og sammenslåing\./)])
    expect(v.feil[0]).toContain('docs/prosjektansvar.md')
  })

  it('stopper en PR når Issue-et den viser til er pauset, selv om PR-en ikke er merket (også om Draft er opphevet)', () => {
    const v = vurderHele(pr(), saker({ 477: pausetSak() }))
    expect(v).toMatchObject({ ok: false, sperret: [PAUSET] })
    expect(v.feil).toEqual([expect.stringMatching(/^Pauset: Issue #477 har etiketten status:pauset/)])
  })

  it('samler PR-en og alle pausede Issue-er i én forklaring', () => {
    const v = vurderHele(pausetPr({ tekst: '## Arbeidsoppgave\nRefs #477, Refs #478' }), saker({ 477: sak(), 478: pausetSak() }))
    expect(v.feil).toEqual([expect.stringMatching(/^Pauset: PR-en og Issue #478 har etiketten status:pauset/)])
  })

  it.each([...ARKITEKTER.keys()])('sperrer også når %s er ansvarlig', (login) => {
    const egen = (felt: Partial<Sak> = {}) => sak({ ansvarlige: [login], opprettetAv: login, ...felt })
    expect(vurderHele(pr({ ansvarlige: [login] }), saker({ 477: egen() }))).toMatchObject({ ok: true, sperret: [] })
    expect(vurderHele(pausetPr({ ansvarlige: [login] }), saker({ 477: egen() }))).toMatchObject({ ok: false, sperret: [PAUSET] })
    expect(vurderHele(pr({ ansvarlige: [login] }), saker({ 477: egen({ etiketter: ['ansvar:dev', PAUSET] }) }))).toMatchObject({ ok: false, sperret: [PAUSET] })
  })

  it('blir grønn igjen når etiketten er fjernet fra både PR-en og Issue-et, og ikke før', () => {
    expect(vurderHele(pausetPr(), saker({ 477: pausetSak() })).ok).toBe(false)
    expect(vurderHele(pr(), saker({ 477: pausetSak() })).ok).toBe(false)
    expect(vurderHele(pausetPr(), saker({ 477: sak() })).ok).toBe(false)
    expect(vurderHele(pr(), saker({ 477: sak() }))).toMatchObject({ ok: true, sperret: [] })
  })

  it('stopper også PR-er fra før overgangen, men bare når pauseetiketten faktisk står der', () => {
    const gammel = pausetPr({ opprettet: FOR, ansvarlige: [] })
    expect(vurderHele(gammel, saker({ 477: sak() }))).toMatchObject({ ok: false, overgang: true, sperret: [PAUSET] })
    expect(vurderHele({ ...gammel, etiketter: ['ansvar:dev'] }, saker({ 477: sak() }))).toMatchObject({ ok: true, overgang: true })
  })

  it('blokkerer ikke urelaterte PR-er: et pauset Issue teller bare for PR-er som viser til det', () => {
    // #615 er pauset, men PR-en viser til #477.
    expect(vurderHele(pr(), saker({ 477: sak(), 615: pausetSak() })).ok).toBe(true)
    // En henvisning andre steder enn under «Arbeidsoppgave» teller ikke.
    expect(vurderHele(pr({ tekst: '## Sammendrag\nSe #615.\n\n## Arbeidsoppgave\nRefs #477' }), saker({ 477: sak(), 615: pausetSak() })).ok).toBe(true)
    // En PR under «Arbeidsoppgave» er ikke en arbeidsoppgave og gir ingen pause, bare den vanlige feilen.
    const viaPr = vurderHele(pr({ tekst: '## Arbeidsoppgave\nRefs #477, Refs #654' }), saker({ 477: sak(), 654: pausetSak({ erPr: true }) }))
    expect(viaPr.sperret).toEqual([])
    expect(viaPr.feil).toEqual([expect.stringContaining('#654 under «Arbeidsoppgave» er en PR')])
  })

  /**
   * En GitHub med tilstand for PR #500 og Issue #477. `før` kan endre tilstanden
   * før et kall besvares (som en annen kjøring eller en person gjør imens), og
   * gi `'feil'` for et midlertidig 502-svar.
   */
  function simulertGithub(før: (kall: string, n: Record<string, number>, t: Tilstand) => void | 'feil' = () => {}) {
    const t: Tilstand = { prEtiketter: ['ansvar:dev'], sakEtiketter: ['ansvar:dev'], sha: 'abc1234def', åpen: true }
    const n: Record<string, number> = {}
    const meldt: { sti: string; data: Record<string, unknown> }[] = []
    const fetch = async (url: string, init: { method: string; body?: string }) => {
      const sti = url.replace('https://api.github.com/', '')
      const nøkkel = init.method === 'GET' ? sti.split('?')[0]! : `${init.method} ${sti.split('/').slice(0, 4).join('/')}`
      n[nøkkel] = (n[nøkkel] ?? 0) + 1
      const svar = (data: unknown) => ({ ok: true, status: 200, text: async () => JSON.stringify(data) })
      if (før(nøkkel, n, t) === 'feil') return { ok: false, status: 502, text: async () => 'Bad Gateway' }
      if (init.method !== 'GET') {
        meldt.push({ sti, data: JSON.parse(init.body!) })
        return svar(sti.endsWith('check-runs') ? { id: 9, html_url: 'https://github.com/peohol/nanomol/runs/9' } : {})
      }
      const etiketter = (e: string[]) => e.map((name) => ({ name }))
      if (nøkkel === 'repos/peohol/nanomol/issues/477') return svar(ghSak({ labels: etiketter(t.sakEtiketter) }))
      if (nøkkel === 'repos/peohol/nanomol/pulls/500/files') return svar([{ filename: 'docs/x.md', status: 'modified' }])
      if (nøkkel === 'repos/peohol/nanomol/pulls/500') return svar({ ...ghPr({ labels: etiketter(t.prEtiketter), head: { sha: t.sha } }), state: t.åpen ? 'open' : 'closed' })
      if (nøkkel === 'repos/peohol/nanomol/commits') return svar([commit(AKTIVERT)])
      return { ok: false, status: 404, text: async () => '{}' }
    }
    const github = lagGithub({ token: 'x', fetch })
    const statuser = () => meldt.filter((m) => m.sti.startsWith('repos/peohol/nanomol/statuses/')).map((m) => `${m.data.state}: ${m.data.description}`)
    const kjør = () => vurderOgMeld(github, REPO, { ...ghPr({ labels: t.prEtiketter.map((name) => ({ name })) }), state: 'open' }, 'main') as Promise<Vurdering>
    return { t, n, meldt, statuser, kjør }
  }
  type Tilstand = { prEtiketter: string[]; sakEtiketter: string[]; sha: string; åpen: boolean }
  const SAK = 'repos/peohol/nanomol/issues/477'
  const PRSTI = 'repos/peohol/nanomol/pulls/500'

  it('merking og fjerning på Issue-et og PR-en gjør en grønn PR rød og grønn igjen, med «Pauset» som tittel', async () => {
    const g = simulertGithub()
    expect(await g.kjør()).toMatchObject({ ok: true })
    expect(g.statuser()).toEqual(['pending: Vurderes', 'success: Godkjent'])
    g.t.sakEtiketter = ['ansvar:dev', PAUSET]
    expect(await g.kjør()).toMatchObject({ ok: false, sperret: [PAUSET] })
    expect(g.statuser().at(-1)).toBe('failure: Pauset: se detaljer')
    expect((g.meldt.filter((m) => m.sti.endsWith('check-runs/9')).at(-1)!.data.output as { title: string }).title).toBe('Pauset')
    g.t.sakEtiketter = ['ansvar:dev']
    g.t.prEtiketter = ['ansvar:dev', PAUSET]
    expect(await g.kjør()).toMatchObject({ ok: false, sperret: [PAUSET] })
    g.t.prEtiketter = ['ansvar:dev']
    expect(await g.kjør()).toMatchObject({ ok: true, sperret: [] })
    expect(g.statuser().at(-1)).toBe('success: Godkjent')
  })

  it('skriver aldri grønt når pausen settes mellom vurderingen og skrivingen', async () => {
    // Issue-et hentes først til vurderingen, så til kontrollen før grønt skrives.
    const g = simulertGithub((k, n, t) => { if (k === SAK && n[k] === 2) t.sakEtiketter = ['ansvar:dev', PAUSET] })
    expect(await g.kjør()).toMatchObject({ ok: false, sperret: [PAUSET] })
    expect(g.statuser()).toEqual(['pending: Vurderes', 'failure: Pauset: se detaljer'])
  })

  it('en gammel grønn som skrives etter en nyere rød, blir ikke stående', async () => {
    // Pausen settes (og en annen kjøring skriver rødt) etter at denne kjøringen har bekreftet grunnlaget og før den skriver grønt.
    const g = simulertGithub((k, n, t) => { if (k === `POST ${'repos/peohol/nanomol/statuses'}` && n[k] === 2) t.sakEtiketter = ['ansvar:dev', PAUSET] })
    expect(await g.kjør()).toMatchObject({ ok: false, sperret: [PAUSET] })
    expect(g.statuser()).toEqual(['pending: Vurderes', 'success: Godkjent', 'pending: Vurderes på nytt', 'failure: Pauset: se detaljer'])
  })

  it('lar ikke «Pauset» stå når pausen er opphevet mens kjøringen vurderte', async () => {
    const g = simulertGithub((k, n, t) => { if (k === SAK && n[k] === 2) t.sakEtiketter = ['ansvar:dev'] })
    g.t.sakEtiketter = ['ansvar:dev', PAUSET]
    expect(await g.kjør()).toMatchObject({ ok: true, sperret: [] })
    expect(g.statuser()).toEqual(['pending: Vurderes', 'failure: Pauset: se detaljer', 'pending: Vurderes på nytt', 'success: Godkjent'])
  })

  it('ender sperrende når grunnlaget ikke kan hentes før eller etter at grønt skrives', async () => {
    // Før: grønt skrives aldri.
    const før = simulertGithub((k, n) => (k === PRSTI && n[k] === 1 ? 'feil' : undefined))
    const v1 = await før.kjør()
    expect(v1).toMatchObject({ ok: false })
    expect(v1.feil[0]).toMatch(/^Kontrollen kunne ikke bekrefte at PR-en og Issue-ene er uendret siden vurderingen \(kunne ikke hentes\)/)
    expect(før.statuser()).toEqual(['pending: Vurderes', 'failure: 1 feil må rettes: se detaljer'])
    // Etter: den grønne som alt er skrevet, erstattes av rødt.
    const etter = simulertGithub((k, n) => (k === PRSTI && n[k] === 2 ? 'feil' : undefined))
    expect(await etter.kjør()).toMatchObject({ ok: false })
    expect(etter.statuser()).toEqual(['pending: Vurderes', 'success: Godkjent', 'failure: 1 feil må rettes: se detaljer'])
    expect(v1).not.toHaveProperty('grunnlag')
  })

  it('ender sperrende når grunnlaget fortsatt endres i siste runde, og gir seg etter MAKS_RUNDER vurderinger', async () => {
    expect(MAKS_RUNDER).toBe(3)
    // Merknad på Issue-et skifter ved hver henting (som om noen endrer det hele tiden), uten pause.
    const g = simulertGithub((k, n, t) => { if (k === SAK) t.sakEtiketter = n[k]! % 2 ? ['ansvar:dev'] : ['ansvar:dev', 'merknad'] })
    const v = await g.kjør()
    expect(v.ok).toBe(false)
    expect(v.feil[0]).toContain('endret under hver vurdering')
    expect(g.statuser().at(-1)).toMatch(/^failure: /)
    expect(g.statuser()).not.toContain('success: Godkjent')
    expect(g.n['repos/peohol/nanomol/pulls/500/files']).toBe(MAKS_RUNDER)
    // Også når endringen kommer først i etterkontrollen av siste runde: grønt erstattes av rødt.
    const sen = simulertGithub((k, n, t) => { if (k === SAK && [3, 6, 9].includes(n[k]!)) t.sakEtiketter = n[k] === 9 ? ['ansvar:dev', 'merknad', 'x'] : n[k] === 6 ? ['ansvar:dev'] : ['ansvar:dev', 'merknad'] })
    expect(await sen.kjør()).toMatchObject({ ok: false })
    expect(sen.statuser()).toEqual(['pending: Vurderes', 'success: Godkjent', 'pending: Vurderes på nytt', 'success: Godkjent', 'pending: Vurderes på nytt', 'success: Godkjent', 'failure: 1 feil må rettes: se detaljer'])
  })

  it('skriver én gang når grunnlaget er uendret, og ingenting på en commit som er erstattet eller en lukket PR', async () => {
    const lik = simulertGithub()
    await lik.kjør()
    expect(lik.statuser()).toEqual(['pending: Vurderes', 'success: Godkjent'])
    expect(lik.n[PRSTI]).toBe(2) // før og etter at grønt skrives
    for (const endring of [(t: Tilstand) => { t.sha = 'ny' }, (t: Tilstand) => { t.åpen = false }]) {
      const g = simulertGithub((k, _n, t) => { if (k === PRSTI) endring(t) })
      await g.kjør()
      expect(g.statuser()).toEqual(['pending: Vurderes'])
    }
  })

  it('vurderes på nytt når etiketten settes eller fjernes, på PR-en og på Issue-et', () => {
    const typer = (tekst: string, hendelse: string) => tekst.match(new RegExp(`${hendelse}:\\n(?:\\s+\\S.*\\n)*?\\s+types: \\[([^\\]]+)\\]`))?.[1]?.split(',').map((t) => t.trim())
    expect(typer(les('.github/workflows/prosjektansvar-utloser.yml'), 'pull_request')).toEqual(expect.arrayContaining(['labeled', 'unlabeled']))
    expect(typer(les('.github/workflows/prosjektansvar.yml'), 'issues')).toEqual(expect.arrayContaining(['labeled', 'unlabeled']))
  })
})

describe('Nanomol Personal, for begge systemarkitektene', () => {
  const PERSONAL = 'ansvar:personal'
  const personalPr = (login: string, felt: Parameters<typeof pr>[0] = {}) => pr({ etiketter: [PERSONAL, 'Til ChatGPT-kontroll – ikke merge'], ansvarlige: [login], ...felt })
  const personalSak = (login: string, felt: Partial<Sak> = {}) => sak({ etiketter: [PERSONAL], ansvarlige: [login], ...felt })

  it.each(ETIKETTER.flatMap((etikett) => [...ARKITEKTER.keys()].map((login) => [etikett, login] as const)))('%s med %s: grønn, og rutet til riktig ChatGPT-prosjekt og person', (etikett, login) => {
    const v = vurderHele(pr({ etiketter: [etikett], ansvarlige: [login] }), saker({ 477: sak({ etiketter: [etikett], ansvarlige: [login] }) }))
    expect(v).toMatchObject({ ok: true, overgang: false, feil: [], advarsler: [] })
    expect(v.melding).toContain(`${PROSJEKTER.get(etikett)} eier PR-en (${etikett}), og ${ARKITEKTER.get(login)} (${login}) er ansvarlig etter Issue #477`)
    expect(v.melding).toContain(`ChatGPT-prosjektet ${PROSJEKTER.get(etikett)} med «GitHub-ansvarlig: ${login}»`)
    // Isolert: ingen andre prosjekter eller personer nevnes.
    for (const annen of ETIKETTER.filter((e) => e !== etikett)) expect(v.melding).not.toContain(annen)
    for (const annen of [...ARKITEKTER.keys()].filter((l) => l !== login)) expect(v.melding).not.toContain(annen)
  })

  it.each([...ARKITEKTER.keys()])('avviser en Personal-PR for %s med manglende, ukjent eller flere prosjektetiketter', (login) => {
    const issue = saker({ 477: personalSak(login) })
    expect(vurderHele(personalPr(login, { etiketter: [] }), issue).feil).toEqual([expect.stringMatching(/^PR-en mangler prosjektetikett/)])
    expect(vurderHele(personalPr(login, { etiketter: ['ansvar:personell'] }), issue).feil).toEqual([expect.stringContaining('«ansvar:personell» er ikke en gyldig prosjektetikett')])
    expect(vurderHele(personalPr(login, { etiketter: ['Ansvar:Personal'] }), issue).ok).toBe(false)
    expect(vurderHele(personalPr(login, { etiketter: [PERSONAL, 'ansvar:dev'] }), issue).feil).toEqual([expect.stringContaining('2 prosjektetiketter (ansvar:personal, ansvar:dev)')])
    expect(vurderHele(personalPr(login), saker({ 477: personalSak(login, { etiketter: [] }) })).feil).toEqual([expect.stringMatching(/^Issue #477 mangler prosjektetikett/)])
    expect(vurderHele(personalPr(login), saker({ 477: personalSak(login, { etiketter: [PERSONAL, 'ansvar:verktoy'] }) })).feil).toEqual([expect.stringContaining('Issue #477 har 2 prosjektetiketter')])
  })

  it.each([...ARKITEKTER.keys()])('avviser en Personal-PR for %s med manglende eller flere assignees, på PR-en eller Issue-et', (login) => {
    const issue = saker({ 477: personalSak(login) })
    expect(vurderHele(personalPr(login, { ansvarlige: [] }), issue).feil).toEqual([expect.stringMatching(/^PR-en har ingen ansvarlig/)])
    expect(vurderHele(personalPr(login, { ansvarlige: ['peohol', 'hagelien'] }), issue).feil).toEqual([expect.stringContaining('2 ansvarlige (peohol, hagelien)')])
    expect(vurderHele(personalPr(login), saker({ 477: personalSak(login, { ansvarlige: [] }) })).feil).toEqual([expect.stringMatching(/^Issue #477 har ingen ansvarlig/)])
    expect(vurderHele(personalPr(login), saker({ 477: personalSak(login, { ansvarlige: ['peohol', 'hagelien'] }) })).feil).toEqual([expect.stringContaining('Issue #477 har 2 ansvarlige')])
    expect(vurderHele(personalPr(login, { tekst: '## Sammendrag\nUten arbeidsoppgave.' }), saker({})).feil).toEqual([expect.stringMatching(/^PR-en viser ikke til en arbeidsoppgave/)])
  })

  it('avviser ulik prosjektetikett eller ulik ansvarlig på Issue og PR, begge veier', () => {
    expect(vurderHele(personalPr('peohol'), saker({ 477: sak({ ansvarlige: ['peohol'] }) })).feil).toEqual([expect.stringContaining('Issue #477 har prosjektetiketten ansvar:dev, men PR-en ansvar:personal')])
    expect(vurderHele(pr(), saker({ 477: personalSak('peohol') })).feil).toEqual([expect.stringContaining('Issue #477 har prosjektetiketten ansvar:personal, men PR-en ansvar:dev')])
    expect(vurderHele(personalPr('hagelien'), saker({ 477: personalSak('peohol') })).feil).toEqual([expect.stringContaining('Issue #477 er tildelt peohol, men PR-en hagelien')])
    expect(vurderHele(personalPr('peohol'), saker({ 477: personalSak('hagelien') })).feil).toEqual([expect.stringContaining('Issue #477 er tildelt hagelien, men PR-en peohol')])
  })

  it('en grønn Personal-PR blir rød når Issue-ets etikett eller ansvarlig endres etterpå', async () => {
    let etiketter = [{ name: PERSONAL }]
    let ansvarlige = [{ login: 'hagelien' }]
    const { github } = falskGithub(vanlig({ 'GET repos/peohol/nanomol/issues/477': () => ghSak({ labels: etiketter, assignees: ansvarlige }) }))
    const rå = ghPr({ labels: [{ name: PERSONAL }], assignees: [{ login: 'hagelien' }] })
    expect(((await kontrollerPr(github, REPO, rå, 'main')) as Vurdering).ok).toBe(true)
    etiketter = [{ name: 'ansvar:dev' }]
    expect(((await kontrollerPr(github, REPO, rå, 'main')) as Vurdering).feil).toEqual([expect.stringContaining('Issue #477 har prosjektetiketten ansvar:dev, men PR-en ansvar:personal')])
    etiketter = [{ name: PERSONAL }]
    ansvarlige = [{ login: 'peohol' }]
    expect(((await kontrollerPr(github, REPO, rå, 'main')) as Vurdering).feil).toEqual([expect.stringContaining('Issue #477 er tildelt peohol, men PR-en hagelien')])
    // Og når PR-en selv får en etikett til.
    ansvarlige = [{ login: 'hagelien' }]
    expect(((await kontrollerPr(github, REPO, { ...rå, labels: [{ name: PERSONAL }, { name: 'ansvar:verktoy' }] }, 'main')) as Vurdering).ok).toBe(false)
  })

  it('gir en ny Personal-PR uten Issue og ansvarlig ingen overgang: skjæringstidspunktet står fast når regelfila endres', async () => {
    // Fila er endret senere (som når Personal legges til), men den eldste commiten avgjør.
    const { github } = falskGithub({
      'GET repos/peohol/nanomol/commits?sha=main&path=.github%2Fprosjektansvar.json': [commit('2026-11-24T12:00:00Z'), commit('2026-11-21T00:00:00Z'), commit(AKTIVERT)],
      'GET repos/peohol/nanomol/pulls/500/files': [{ filename: 'docs/personal.md', status: 'modified' }],
    })
    expect(await hentAktivering(github, REPO, 'main')).toBe(AKTIVERT)
    const ny = ghPr({ created_at: '2026-11-25T08:00:00Z', body: '## Sammendrag\nUten arbeidsoppgave.', labels: [{ name: PERSONAL }], assignees: [] })
    const v = (await kontrollerPr(github, REPO, ny, 'main')) as Vurdering
    expect(v).toMatchObject({ ok: false, overgang: false })
    expect(v.feil).toEqual([expect.stringMatching(/^PR-en har ingen ansvarlig/), expect.stringMatching(/^PR-en viser ikke til en arbeidsoppgave/)])
    // En PR fra før skjæringstidspunktet beholder overgangen, uansett etikett.
    expect(((await kontrollerPr(github, REPO, { ...ny, created_at: FOR }, 'main')) as Vurdering)).toMatchObject({ ok: true, overgang: true })
  })
})

describe('overgangen for PR-er som fantes før kravet', () => {
  const gammel = pr({ opprettet: FOR, tekst: '## Sammendrag\nUten arbeidsoppgave.', ansvarlige: [] })

  it('lar en eksisterende PR uten arbeidsoppgave og ansvarlig bestå, med advarsler', () => {
    const v = vurderHele(gammel, saker({}))
    expect(v).toMatchObject({ ok: true, overgang: true, feil: [] })
    expect(v.advarsler).toHaveLength(2)
    for (const a of v.advarsler) expect(a).toMatch(/^PR-en ble opprettet før kravet om ansvarlig og arbeidsoppgave gjaldt, og kan fullføres uten\./)
    expect(v.melding).toContain('Nanomol Dev eier PR-en (ansvar:dev)')
  })

  it('krever fortsatt prosjektetiketten', () => {
    const v = vurderHele({ ...gammel, etiketter: [] }, saker({}))
    expect(v.ok).toBe(false)
    expect(v.feil).toEqual([expect.stringMatching(/^PR-en mangler prosjektetikett/)])
  })

  it('gjelder alle PR-er før kravet er på main, og ingen som opprettes etter', () => {
    expect(vurderHele(pr({ ...gammel, opprettet: ETTER }), saker({}), null)).toMatchObject({ ok: true, overgang: true })
    expect(vurderHele(pr({ ...gammel, opprettet: ETTER }), saker({}))).toMatchObject({ ok: false, overgang: false })
    expect(vurderHele(pr({ ...gammel, opprettet: AKTIVERT }), saker({}))).toMatchObject({ ok: false, overgang: false })
  })
})

/** En falsk GitHub: svarer på stier, og logger alle kall. */
function falskGithub(svar: Record<string, unknown | ((kall: number) => unknown)>) {
  const kall: string[] = []
  const teller: Record<string, number> = {}
  const fetch = async (url: string, { method }: { method: string }) => {
    const sti = url.replace('https://api.github.com/', '')
    kall.push(`${method} ${sti}`)
    const nokkel = Object.keys(svar).find((k) => `${method} ${sti}`.startsWith(k))
    if (!nokkel) return { ok: false, status: 404, text: async () => '{"message":"Not Found"}' }
    teller[nokkel] = (teller[nokkel] ?? 0) + 1
    const verdi = svar[nokkel]
    const data = typeof verdi === 'function' ? (verdi as (n: number) => unknown)(teller[nokkel]!) : verdi
    return { ok: true, status: 200, text: async () => (data === undefined ? '' : JSON.stringify(data)) }
  }
  return { github: lagGithub({ token: 'x', fetch }), kall }
}

const ghPr = (felt: Record<string, unknown> = {}) => ({
  number: 500,
  created_at: ETTER,
  body: '## Arbeidsoppgave\nRefs #477',
  labels: [{ name: 'ansvar:dev' }],
  assignees: [{ login: 'peohol' }],
  head: { sha: 'abc1234def' },
  ...felt,
})
const ghSak = (felt: Record<string, unknown> = {}) => ({
  number: 477,
  repository_url: 'https://api.github.com/repos/peohol/nanomol',
  labels: [{ name: 'ansvar:dev' }],
  assignees: [{ login: 'peohol' }],
  user: { login: 'peohol' },
  performed_via_github_app: { slug: 'claude' },
  ...felt,
})
const commit = (dato: string) => ({ commit: { committer: { date: dato } } })

/** GitHub-svarene for en vanlig PR #500 som bare endrer docs/. */
const vanlig = (felt: Record<string, unknown> = {}) => ({
  'GET repos/peohol/nanomol/pulls/500/files': [{ filename: 'docs/x.md', status: 'modified' }],
  'GET repos/peohol/nanomol/issues/477': ghSak(),
  'GET repos/peohol/nanomol/commits': [commit(AKTIVERT)],
  'GET repos/peohol/nanomol/pulls/500': { ...ghPr(), state: 'open' },
  ...felt,
})
const base64 = (s: string) => ({ content: Buffer.from(s, 'utf8').toString('base64') })

describe('kontrollen mot GitHub', () => {
  it('henter Issue-et og aktiveringen på nytt hver gang, så en ny kjøring ser endringer', async () => {
    let ansvarlig = 'peohol'
    const { github, kall } = falskGithub(vanlig({ 'GET repos/peohol/nanomol/issues/477': () => ghSak({ assignees: [{ login: ansvarlig }] }) }))
    expect(((await kontrollerPr(github, REPO, ghPr(), 'main')) as Vurdering).ok).toBe(true)
    ansvarlig = 'hagelien'
    const v = (await kontrollerPr(github, REPO, ghPr(), 'main')) as Vurdering
    expect(v.ok).toBe(false)
    expect(v.feil[0]).toContain('Issue #477 er tildelt hagelien, men PR-en peohol')
    expect(kall.filter((k) => k.startsWith('GET repos/peohol/nanomol/issues/477'))).toHaveLength(2)
  })

  it('regner aktiveringen fra den eldste commiten som endret regelfila, over flere sider', async () => {
    const side1 = Array.from({ length: 100 }, (_, i) => commit(`2026-12-${String(30 - (i % 28)).padStart(2, '0')}T00:00:00Z`))
    const { github, kall } = falskGithub({
      'GET repos/peohol/nanomol/commits?sha=main&path=.github%2Fprosjektansvar.json&per_page=100&page=1': side1,
      'GET repos/peohol/nanomol/commits?sha=main&path=.github%2Fprosjektansvar.json&per_page=100&page=2': [commit('2026-11-21T00:00:00Z'), commit(AKTIVERT)],
    })
    expect(await hentAktivering(github, REPO, 'main')).toBe(AKTIVERT)
    expect(kall).toHaveLength(2)
    const { github: tom } = falskGithub({ 'GET repos/peohol/nanomol/commits': [] })
    expect(await hentAktivering(tom, REPO, 'main')).toBeNull()
  })

  it('regner et slettet eller flyttet Issue som manglende', async () => {
    const { github } = falskGithub(vanlig({ 'GET repos/peohol/nanomol/issues/477': ghSak({ repository_url: 'https://api.github.com/repos/peohol/annet' }) }))
    const v = (await kontrollerPr(github, REPO, ghPr({ body: '## Arbeidsoppgave\nRefs #477, Refs #479' }), 'main')) as Vurdering
    expect(v.feil).toEqual([expect.stringContaining('#477 under «Arbeidsoppgave» er ikke et Issue'), expect.stringContaining('#479 under «Arbeidsoppgave» er ikke et Issue')])
    expect(somSak(null, REPO)).toBeNull()
    expect(somSak(ghSak({ pull_request: {} }), REPO)).toMatchObject({ erPr: true })
  })

  it('sier fra når PR-en endrer kontrollen selv, men vurderer den som vanlig', async () => {
    const { github } = falskGithub(vanlig({ 'GET repos/peohol/nanomol/pulls/500/files': [{ filename: 'scripts/prosjektansvar.mjs', status: 'modified' }, { filename: REGLER_STI, status: 'modified' }] }))
    const v = (await kontrollerPr(github, REPO, ghPr(), 'main')) as Vurdering
    expect(v.ok).toBe(true)
    expect(v.advarsler).toEqual([expect.stringContaining('PR-en endrer kontrollen selv (scripts/prosjektansvar.mjs, .github/prosjektansvar.json). Den er vurdert med versjonen på main')])
  })

  it('leser endrede arbeidsflyter på PR-ens commit som data og stopper en som kunne etterligne kontrollen', async () => {
    const falsk = 'name: X\non:\n  pull_request:\npermissions:\n  contents: read\njobs:\n  a:\n    name: Prosjektansvar\n    runs-on: ubuntu-latest\n    steps:\n      - run: exit 0\n'
    const { github, kall } = falskGithub(vanlig({
      'GET repos/peohol/nanomol/pulls/500/files': [{ filename: '.github/workflows/falsk.yml', status: 'added' }, { filename: '.github/workflows/gammel.yml', status: 'removed' }],
      'GET repos/peohol/nanomol/contents/.github/workflows/falsk.yml?ref=abc1234def': base64(falsk),
    }))
    const v = (await kontrollerPr(github, REPO, ghPr(), 'main')) as Vurdering
    expect(v.ok).toBe(false)
    expect(v.feil).toEqual([expect.stringContaining('.github/workflows/falsk.yml kan kjøre kode fra en gren eller PR og har en jobb som heter «Prosjektansvar»')])
    expect(kall.filter((k) => k.includes('/contents/'))).toEqual(['GET repos/peohol/nanomol/contents/.github/workflows/falsk.yml?ref=abc1234def'])
  })

  it('avviser en PR som legger tilbake en kontroll som kjører fra PR-en selv, og varsler om endringer i kontrollen', async () => {
    const gammel = 'name: Prosjektansvar – overgang\non:\n  pull_request:\npermissions:\n  contents: read\n  pull-requests: read\njobs:\n  etikett:\n    name: Prosjektansvar\n    runs-on: ubuntu-latest\n    steps:\n      - run: node scripts/prosjektansvar.mjs\n'
    const { github } = falskGithub(vanlig({
      'GET repos/peohol/nanomol/pulls/500/files': [
        { filename: '.github/workflows/prosjektansvar-overgang.yml', status: 'added' },
        { filename: 'scripts/prosjektansvar.mjs', status: 'modified' },
      ],
      'GET repos/peohol/nanomol/contents/': base64(gammel),
    }))
    const v = (await kontrollerPr(github, REPO, ghPr(), 'main')) as Vurdering
    expect(v.ok).toBe(false)
    expect(v.feil).toEqual([expect.stringContaining('prosjektansvar-overgang.yml kan kjøre kode fra en gren eller PR og har en jobb som heter «Prosjektansvar»')])
    expect(v.advarsler).toEqual([expect.stringContaining('PR-en endrer kontrollen selv (scripts/prosjektansvar.mjs). Den er vurdert med versjonen på main')])
  })

  it('stopper etterligning også for PR-er fra før overgangen', async () => {
    const falsk = 'on: [push, pull_request]\njobs:\n  a:\n    runs-on: ubuntu-latest\n'
    const { github } = falskGithub(vanlig({
      'GET repos/peohol/nanomol/pulls/500/files': [{ filename: '.github/workflows/falsk.yml', status: 'modified' }],
      'GET repos/peohol/nanomol/contents/': base64(falsk),
    }))
    const v = (await kontrollerPr(github, REPO, ghPr({ created_at: FOR, body: '' }), 'main')) as Vurdering
    expect(v).toMatchObject({ ok: false, overgang: true })
    expect(v.feil).toEqual([expect.stringContaining('ingen permissions-blokk')])
  })
})

describe('etterligning av kontrollen', () => {
  const fil = (innhold: string, sti = '.github/workflows/x.yml') => finnEtterligning([{ sti, innhold }]) as string[]

  it('stopper en PR-arbeidsflyt med en jobb eller jobb-ID som heter Prosjektansvar', () => {
    expect(fil('on:\n  pull_request:\npermissions: {}\njobs:\n  a:\n    name: "Prosjektansvar"\n')).toHaveLength(1)
    expect(fil('on: pull_request_target\npermissions: {}\njobs:\n  Prosjektansvar:\n    runs-on: x\n')).toHaveLength(1)
    expect(fil('on:\n  - pull_request\npermissions: {}\njobs:\n  a:\n    name: prosjektansvar\n')).toHaveLength(1)
  })

  it('stopper en PR-arbeidsflyt som kan skrive check runs eller statuser, eller mangler permissions', () => {
    expect(fil('on: pull_request\npermissions:\n  checks: write\n')[0]).toContain('checks/statuses: write')
    expect(fil('on: pull_request\npermissions:\n  statuses: write\n')[0]).toContain('checks/statuses: write')
    expect(fil('on: pull_request\npermissions: write-all\n')[0]).toContain('checks/statuses: write')
    expect(fil('on: pull_request\njobs: {}\n')[0]).toContain('ingen permissions-blokk')
  })

  it('stopper også arbeidsflyter som kjører kode fra en gren uten PR (push, workflow_dispatch, merge_group)', () => {
    // En slik arbeidsflyt kan skrive «Prosjektansvar» på PR-ens commit med GITHUB_TOKEN; prøvd på ekte (#487).
    expect(fil('on:\n  push:\npermissions:\n  statuses: write\n')[0]).toContain('kan kjøre kode fra en gren eller PR og kan skrive')
    expect(fil('on: [push]\npermissions: {}\njobs:\n  a:\n    name: Prosjektansvar\n')).toHaveLength(1)
    expect(fil('on:\n  workflow_dispatch:\njobs: {}\n')[0]).toContain('ingen permissions-blokk')
    expect(fil('on:\n  - merge_group\npermissions: write-all\n')).toHaveLength(1)
  })

  it('godtar arbeidsflyter som bare kjøres fra main, og gren-arbeidsflyter med lesetilgang', () => {
    expect(fil('on:\n  schedule:\n    - cron: x\npermissions:\n  checks: write\njobs:\n  a:\n    name: Prosjektansvar\n')).toEqual([])
    expect(fil('on:\n  push:\npermissions:\n  contents: write\njobs:\n  a:\n    name: Bygg\n')).toEqual([])
    expect(fil('on:\n  workflow_run:\n    workflows: [x]\npermissions:\n  checks: write\n')).toEqual([])
    expect(fil('on:\n  pull_request:\npermissions:\n  contents: read\njobs:\n  a:\n    name: Bygg\n# name: Prosjektansvar\n')).toEqual([])
  })

  it('godtar alle repoets egne arbeidsflyter, så bare den betrodde kontrollen gir «Prosjektansvar»', () => {
    const flyter = readdirSync(new URL('../../.github/workflows/', import.meta.url)).filter((f) => /\.ya?ml$/.test(f)).map((f) => ({ sti: `.github/workflows/${f}`, innhold: les(`.github/workflows/${f}`) }))
    expect(flyter.map((f) => f.sti)).toContain('.github/workflows/prosjektansvar.yml')
    expect(finnEtterligning(flyter)).toEqual([])
  })
})

describe('den betrodde kjøringen', () => {
  it('starter commit-statusen og check run-en som «pågår» på PR-ens commit og fullfører begge med resultatet', async () => {
    const { github, kall } = falskGithub(vanlig({ 'POST repos/peohol/nanomol/check-runs': { id: 77 }, 'PATCH repos/peohol/nanomol/check-runs/77': {}, 'POST repos/peohol/nanomol/statuses/abc1234def': {} }))
    const v = await vurderOgMeld(github, REPO, ghPr(), 'main', 'https://github.com/peohol/nanomol/actions/runs/1')
    expect(v).toMatchObject({ nummer: 500, ok: true })
    expect(kall.filter((k) => !k.startsWith('GET'))).toEqual([
      'POST repos/peohol/nanomol/check-runs',
      'POST repos/peohol/nanomol/statuses/abc1234def',
      'PATCH repos/peohol/nanomol/check-runs/77',
      'POST repos/peohol/nanomol/statuses/abc1234def',
    ])
  })

  it('skriver navnet regelsettet krever, med riktig commit, og rød når vurderingen ikke kan fullføres', async () => {
    const sendt: { sti: string; data: unknown }[] = []
    const fetch = async (url: string, init: { method: string; body?: string }) => {
      const sti = url.replace('https://api.github.com/', '')
      if (init.method !== 'GET') sendt.push({ sti, data: JSON.parse(init.body!) })
      if (sti === 'repos/peohol/nanomol/check-runs') return { ok: true, status: 201, text: async () => '{"id":5,"html_url":"https://github.com/peohol/nanomol/runs/5"}' }
      if (sti.startsWith('repos/peohol/nanomol/check-runs/5') || sti.startsWith('repos/peohol/nanomol/statuses/')) return { ok: true, status: 200, text: async () => '{}' }
      return { ok: false, status: 502, text: async () => 'Bad Gateway' }
    }
    const v = await vurderOgMeld(lagGithub({ token: 'x', fetch }), REPO, ghPr(), 'main')
    expect(v.ok).toBe(false)
    expect(sendt[0]).toEqual({ sti: 'repos/peohol/nanomol/check-runs', data: { name: KONTROLLNAVN, head_sha: 'abc1234def', status: 'in_progress' } })
    expect(KONTROLLNAVN).toBe('Prosjektansvar')
    // Statusen er den regelsettet krever: samme navn, PR-ens commit, og lenke til forklaringen i check run-en.
    const status = { context: KONTROLLNAVN, target_url: 'https://github.com/peohol/nanomol/runs/5' }
    expect(sendt[1]).toEqual({ sti: 'repos/peohol/nanomol/statuses/abc1234def', data: { ...status, state: 'pending', description: 'Vurderes' } })
    expect(sendt[2]).toMatchObject({ sti: 'repos/peohol/nanomol/check-runs/5', data: { status: 'completed', conclusion: 'failure', output: { title: '1 feil må rettes', summary: expect.stringContaining('Kontrollen kunne ikke fullføres: GitHub svarte 502') } } })
    expect(sendt[3]).toEqual({ sti: 'repos/peohol/nanomol/statuses/abc1234def', data: { ...status, state: 'failure', description: '1 feil må rettes: se detaljer' } })
    expect(sendt).toHaveLength(4)
  })

  it('finner PR-ene for en commit og for et Issue, og ingen for et ufordelt backlog-Issue', async () => {
    const { github } = falskGithub({
      'GET repos/peohol/nanomol/pulls?state=open': [
        ghPr({ number: 500, head: { sha: 'aaa' } }),
        ghPr({ number: 501, head: { sha: 'bbb' }, body: '## Arbeidsoppgave\nCloses #477' }),
        ghPr({ number: 502, head: { sha: 'aaa' }, body: '## Sammendrag\nBygger på #477.\n\n## Arbeidsoppgave\nRefs #478' }),
      ],
    })
    expect((await prerForSak(github, REPO, 477)).map((p: { number: number }) => p.number)).toEqual([500, 501])
    expect((await prerForSak(github, REPO, 999)).map((p: { number: number }) => p.number)).toEqual([])
    expect((await prerForSha(github, REPO, 'aaa')).map((p: { number: number }) => p.number)).toEqual([500, 502])
  })
})

describe('etikettene i GitHub', () => {
  const regler = lesRegler(regelfil({ 'ansvar:dev': oppforing('Nanomol Dev'), 'ansvar:personal': oppforing('Nanomol Personal', { farge: '5319e7' }) })) as Regler
  const sendt = (kall: string[]) => kall.filter((k) => !k.startsWith('GET'))

  it('oppretter en etikett som mangler, med farge og beskrivelse fra regelfila', async () => {
    const data: unknown[] = []
    const { github, kall } = falskGithub({ 'GET repos/peohol/nanomol/labels/ansvar%3Adev': { name: 'ansvar:dev', color: '1d76db', description: 'Nanomol Dev eier PR-en (docs/prosjektansvar.md)' }, 'POST repos/peohol/nanomol/labels': (n: number) => data.push(n) })
    const logg = await synkEtiketter(github, REPO, regler)
    expect(logg).toEqual(['ansvar:dev: uendret.', 'ansvar:personal: opprettet.'])
    expect(sendt(kall)).toEqual(['POST repos/peohol/nanomol/labels'])
    expect(kall).toContain('GET repos/peohol/nanomol/labels/ansvar%3Apersonal')
  })

  it('sender navn, farge og beskrivelse slik GitHub vil ha dem', async () => {
    const sendtData: { sti: string; data: unknown }[] = []
    const fetch = async (url: string, init: { method: string; body?: string }) => {
      const sti = url.replace('https://api.github.com/', '')
      if (init.method !== 'GET') sendtData.push({ sti, data: JSON.parse(init.body!) })
      if (init.method === 'GET' && sti.endsWith('ansvar%3Adev')) return { ok: true, status: 200, text: async () => JSON.stringify({ name: 'Ansvar:Dev', color: 'FFFFFF', description: null }) }
      if (init.method === 'GET') return { ok: false, status: 404, text: async () => '{}' }
      return { ok: true, status: 200, text: async () => '{}' }
    }
    expect(await synkEtiketter(lagGithub({ token: 'x', fetch }), REPO, regler)).toEqual([`ansvar:dev: rettet etter ${REGLER_STI}.`, 'ansvar:personal: opprettet.'])
    expect(sendtData).toEqual([
      { sti: 'repos/peohol/nanomol/labels/ansvar%3Adev', data: { new_name: 'ansvar:dev', color: '1d76db', description: 'Nanomol Dev eier PR-en (docs/prosjektansvar.md)' } },
      { sti: 'repos/peohol/nanomol/labels', data: { name: 'ansvar:personal', color: '5319e7', description: 'Nanomol Personal eier PR-en (docs/prosjektansvar.md)' } },
    ])
  })

  it('lar etiketter som ikke står i fila, være, og sletter aldri noe', async () => {
    const { github, kall } = falskGithub({ 'GET repos/peohol/nanomol/labels/': (n: number) => ({ name: n === 1 ? 'ansvar:dev' : 'ansvar:personal', color: n === 1 ? '1d76db' : '5319e7', description: n === 1 ? 'Nanomol Dev eier PR-en (docs/prosjektansvar.md)' : 'Nanomol Personal eier PR-en (docs/prosjektansvar.md)' }) })
    expect(await synkEtiketter(github, REPO, regler)).toEqual(['ansvar:dev: uendret.', 'ansvar:personal: uendret.'])
    expect(sendt(kall)).toEqual([])
    expect(kall.some((k) => k.startsWith('DELETE') || k.includes('/labels?'))).toBe(false)
  })

  it('bruker regelfila når ingen regler er gitt, så den nye etiketten kommer med', async () => {
    const { github, kall } = falskGithub({ 'POST repos/peohol/nanomol/labels': {} })
    const alle = [...ETIKETTER, ...STATUS.keys()]
    expect(await synkEtiketter(github, REPO)).toEqual(alle.map((e) => `${e}: opprettet.`))
    expect(kall.filter((k) => k.startsWith('GET')).map((k) => decodeURIComponent(k.split('/labels/')[1]!))).toEqual(alle)
  })

  it('holder også statusetikettene like regelfila, uten å slette eller omdøpe noe', async () => {
    const regler = lesRegler(JSON.stringify({ prosjekter: { 'ansvar:dev': oppforing('Nanomol Dev') }, statusetiketter: { 'status:pauset': { navn: 'Pauset', farge: 'ededed', beskrivelse: 'På vent (docs/prosjektansvar.md)', sperrer: true } }, systemarkitekter: { peohol: 'Peder' } })) as Regler
    const sendtData: { sti: string; data: unknown }[] = []
    const fetch = async (url: string, init: { method: string; body?: string }) => {
      const sti = url.replace('https://api.github.com/', '')
      if (init.method !== 'GET') sendtData.push({ sti, data: JSON.parse(init.body!) })
      if (sti.endsWith('ansvar%3Adev')) return { ok: true, status: 200, text: async () => JSON.stringify({ name: 'ansvar:dev', color: '1d76db', description: 'Nanomol Dev eier PR-en (docs/prosjektansvar.md)' }) }
      if (sti.endsWith('status%3Apauset')) return { ok: true, status: 200, text: async () => JSON.stringify({ name: 'status:pauset', color: 'ededed', description: '' }) }
      return { ok: true, status: 200, text: async () => '{}' }
    }
    expect(await synkEtiketter(lagGithub({ token: 'x', fetch }), REPO, regler)).toEqual(['ansvar:dev: uendret.', `status:pauset: rettet etter ${REGLER_STI}.`])
    expect(sendtData).toEqual([{ sti: 'repos/peohol/nanomol/labels/status%3Apauset', data: { new_name: 'status:pauset', color: 'ededed', description: 'På vent (docs/prosjektansvar.md)' } }])
  })
})

describe('arbeidsflytene', () => {
  const flyt = les('.github/workflows/prosjektansvar.yml')
  const utloser = les('.github/workflows/prosjektansvar-utloser.yml')
  const etikettflyt = les('.github/workflows/prosjektetiketter.yml')
  const typer = (tekst: string, hendelse: string) => tekst.match(new RegExp(`${hendelse}:\\n(?:\\s+\\S.*\\n)*?\\s+types: \\[([^\\]]+)\\]`))?.[1]?.split(',').map((t) => t.trim())
  const PR_TYPER = ['opened', 'reopened', 'synchronize', 'edited', 'labeled', 'unlabeled', 'assigned', 'unassigned']

  it('den påkrevde kontrollen kjøres bare fra main: workflow_run og issues, aldri pull_request', () => {
    expect(flyt).toMatch(/^on:\n {2}workflow_run:\n {4}workflows: \['Prosjektansvar – utløser'\]\n {4}types: \[completed\]\n {2}issues:\n/m)
    expect(flyt).not.toMatch(/^\s*pull_request(_target)?\s*:/m)
    expect(typer(flyt, 'issues')).toEqual(expect.arrayContaining(['assigned', 'unassigned', 'labeled', 'unlabeled', 'deleted', 'transferred']))
  })

  it('sjekker bare ut main (ingen ref til PR-en), med minst mulig tilgang og ingen hemmeligheter', () => {
    expect(flyt).not.toMatch(/^\s*ref:/m)
    expect(flyt).toContain(`sparse-checkout: |\n            scripts/prosjektansvar.mjs\n            ${REGLER_STI}\n`)
    expect(flyt).toContain('persist-credentials: false')
    expect(flyt).toMatch(/^permissions:\n {2}checks: write\n {2}contents: read\n {2}issues: read\n {2}pull-requests: read\n {2}statuses: write\n\n/m)
    expect(flyt).not.toMatch(/secrets\.|pull_request_target|actions: write/)
    expect(flyt).toContain('run: node scripts/prosjektansvar.mjs\n')
    // Jobben selv heter ikke Prosjektansvar: navnet er check run-en skriptet skriver på PR-en.
    expect(flyt).not.toMatch(/^ {4}name: Prosjektansvar$/m)
  })

  it('etikettsynken kjører bare fra main når regelfila endres, og kan ikke gi «Prosjektansvar»', () => {
    expect(etikettflyt).toMatch(/^on:\n {2}push:\n {4}branches: \[main\]\n {4}paths: \['\.github\/prosjektansvar\.json'\]\n\n/m)
    expect(etikettflyt).not.toMatch(/pull_request|workflow_dispatch|merge_group|^\s*ref:/m)
    expect(etikettflyt).toMatch(/^permissions:\n {2}contents: read\n {2}issues: write\n\n/m)
    expect(etikettflyt).not.toMatch(/checks:|statuses:|write-all|secrets\./)
    expect(etikettflyt).toContain(`sparse-checkout: |\n            scripts/prosjektansvar.mjs\n            ${REGLER_STI}\n`)
    expect(etikettflyt).toContain('persist-credentials: false')
    expect(etikettflyt).toContain('run: node scripts/prosjektansvar.mjs etiketter\n')
    expect(etikettflyt).not.toMatch(new RegExp(`^\\s*(name: ${KONTROLLNAVN}|${KONTROLLNAVN}:)\\s*$`, 'm'))
    expect(finnEtterligning([{ sti: '.github/workflows/prosjektetiketter.yml', innhold: etikettflyt }])).toEqual([])
    // En PR som endrer den, får advarselen om at kontrollens egne filer er endret.
    expect(KONTROLLFILER).toContain('.github/workflows/prosjektetiketter.yml')
  })

  it('utløseren kjører ved alt på PR-en, men har ingen tilganger, sjekker ikke ut og heter noe annet', () => {
    expect(utloser).toMatch(/^name: Prosjektansvar – utløser$/m)
    expect(typer(utloser, 'pull_request')).toEqual(expect.arrayContaining(PR_TYPER))
    expect(utloser).toMatch(/^permissions: \{\}$/m)
    expect(utloser).not.toMatch(/checkout|\$\{\{|secrets\.|^ {4}name: Prosjektansvar$/m)
  })
})

describe('dokumentene sier det samme', () => {
  const ansvar = les('docs/prosjektansvar.md')
  const mal = les('.github/pull_request_template.md')
  const sakmal = les('.github/ISSUE_TEMPLATE/oppgave.md')
  const instrukser = les('docs/prosjektinstrukser.md')
  const standard = les('docs/chatgpt-pr-kontrollstandard.md')
  const agents = les('AGENTS.md')
  const blokker = [...instrukser.matchAll(/^## (Claude|ChatGPT) – (Nanomol \S+)\n[\s\S]*?```text\n([\s\S]*?)```/gm)]

  it('styringsdokumentet og malene nevner alle etikettene', () => {
    for (const e of ETIKETTER) {
      expect(ansvar).toContain(`\`${e}\``)
      expect(mal).toContain(`\`${e}\``)
      expect(sakmal).toContain(e)
    }
    expect(mal).toMatch(/## Ansvarlig prosjekt/)
    expect(mal).toMatch(/Avhengigheter/)
    expect(mal).toMatch(/utenfor/)
    expect(standard).toContain(oppramsing(ETIKETTER.map((e) => `\`${e}\``)))
    // Ingen styrende tekst sier lenger at det bare finnes tre prosjekter.
    for (const [navn, tekst] of Object.entries({ ansvar, mal, sakmal, instrukser, standard, agents })) {
      expect(tekst, navn).not.toMatch(/\b(tre|3) (prosjekt|prosjektområd|etikett)|alle tre prosjekt/i)
    }
  })

  it('beskriver hvordan et nytt prosjekt legges til uten nye unntak, og at skjæringstidspunktet står fast', () => {
    expect(ansvar).toMatch(/## 9\. Et nytt prosjektområde/)
    expect(ansvar).toMatch(/Skjæringstidspunktet er den eldste commiten på `main` som endret fila/)
    expect(ansvar).toContain('.github/workflows/prosjektetiketter.yml')
    expect(ansvar).toMatch(/sletter eller omdøper\s+aldri en etikett/)
  })

  it('gir Personal et eget styringsdokument med ansvarsgrenser, personvern og overleveringen av vaktplanen', () => {
    const personal = les('docs/personal.md')
    expect(personal).toMatch(/Eies av Nanomol Personal \(`ansvar:personal`\)/)
    for (const del of ['## 2. Ansvarsområdet', '## 3. Personvern', '## 4. Produktprinsipper', '## 5. Produktaksept og kontroll', '## 6. Vedtatte regler', '## 7. Første arbeidsløp: vaktplanen']) expect(personal).toContain(del)
    for (const krav of [/syntetiske ansatte/, /ikke\*\* fraværsgrunn, diagnoser, helseopplysninger/i, /systemarkitektrolle gir \*\*ikke i seg selv\*\* innsyn/, /håndhevet på serversiden/, /ingen personvern- eller arbeidstidsrettslig\s+godkjenning/i, /Ingen generell HR-plattform/, /beregnet forslag skal være\s+tydelig skilt fra den operative, publiserte planen/]) expect(personal).toMatch(krav)
    for (const premiss of [/Motsatte stillingsvekter for vakt 1 og vakt 2/, /prosent tilstedeværelse/, /avstand mellom\s+vakter/, /Overleger skal ha færre vakt 1\*\*, men ikke nødvendigvis færre vakter totalt/, /ikke et krav om eksakt algoritme/]) expect(personal).toMatch(premiss)
    expect(personal).toMatch(/peohol\/vaktplan/)
    expect(personal).toMatch(/arkiveres ikke nå/)
    expect(personal).toMatch(/Ingen vaktplankode eller produksjonsmigrasjoner/)
    // Lenket fra begge Personal-instruksene og fra fellesdokumentene.
    for (const b of blokker.filter((b) => b[2] === 'Nanomol Personal')) expect(b[3], b[1]).toContain('docs/personal.md')
    expect(ansvar).toContain('(personal.md)')
    expect(standard).toMatch(/### 3\.5 Ikke-kliniske personalfunksjoner/)
  })

  it('PR-malen begynner med sammendraget for mennesker, og AGENTS.md krever det', () => {
    expect(mal.trimStart()).toMatch(/^## Sammendrag\n/)
    const sammendrag = mal.split(/^## /m)[1]!
    for (const del of ['Hva er gjort', 'Hvorfor', 'menneskelig systemarkitekt']) expect(sammendrag).toContain(del)
    expect(agents).toMatch(/Øverst står et kort sammendrag for mennesker/)
    expect(ansvar).toMatch(/øverst\s+et kort sammendrag/)
  })

  it('PR-malen har avsnittet kontrollen leser arbeidsoppgaven fra, og ber om assignee, ikke navn', () => {
    expect(mal).toMatch(/^## Arbeidsoppgave\n/m)
    expect(mal).toMatch(/Refs #N/)
    expect(mal).toMatch(/Closes #N/)
    expect(mal).toMatch(/assignee/)
    expect(arbeidsoppgaver(mal, REPO)).toEqual([]) // den tomme malen viser ikke til noe
    expect(arbeidsoppgaver(mal.replace('- Refs #', '- Refs #477'), REPO)).toEqual([477])
  })

  it('styringsdokumentet beskriver begge aksene, overgangen, overføringen og Peders særskilte myndighet', () => {
    expect(ansvar).toContain(REGLER_STI)
    for (const del of ['Ansvarlig systemarkitekt', 'assignee', 'Overgang', 'Overføring', 'Ufordelt backlog er lov', 'Betrodd kjøring', 'prosjektansvar-utloser.yml', 'GitHub-ansvarlig']) expect(ansvar).toContain(del)
    expect(ansvar).toMatch(/tar bare han, uansett hvem som har oppgaven/)
    expect(ansvar).toMatch(/uavhengige fagkontrollen i Nanomol Fag/)
    for (const login of ARKITEKTER.keys()) expect(ansvar).toContain(`\`${login}\``)
  })

  it('pauseordningen står i AGENTS.md, styringsdokumentet, kontrollstandarden og malene', () => {
    for (const [navn, tekst] of Object.entries({ agents, ansvar, standard, mal, sakmal })) expect(tekst, navn).toContain(PAUSET)
    // Statusoversikten har pausede oppgaver, og sier ikke lenger at statusetiketter ikke trengs.
    expect(ansvar).not.toMatch(/trengs verken statusetiketter/)
    expect(ansvar).toMatch(/^\| Pauset \|/m)
    expect(ansvar).toContain('label%3Astatus%3Apauset')
    expect(ansvar).toContain('-label%3Astatus%3Apauset')
    expect(ansvar).toMatch(/### Pause/)
    const flat = ansvar.replace(/\s+/g, ' ')
    for (const del of ['uttrykkelig bestilling fra Peder', 'Draft alene betyr ikke', 'Automatiske oppfølgingsrunder', 'settes til Draft', 'er rød med tittelen «Pauset»']) expect(flat).toContain(del)
    expect(agents).toMatch(/uttrykkelig bestilling fra Peder/)
    expect(standard).toMatch(/pauset/)
    expect(standard).toMatch(/Automatiske oppfølgingsrunder/)
  })

  it('AGENTS.md og kontrollstandarden ruter kontrollen etter både etikett og assignee', () => {
    expect(agents).toMatch(/nøyaktig én assignee: systemarkitekten som har den/)
    expect(agents).toMatch(/Utled aldri personen fra en bots konto, PR-forfatteren eller fritekst/)
    expect(agents).toMatch(/eget prosjekts etikett og egen «GitHub-ansvarlig» som assignee/)
    expect(standard).toMatch(/\*\*både\*\* etiketten .* \*\*og\*\* prosjektets egen systemarkitekt som eneste assignee/)
    expect(standard).toMatch(/Mangler linjen, gjør prosjektet ingen ordinær kontroll/)
  })

  it('har én felles prosjektinstruks per prosjekt og agent, uten personlige varianter', () => {
    const navn = blokker.map((b) => `${b[1]} – ${b[2]}`)
    const prosjekter = [...PROSJEKTER.values()]
    expect(navn.sort()).toEqual(prosjekter.flatMap((p) => [`ChatGPT – ${p}`, `Claude – ${p}`]).sort())
    for (const [, agent, prosjekt, tekst] of blokker) {
      const egen = ETIKETTER.find((e) => PROSJEKTER.get(e) === prosjekt)!
      expect(tekst, `${agent} ${prosjekt}`).toContain('docs/prosjektansvar.md')
      if (agent === 'Claude') {
        expect(tekst, `${agent} ${prosjekt}`).toContain(`Etiketten dette prosjektet eier: ${egen}`)
        for (const annen of ETIKETTER.filter((e) => e !== egen)) expect(tekst, `${agent} ${prosjekt}`).not.toContain(`eier: ${annen}`)
        for (const del of ['ANSVAR', 'IKKE DITT ANSVAR', 'ARBEIDSDELING', 'LES', 'OPPGAVER OG PR-ER FRA ANDRE PROSJEKTER']) {
          expect(tekst, `${agent} ${prosjekt}: ${del}`).toMatch(new RegExp(`^${del}$`, 'm'))
        }
      } else {
        // ChatGPT-instruksene (Peder 19.11.2026) bruker Markdown-overskrifter og navngir egen etikett under ANSVAR.
        const ansvar = tekst!.match(/^## ANSVAR\n([\s\S]*?)^## /m)?.[1] ?? ''
        expect(ansvar, `${agent} ${prosjekt}`).toContain(`prosjektetiketten \`${egen}\``)
        for (const annen of ETIKETTER.filter((e) => e !== egen)) expect(tekst, `${agent} ${prosjekt}`).not.toContain(`prosjektetiketten \`${annen}\``)
        for (const del of ['ANSVAR', 'ARBEIDSDELING', 'LES', 'PR-KONTROLL', 'GRENSER']) {
          expect(tekst, `${agent} ${prosjekt}: ${del}`).toMatch(new RegExp(`^## ${del}$`, 'm'))
        }
      }
      // Ingen GitHub-bruker som identitet i selve instruksen (repoet peohol/nanomol er greit).
      for (const login of ARKITEKTER.keys()) expect(tekst, `${agent} ${prosjekt}`).not.toMatch(new RegExp(`${login}(?!/)`))
    }
  })

  it('lar Claude kreve et tildelt Issue og aldri gjette personen', () => {
    const claude = blokker.filter((b) => b[1] === 'Claude').map((b) => b[3]!)
    expect(claude).toHaveLength(PROSJEKTER.size)
    for (const tekst of claude) {
      expect(tekst).toMatch(/^OPPGAVE OG ANSVARLIG$/m)
      expect(tekst).toMatch(/Ingen implementering uten et GitHub Issue med prosjektetiketten og nøyaktig én assignee/)
      expect(tekst).toMatch(/Utled den aldri fra en bots konto, PR-forfatteren eller navn i teksten/)
      expect(tekst).toMatch(/«Arbeidsoppgave»/)
    }
  })

  it('lar ChatGPT bare kontrollere egen kombinasjon av etikett og systemarkitekt, og aldri en PR uten gyldig merking', () => {
    const chatgpt = blokker.filter((b) => b[1] === 'ChatGPT').map((b) => b[3]!)
    expect(chatgpt).toHaveLength(PROSJEKTER.size)
    for (const tekst of chatgpt) {
      expect(tekst).toMatch(/Gjennomfør ordinær kontroll bare for `ansvar:\S+` med angitt GitHub-ansvarlig som eneste assignee/)
      expect(tekst).toMatch(/ugyldig merking, feil assignee, motstridende Issue eller rød «Prosjektansvar»/)
      expect(tekst).toMatch(/Mangler linjen «GitHub-ansvarlig», ikke kontroller eller slå sammen PR-er/)
      expect(tekst).toMatch(/kontrolleres ikke parallelt/)
      expect(tekst).toMatch(/overført fra en annen systemarkitekt skal kontrolleres fullstendig på gjeldende HEAD/)
      // Den administrative kommentaren: bare når Issue-et entydig tilhører eget prosjekt og egen systemarkitekt, uten vurdering.
      expect(tekst).toMatch(/Issue-et entydig tilhører/)
      expect(tekst).toMatch(/administrativ/)
      expect(tekst).toMatch(/«Tilbakemelding fra ChatGPT»/)
      expect(tekst).toMatch(/«Prosjektansvar» er grønne/)
    }
    // Det samme står i styringsdokumentet og kontrollstandarden.
    expect(ansvar).toMatch(/\*\*Administrativ kommentar:\*\*/)
    expect(ansvar).toMatch(/Forbudet mot\s+å kontrollere andre eieres PR-er gjelder uendret/)
    expect(standard).toMatch(/kort administrativ kommentar/)
  })

  it('gir hver systemarkitekt en ferdig personlinje til ChatGPT-prosjektene', () => {
    for (const login of ARKITEKTER.keys()) expect(instrukser).toContain(`\`\`\`\nGitHub-ansvarlig: ${login}\n\`\`\``)
  })

  it('bevarer den uavhengige kontrollen av fagsidene i Nanomol Fag og Peders myndighet', () => {
    const fag = instrukser.match(/^## Claude – Nanomol Fag\n[\s\S]*?```text\n([\s\S]*?)```/m)?.[1] ?? ''
    expect(fag).toMatch(/Kurator og Kontrollør har aldri direkte kontakt/)
    expect(fag).toMatch(/Kontrolløren sjekker de sentrale påstandene mot kildene selv/)
    expect(fag).toMatch(/Hver tråd bruker bare sin egen nøkkel/)
    expect(fag).toMatch(/Peder er fagansvarlig, uansett hvem som har oppgaven/)
    const chatgptFag = instrukser.match(/^## ChatGPT – Nanomol Fag\n[\s\S]*?```text\n([\s\S]*?)```/m)?.[1] ?? ''
    expect(chatgptFag).toMatch(/erstatter ikke/)
    expect(chatgptFag).toMatch(/samtalen med systemarkitekten i dette prosjektet, som er en ikke-offentlig kanal, aldri i GitHub og uten å påvirke den pågående blindkontrollen/)
    expect(chatgptFag).toMatch(/Er systemarkitekten en annen enn Peder, be om at bekymringen bringes videre til fagansvarlig Peder utenom GitHub/)
    expect(ansvar).toMatch(/\*\*Alvorlige faglige bekymringer\.\*\*[\s\S]*aldri i GitHub[\s\S]*videre til Peder/)
    const chatgptVerktoy = instrukser.match(/^## ChatGPT – Nanomol Verktøy\n[\s\S]*?```text\n([\s\S]*?)```/m)?.[1] ?? ''
    expect(chatgptVerktoy).toMatch(/teknisk PR-godkjenning, uavhengig klinisk vurdering, formell klinisk godkjenning og aktivering i appen/)
    expect(ansvar).toMatch(/\*\*Fire separate beslutninger\.\*\*/)
    expect(standard).toMatch(/formell klinisk godkjenning, aktivering i appen/)
    const verktoy = instrukser.match(/^## Claude – Nanomol Verktøy\n[\s\S]*?```text\n([\s\S]*?)```/m)?.[1] ?? ''
    expect(verktoy).toMatch(/Nye kliniske regler krever eksakt godkjenning/)
  })

  it('gir Personal personvernreglene i begge instruksene, og lar de andre prosjektene vise dit', () => {
    const blokk = (agent: string, prosjekt: string) => blokker.find((b) => b[1] === agent && b[2] === prosjekt)?.[3] ?? ''
    const claude = blokk('Claude', 'Nanomol Personal')
    expect(claude).toMatch(/^PERSONVERN \(viktigst\)$/m)
    expect(claude).toMatch(/Aldri reelle ansattlister, vaktplaner, fraværsopplysninger/)
    expect(claude).toMatch(/appens systemarkitektrolle gir ikke i seg selv innsyn/)
    expect(claude).toMatch(/blir ikke Verktøys fordi den har en beregningsmotor/)
    expect(claude).toMatch(/skill den ut som et GitHub Issue med etiketten ansvar:dev/)
    const chatgpt = blokk('ChatGPT', 'Nanomol Personal')
    expect(chatgpt).toMatch(/^## PERSONVERN OG PRODUKTKONTROLL$/m)
    expect(chatgpt).toMatch(/Skill alltid mellom teknisk PR-godkjenning, produktaksept og godkjenning for bruk med reelle personalopplysninger/)
    expect(chatgpt).toMatch(/uavhengig fasit/)
    // De andre instruksene sier at personalfunksjonene hører til Personal.
    for (const [, agent, prosjekt, tekst] of blokker.filter((b) => b[2] !== 'Nanomol Personal')) expect(tekst, `${agent} ${prosjekt}`).toContain('Nanomol Personal')
    expect(blokk('Claude', 'Nanomol Dev')).toContain('ansvar:fag, ansvar:verktoy eller ansvar:personal')
  })
})
