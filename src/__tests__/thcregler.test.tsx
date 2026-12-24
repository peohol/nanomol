// @vitest-environment jsdom
/**
 * THC-syrereglene, prøvd i en nettleser i minnet: oversikten, kommentarene og
 * simulatoren. De står i redigeringen på fortolkningssiden for THC-syre i urin
 * (`#/fortolkning/ircak/rediger`), lest etter koden, og ikke på fagsiden for
 * THC. Simulatoren fortolker med den samme motoren og de samme komponentene
 * som fortolkningsmodulen (`thcsteg.test.tsx`), med reglene som vises.
 */
import { STOFFREGISTER } from '../domain/stoffregister'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { Stoffside } from '../components/stoffside/Stoffside'
import { FaginnholdskildeProvider } from '../components/stoffside/Faginnholdskilde'
import { Thcregler } from '../components/regler/Thcregler'
import { Fortolkningsredigering } from '../components/regler/Fortolkningsredigering'
import { TipsLag } from '../components/Tips'
import { OUS_KATALOG } from '../domain/ouskatalog'
import { THC_ANALYTT } from '../domain/ouskatalog'
import { fortolkThc, tomThcInndata } from '../domain/thcMotor'
import {
  kommentarerFor,
  THC_FELLES_SETNINGER,
  THC_SITUASJONER,
  THC_SITUASJONSINFO,
  THC_TEKSTBOLKER,
} from '../domain/thcTekster'
import { eksempelkommentar } from '../domain/thcVisning'
import { Samtidighetskonflikt, type Faginnholdslager } from '../faginnhold/lagring'
import type { Faginnholdsleser } from '../faginnhold/lesing'
import type { ThcRegelsettutgave } from '../faginnhold/thcregler'
import { THC_MODELL, THC_REGELSETT, THC_TEKSTER, thcRegelsettutgave } from './hjelp/thcgrunnlag'
import { falskLeser } from './hjelp/falskleser'

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  Element.prototype.scrollIntoView ??= function () {}
  window.scrollTo = () => {}
})

afterEach(cleanup)

const katalog = OUS_KATALOG

/** Fagsiden for THC, med THC-syreregelsettet i databasen. Gir leseren tilbake. */
function visSide(): Faginnholdsleser {
  const leser = falskLeser({ lesThcRegelsett: vi.fn(async () => thcRegelsettutgave()) })
  render(
    <TipsLag>
      <FaginnholdskildeProvider kilde={{ leser, lager: {} as Faginnholdslager, kanRedigere: false }}>
        <Stoffside stoff="thc" register={STOFFREGISTER} onLukk={vi.fn()} />
      </FaginnholdskildeProvider>
    </TipsLag>,
  )
  return leser
}

/** Redigeringen på fortolkningssiden for THC-syre i urin. Gir leseren tilbake. */
function visRedigering(lager = {} as Faginnholdslager): Faginnholdsleser {
  const leser = falskLeser({ lesThcRegelsett: vi.fn(async () => thcRegelsettutgave()) })
  render(
    <TipsLag>
      <FaginnholdskildeProvider kilde={{ leser, lager, kanRedigere: true }}>
        <Fortolkningsredigering fortolkning={THC_ANALYTT} katalog={katalog} onPublisert={vi.fn()} onAvslutt={vi.fn()} />
      </FaginnholdskildeProvider>
    </TipsLag>,
  )
  return leser
}

function visRegler(utgave: ThcRegelsettutgave = thcRegelsettutgave()) {
  render(
    <TipsLag>
      <Thcregler utgave={utgave} redigerer={false} />
    </TipsLag>,
  )
}

const gruppe = (navn: string) => within(screen.getByRole('group', { name: navn }))

describe('THC-syrereglene', () => {
  it('står i redigeringen på fortolkningssiden for THC-syre, og ikke på fagsiden for THC', async () => {
    const redigering = visRedigering()
    const overskrift = await screen.findByRole('heading', { level: 2, name: 'Fortolkningsregler' })
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Fortolkning av THC-syre i urin')
    // Den eneste delen av reglene står åpen.
    expect(overskrift.closest('section')?.id).toBe('panel-fortolkning')
    expect(screen.getByRole('button', { name: 'Fortolkningsregler' }).getAttribute('aria-expanded')).toBe('true')
    // Reglene leses etter koden, som utkast.
    expect(redigering.lesThcRegelsett).toHaveBeenCalledWith('utkast')
    expect(vi.mocked(redigering.finnIntervallregelsett).mock.calls.map(([kode]) => kode)).toContain('IRCAK')
    cleanup()

    const fagside = visSide()
    expect((await screen.findByRole('heading', { level: 1 })).textContent).toBe('THC')
    await screen.findByText(/^Denne siden har ikke fått faginnhold ennå/)
    expect(screen.queryByRole('heading', { level: 2, name: /Fortolkningsregler/ })).toBeNull()
    expect(fagside.lesThcRegelsett).not.toHaveBeenCalled()
  })

  it('lagrer alt i ett kall, sier fra på siden ved en konflikt, og forkaster hele redigeringen ved «Forkast»', async () => {
    const user = userEvent.setup()
    // Noen andre har lagret i mellomtiden; ingenting av det brukeren endret, er lagret.
    const lagreThcRegelsett = vi.fn<Faginnholdslager['lagreThcRegelsett']>(async () => {
      throw new Samtidighetskonflikt(4, 3)
    })
    const leser = visRedigering({ lagreThcRegelsett } as unknown as Faginnholdslager)
    await user.click(await screen.findByRole('button', { name: 'Rediger reglene' }))
    const skjema = within(screen.getByRole('form', { name: 'Rediger: Fortolkningsreglene for THC-syre i urin' }))
    const intro = skjema.getByRole('textbox', { name: 'Introsetning' })
    await user.type(intro, ' Syntetisk.')
    const varsel = skjema.getByRole('textbox', { name: 'Varsel ved mer enn (dager mellom prøvene)' })
    await user.clear(varsel)
    await user.type(varsel, '21')
    await user.click(skjema.getByRole('button', { name: 'Lagre utkast' }))

    expect(lagreThcRegelsett).toHaveBeenCalledOnce()
    const [objekt, revisjon, innhold, kommentarer] = lagreThcRegelsett.mock.calls[0]!
    expect([objekt, revisjon, innhold.varsel_dager_mellom]).toEqual(['thc-regelsett', 3, 21])
    expect(kommentarer.map((k) => k.id)).toEqual(['thc-introsetning'])
    expect(await skjema.findByText(/Noen andre har lagret reglene mens du redigerte/)).toBeTruthy()
    expect(skjema.getByRole('button', { name: 'Sammenlign med deres' })).toBeTruthy()
    // Siden sier også fra, så reglene kan hentes på nytt om brukeren forkaster sitt.
    expect(screen.getByText('Noen andre har endret reglene mens du redigerte. Ingenting er skrevet over.')).toBeTruthy()
    // Det brukeren skrev, står fortsatt.
    expect(skjema.getByRole('textbox', { name: 'Varsel ved mer enn (dager mellom prøvene)' })).toHaveProperty('value', '21')

    // Ingenting ble lagret, så «Forkast mine endringer» forkaster alt brukeren endret, og det nyeste kan hentes.
    await user.click(skjema.getByRole('button', { name: 'Forkast mine endringer' }))
    expect(screen.queryByRole('form')).toBeNull()
    expect(lagreThcRegelsett).toHaveBeenCalledOnce()
    const lest = vi.mocked(leser.lesThcRegelsett).mock.calls.length
    await user.click(screen.getByRole('button', { name: 'Hent nyeste utgave' }))
    await vi.waitFor(() => expect(vi.mocked(leser.lesThcRegelsett).mock.calls.length).toBeGreaterThan(lest))
  })

  it('oppsummerer reglene og viser grensene, marginene og kurvene hvert bruksmønster avgjøres av', () => {
    visRegler()
    expect(document.querySelector('.skuff__oppsummering')?.textContent).toBe('3 nivåer · Standardmargin 90 %')
    const grenser = [...document.querySelectorAll('.regler__grense')].map((g) => g.textContent)
    expect(grenser).toEqual([
      'Nivå «lav»under 20',
      'Nivå «middels høy»20–40',
      'Nivå «høy»40 eller mer',
      'SikkerhetsmarginerIngen · 90 % · 99 %',
      'Standard90 %',
      'Måleusikkerhet THC-syre20 %',
      'Kreatinin5 %',
      'Under cut-off50 % høyere',
      'Varsel ved mer enn30 dager',
      'Kort tid ved færre enn3 dager',
    ])
    expect(document.querySelector('.regler__monstre')?.textContent).toBe(
      'Kronisk brukOver den gule kurven («Moderat utskillelse»): kan ikke fastslås. ' +
        'Over den røde («Treg utskillelse»): nytt inntak.' +
        'EnkeltinntakOver den grønne kurven («Normal utskillelse»): kan ikke fastslås. ' +
        'Over den gule («Moderat utskillelse»): nytt inntak.',
    )
  })

  it('viser de felles setningene, og hver kommentar ferdig satt sammen med når den brukes', () => {
    visRegler()
    const punkter = [...document.querySelectorAll('.regeltekst')]
    expect(punkter).toHaveLength(THC_FELLES_SETNINGER.length + THC_SITUASJONER.length + 1)
    THC_FELLES_SETNINGER.forEach((nokkel, i) => {
      expect(punkter[i]!.querySelector('.regeltekst__nummer')?.textContent).toBe(THC_TEKSTBOLKER[nokkel].tittel)
      expect(punkter[i]!.querySelector('.kommentartekst')?.textContent).toBe(THC_TEKSTER[nokkel])
    })
    THC_SITUASJONER.forEach((situasjon, i) => {
      const punkt = punkter[THC_FELLES_SETNINGER.length + i]!
      expect(punkt.querySelector('.regeltekst__nummer')?.textContent).toBe(THC_SITUASJONSINFO[situasjon].tittel)
      expect([...punkt.querySelectorAll('.kommentartekst')].map((k) => k.textContent)).toEqual(
        kommentarerFor(situasjon).map((nokkel) => eksempelkommentar(THC_REGELSETT, THC_TEKSTER, nokkel)),
      )
    })
    // Nivåene som deler en kommentar, står over den.
    const nytt = punkter[THC_FELLES_SETNINGER.length + THC_SITUASJONER.indexOf('nytt_inntak')]!
    expect([...nytt.querySelectorAll('.thc-kommentar__niva')].map((n) => n.textContent)).toEqual([
      'Lav og middels høy',
      'Høy',
    ])
    // Kort tid gir den samme kommentaren for alle nivåer, vist med det første, og spørsmålsetningen sist.
    const kortTid = punkter[THC_FELLES_SETNINGER.length + THC_SITUASJONER.indexOf('kort_tid')]!
    expect(kortTid.querySelector('.kommentartekst')?.textContent).toBe(
      `THC-syre, et omdannelsesprodukt av cannabis, er påvist i lav konsentrasjon. ${THC_TEKSTER.kort_tid} ` +
        THC_TEKSTER.sporsmalsetning,
    )
  })

  it('fortolker i simulatoren med reglene siden viser, og sier hvilke bolker kommentaren består av', async () => {
    const user = userEvent.setup()
    visRegler()
    await user.click(screen.getByRole('button', { name: 'Fortolkningsregler' }))
    await user.click(screen.getByRole('button', { name: 'Prøv reglene' }))
    await user.type(gruppe('Forrige prøve').getByRole('textbox', { name: 'IRCAK' }), '120')
    await user.type(gruppe('Forrige prøve').getByLabelText('Prøvedato'), '2026-02-01')
    await user.type(gruppe('Denne prøven').getByRole('textbox', { name: 'IRCAK' }), '80')
    await user.type(gruppe('Denne prøven').getByLabelText('Prøvedato'), '2026-02-08')

    const forventet = fortolkThc(
      {
        ...tomThcInndata(THC_REGELSETT),
        forrigeVerdi: '120',
        forrigeDato: '2026-02-01',
        aktuellVerdi: '80',
        aktuellDato: '2026-02-08',
      },
      THC_MODELL,
    )
    if (forventet.type !== 'kommentar') throw new Error('Tilfellet skal gi en kommentar.')
    const simulator = within(document.querySelector<HTMLElement>('.simulator')!)
    expect(simulator.getByText(forventet.kommentar)).toBeTruthy()
    expect(simulator.getByRole('status').textContent).toBe(
      `Satt sammen av: ${forventet.bolker.map((b) => THC_TEKSTBOLKER[b].tittel).join(', ')}.`,
    )
    // Kurvene og forklaringen står som i modulen, men det er ingenting å kopiere.
    expect(simulator.getByText('Forklaring')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Kopier/ })).toBeNull()

    await user.click(simulator.getByRole('button', { name: 'Nullstill' }))
    expect(gruppe('Denne prøven').getByRole('textbox', { name: 'IRCAK' })).toHaveProperty('value', '')
  })

  it('viser feilene i stedet for reglene når regelsettet ikke består kontrollen', () => {
    visRegler(thcRegelsettutgave({ regler: { ...THC_REGELSETT, varsel_dager_mellom: 0 } }))
    expect(document.querySelector('.skuff__oppsummering')?.textContent).toBe('Reglene er ikke gyldige')
    expect(document.querySelector('.mangelliste')?.textContent).toMatch(/helt antall døgn/)
    expect(screen.queryByRole('button', { name: 'Prøv reglene' })).toBeNull()
  })
})
