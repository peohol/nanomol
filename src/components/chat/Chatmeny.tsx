import { useCallback, useEffect, useId, useMemo, useRef, useState, type FocusEvent, type ReactNode } from 'react'
import { useAvatarlenker } from '../../auth/avatarer'
import { hentInnstilling, lagreSisteValg, lengdeinnstilling } from '../../auth/innstillinger'
import { useProfil } from '../../auth/okt'
import { motpartnavn, sokIDirektesamtaler, ulesteDirekte } from '../../direktemeldinger/modell'
import { direktemeldingene, useDirekte, type Direktemeldinger } from '../../direktemeldinger/useDirekte'
import { gruppeadresse, type Rute, type Samtalenokkel } from '../../domain/rute'
import { alleUleste, sokISamtaler, useGruppesamtaler, type Gruppesamtale } from '../../gruppechat/samtaler'
import { useGruppechat } from '../../gruppechat/useGruppechat'
import { useGrupper } from '../../grupper/kilde'
import type { Gruppesymbol as Gruppesymbolet } from '../../grupper/symbol'
import { useEscapelag } from '../../hooks/lagstakk'
import { useKantmeny } from '../../hooks/useKantmeny'
import { useBevart } from '../../oppdatering/Bevaring'
import { merketall } from '../../varsler/modell'
import { Gruppechat, type Chatgruppe } from '../grupper/Gruppechat'
import { erBeroring } from '../grupper/gruppechatvisning'
import { Gruppesymbol, symbollenke, useGruppesymbollenker } from '../grupper/Gruppesymbol'
import { Button, Knappelenke } from '../Button'
import { Kanthandtak, maalLengde, useDrattLengde } from '../Kanthandtak'
import { Ikon } from '../ikon/Ikon'
import { Lukkeknapp } from '../Lukkeknapp'
import { ToppmenyInnhold } from '../toppmeny/Toppmenykilde'
import { CHATIKON, chatknappnavn, samtaletid, ulesteTekst } from './chatvisning'
import { Chatinnstillinger, useHarChatinnstillinger } from './Chatinnstillinger'
import { Direktevisning, NyDirektemelding, Personbilde } from './Direktemeldinger'
import { lyttEtterChatbeskjed, meldChatstatus } from './chatstyring'
import { TilSamtalene } from './TilSamtalene'
import '../../styles/chat.css'
import { Ventefelt } from '../venting/Ventefelt'

/** Hvordan menyen står, på rotelementet, så resten av appen kan gi plass: `lukket` for boblen, `apen` for panelet. */
const ROTMERKE = 'chatmeny'

/** Bredden brukeren har dratt menyen til, på rotelementet; `chat.css` holder den innenfor grensene. */
const BREDDEVARIABEL = '--chatbredde'

/** Brukerinnstillingene menyen følger, som diskusjonsmenyen. */
export const CHAT_APEN = 'chat.apen'
export const CHAT_BREDDE = 'chat.bredde'
const BREDDE = lengdeinnstilling(CHAT_BREDDE)
const lagreApen = lagreSisteValg<boolean>(CHAT_APEN)

const settBredde = (bredde: number | null) => {
  const stil = document.documentElement.style
  if (bredde === null) stil.removeProperty(BREDDEVARIABEL)
  else stil.setProperty(BREDDEVARIABEL, `${bredde}px`)
}

/**
 * Navnet på menyen og helsiden. Står ikke synlig: gruppene og samtalene sier
 * selv hva menyen er (Peder 19.11.2026), men skjermlesere får det som navn
 * og overskrift.
 */
const TITTEL = 'Grupper og samtaler'

/** Det oversikten i menyen viser: lista, «Ny chat» eller innstillingene bak ⚙. */
type Oversiktsvisning = 'liste' | 'ny' | 'innstillinger'

/** Så lenge fokus venter på en samtale som hentes, før det gir opp. */
const VENT_PA_FOKUS_MS = 10_000

/**
 * Chatmenyen (docs/gruppechat.md, «Chatmenyen»): gruppene og samtalene til den innloggede i venstre kant, og den
 * samme chatten som helside på `#/chat`.
 *
 * 1. Lukket står den på brede flater som en rund boble i venstre kant, under
 *    toppmenyen, med tallet på uleste. På smale flater er inngangen
 *    chatknappen i toppmenyen (`Chatknapp`), og menyen fyller skjermen.
 * 2. Åpen er den et panel langs venstre kant, som resten av appen gir plass
 *    til (`--chatplass`). Øverst «Samtaler»: én liste med gruppechattene og
 *    direktesamtalene, nyeste aktivitet først, med søk. Gruppene selv har
 *    sitt eget menyvalg (Peder 20.11.2026), ikke en liste her. Når direktemeldingene er slått på (D5,
 *    docs/direktemeldinger-personvern.md), står «Ny chat» ved overskriften.
 *    Innstillingene for chatten (`Chatinnstillinger`) ligger bak ⚙ nederst
 *    til høyre, de samme som i fanen Chat under Innstillinger. En valgt
 *    samtale vises i panelet, med «Til alle samtaler» tilbake. Panelet kan
 *    dras bredere i høyre kant, og står åpent til det lukkes, også fra side
 *    til side og maskin til maskin (`chat.apen`, `chat.bredde`).
 * 3. «Utvid» gir helsiden `#/chat` (med samtalen i adressen), med lista og
 *    samtalen side om side. Det er den samme komponenten og den samme
 *    tilstanden, ikke en kopi: valgt samtale, søk, utkast og meldinger følger
 *    med. «Gjenopprett» og Escape går tilbake til siden brukeren var på, med
 *    menyen åpen på samme samtale.
 *
 * Escape (lagstakken, docs/navigasjon.md): på helsiden gjenoppretter den; i menyen på
 * brede flater slipper den fokus og lar menyen stå; på smale lukker den.
 * Hovedmenyen parkerer menyen (`chat.css`) uten å endre noe i den.
 *
 * Å åpne menyen merker ingenting lest. En samtale merkes lest av
 * `Gruppechat` når den vises, vinduet er synlig og bunnen er nådd.
 */
export function Chatmeny({
  rute,
  gaaTil,
  opp,
}: {
  rute: Rute
  gaaTil: (rute: Rute, valg?: { erstatt?: boolean }) => void
  /** Ut av helsiden, til siden den ligger over (`domain/hierarki.ts`). */
  opp: () => void
}) {
  const meg = useProfil()
  const grupper = useGrupper()
  const aktivert = grupper.chat_aktivert
  const { samtaler, kjent } = useGruppesamtaler(meg.id, aktivert)

  const helside = rute.side === 'chat'
  const [apen, setApen] = useBevart('chat/apen', false)
  const [mobilApen, setMobilApen] = useBevart('chat/mobil', false)
  const [valgt, setValgt] = useBevart<Samtalenokkel | null>('chat/samtale', null)
  const [visning, setVisning] = useBevart<Oversiktsvisning>('chat/visning', 'liste')
  const { lengde: bredde, endrer: endrerBredde, sett: lagreNyBredde } = useDrattLengde('chat/bredde', BREDDE)
  const [fokus, setFokus] = useState(false)
  const meny = useRef<HTMLElement>(null)

  // Om menyen står åpen, følger brukeren. Til det er hentet, gjelder det som stod,
  // og har brukeren åpnet eller lukket den i mellomtiden, vinner det.
  const endretHer = useRef(false)
  useEffect(() => {
    void hentInnstilling(CHAT_APEN).then(
      (lagret) => typeof lagret === 'boolean' && !endretHer.current && setApen(lagret),
      () => undefined,
    )
  }, [setApen])

  const settApen = useCallback(
    (ny: boolean) => {
      endretHer.current = true
      setApen(ny)
      void lagreApen(ny).catch(() => undefined)
    },
    [setApen],
  )

  // På helsiden er adressen fasit for samtalen som er valgt.
  // Samme samtale er samme nøkkel, også når ruten er lest på nytt.
  const adressetype = rute.side === 'chat' ? rute.samtale?.type : undefined
  const adresseid = rute.side === 'chat' ? rute.samtale?.id : undefined
  const adressensSamtale = useMemo<Samtalenokkel | null | undefined>(
    () => (!helside ? undefined : adressetype && adresseid ? { type: adressetype, id: adresseid } : null),
    [helside, adressetype, adresseid],
  )
  useEffect(() => {
    if (adressensSamtale !== undefined) setValgt(adressensSamtale)
  }, [adressensSamtale, setValgt])
  const vistSamtale = adressensSamtale !== undefined ? adressensSamtale : valgt

  const vist = helside || apen || mobilApen
  const direkte = useDirekte(meg.id, aktivert, vist)
  const uleste = alleUleste(samtaler) + ulesteDirekte(direkte.samtaler)

  useEffect(() => {
    settBredde(bredde)
    return () => settBredde(null)
  }, [bredde])

  // Resten av appen gir plass til boblen, og til panelet når det står åpent.
  useEffect(() => {
    if (!aktivert) return
    const rot = document.documentElement
    rot.dataset[ROTMERKE] = apen && !helside ? 'apen' : 'lukket'
    return () => {
      delete rot.dataset[ROTMERKE]
    }
  }, [aktivert, apen, helside])

  // Chatknappen i toppmenyen viser det samme.
  useEffect(() => {
    meldChatstatus({ finnes: aktivert, mobilApen, uleste })
  }, [aktivert, mobilApen, uleste])
  useEffect(() => () => meldChatstatus({ finnes: false, mobilApen: false, uleste: 0 }), [])
  // Direktemeldingene for resten av appen (fanen Chat i Innstillinger).
  useEffect(() => direktemeldingene.sett(direkte.pa ? direkte : null), [direkte])
  useEffect(() => () => direktemeldingene.sett(null), [])

  // Chat og diskusjoner samtidig bare når siden mellom dem får plass.
  useKantmeny('chat', aktivert && apen && !helside, () => settApen(false))

  /**
   * Der fokus går når en samtale åpnes: skrivefeltet, eller meldingslista der det
   * ikke kan skrives. På berøringsskjerm lista, så tastaturet ikke dekker meldingene.
   */
  const samtalefokus = () => (erBeroring() ? ['.chatsamtale .chatlogg'] : ['.chatsamtale .chatfelt', '.chatsamtale .chatlogg'])

  /** Smal flate: chatknappen står i toppmenyen (se `chat.css`). */
  const smal = () => document.querySelector<HTMLElement>('.chatknapp')?.checkVisibility?.() === true

  /** Fokus som venter på at samtalen er hentet; kallet stopper ventingen. */
  const venter = useRef<(() => void) | null>(null)
  useEffect(() => () => venter.current?.(), [])

  /**
   * Fokus til `velger` i menyen når den er tegnet på nytt: med flere velgere
   * den første som står synlig, i den rekkefølgen de er gitt. Med `vent`
   * venter det på målet (en samtale som hentes først, står i «laster») i
   * høyst `VENT_PA_FOKUS_MS`, og gir opp om brukeren har flyttet fokus selv.
   *
   * Fokus appen selv setter i panelet, gjør menyen til et lag også når den ble
   * åpnet med pekeren: Escape slipper da fokus og rører ikke siden bak (D7).
   */
  const flyttFokus = useCallback((velger: string | readonly string[], vent = false) => {
    venter.current?.()
    const finn = () =>
      [velger]
        .flat()
        .map((v) => meny.current?.querySelector<HTMLElement>(v))
        .find((el) => el && el.checkVisibility?.() !== false)
    const gi = (maal: HTMLElement) => {
      maal.focus()
      if (maal.closest('.chatpanel') && document.activeElement === maal) setFokus(true)
    }
    requestAnimationFrame(() => {
      const maal = finn()
      if (maal) return gi(maal)
      const aktiv = document.activeElement as HTMLElement | null
      if (meny.current?.contains(aktiv)) aktiv?.blur()
      const rot = meny.current
      if (!vent || !rot) return
      const fra = document.activeElement
      const stopp = () => {
        observator.disconnect()
        clearTimeout(tid)
        if (venter.current === stopp) venter.current = null
      }
      const observator = new MutationObserver(() => {
        if (document.activeElement !== fra) return stopp()
        const funnet = finn()
        if (funnet) {
          stopp()
          gi(funnet)
        }
      })
      const tid = setTimeout(stopp, VENT_PA_FOKUS_MS)
      observator.observe(rot, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'class'] })
      venter.current = stopp
    })
  }, [])

  /** Åpner menyen der den står: over siden på smale flater, ellers ved siden av den. */
  const apne = useCallback(() => {
    if (smal()) setMobilApen(true)
    else settApen(true)
  }, [setMobilApen, settApen])

  /** Lukkeknappen: helt lukket. Fra helsiden går den også til siden helsiden ligger over. */
  const lukk = () => {
    settApen(false)
    setMobilApen(false)
    setFokus(false)
    if (helside) opp()
    else flyttFokus('.chatboble')
  }

  /** Fra helsiden til siden brukeren kom fra, med menyen åpen på samme samtale. */
  const gjenopprett = () => {
    if (aktivert) apne()
    opp()
    flyttFokus(vistSamtale ? '.chatsamtale__tilbake' : '.chatpanel__lukk')
  }

  /** Utvid: helsiden, med samtalen som står åpen. */
  const utvid = () => {
    gaaTil({ side: 'chat', ...(vistSamtale && { samtale: vistSamtale }) })
    flyttFokus('.chatpanel__gjenopprett')
  }

  /** Escape i menyen: slipper fokus på brede flater, lukker på smale. */
  const slipp = () => {
    setMobilApen(false)
    setFokus(false)
    ;(document.activeElement as HTMLElement | null)?.blur()
  }

  useEscapelag(helside, gjenopprett, meny)
  useEscapelag(!helside && (fokus || mobilApen), slipp, meny)

  // «Ny chat» og ⚙ bare så lenge det de viser, finnes.
  const harInnstillinger = useHarChatinnstillinger()
  const vises: Oversiktsvisning =
    (visning === 'ny' && direkte.pa) || (visning === 'innstillinger' && harInnstillinger) ? visning : 'liste'
  /** Fra «Ny chat» eller ⚙ tilbake til lista, med fokus på knappen brukeren kom fra. */
  const tilOversikten = () => {
    setVisning('liste')
    flyttFokus(vises === 'ny' ? '.chatsamtaler__ny' : '.chatpanel__innstillinger')
  }
  useEscapelag(vist && vises !== 'liste', tilOversikten, meny)

  // Et trykk utenfor lukker menyen over siden på smale flater.
  useEffect(() => {
    if (!mobilApen || helside) return
    const utenfor = (event: PointerEvent) => {
      const mal = event.target as Element | null
      if (meny.current?.contains(mal as Node) || mal?.closest?.('.chatknapp')) return
      setMobilApen(false)
    }
    document.addEventListener('pointerdown', utenfor)
    return () => document.removeEventListener('pointerdown', utenfor)
  }, [mobilApen, helside, setMobilApen])

  /** Velger en samtale: i menyen vises den der, på helsiden følger adressen med. */
  const velg = useCallback(
    (samtale: Samtalenokkel | null) => {
      if (helside) gaaTil(samtale ? { side: 'chat', samtale } : { side: 'chat' }, { erstatt: true })
      else setValgt(samtale)
    },
    [helside, gaaTil, setValgt],
  )

  // Chatknappen veksler; en lenke eller «Åpne chat» på gruppesiden kan be om en bestemt samtale.
  const naa = useRef({ vist, mobilApen, apne, velg, helside, direkte })
  naa.current = { vist, mobilApen, apne, velg, helside, direkte }
  // Først når chatten er slått på: en samtale som er bedt om før det, venter.
  useEffect(() => {
    if (!aktivert) return
    return lyttEtterChatbeskjed((beskjed) => {
      const { mobilApen: mobil, apne: apneNa, velg: velgNa, helside: paHelside, direkte: direkteNa } = naa.current
      if ('veksle' in beskjed) {
        if (mobil) setMobilApen(false)
        else apneNa()
        return
      }
      if ('direkte' in beskjed) {
        // En ny samtale står ikke i lista ennå.
        direkteNa.oppdater()
        setVisning('liste')
        velgNa({ type: 'direkte', id: beskjed.direkte })
      } else velgNa(beskjed.gruppe ? { type: 'gruppe', id: beskjed.gruppe } : null)
      if (!paHelside) apneNa()
    })
  }, [aktivert, setMobilApen, setVisning])

  // Fokus gjør menyen til et lag når det står i et felt eller kom dit med tastaturet.
  const inn = (event: FocusEvent<HTMLElement>) => setFokus(holderApen(event.target))
  const ut = (event: FocusEvent<HTMLElement>) => {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return
    setFokus(false)
  }

  if (!aktivert) {
    return helside ? (
      <section ref={meny} className="chatmeny" data-apen="" data-helside="" role="main" aria-label={TITTEL}>
        <div className="chatpanel">
          <div className="chatpanel__topp">
            <h1 className="chatpanel__tittel">{TITTEL}</h1>
          </div>
          <p className="chatpanel__tom">Chatten er ikke slått på.</p>
        </div>
      </section>
    ) : null
  }

  // Navnet og statusen fra lista, eller fra gruppene (en systemarkitekt leser alle). En gruppe appen
  // ikke kjenner, vises uten navn; databasen svarer da at den ikke finnes eller ikke kan leses.
  const gruppeId = vistSamtale?.type === 'gruppe' ? vistSamtale.id : null
  const kjentGruppe = gruppeId
    ? (samtaler.find((s) => s.gruppe.id === gruppeId)?.gruppe ?? grupper.grupper.find((g) => g.id === gruppeId))
    : undefined
  const gruppe: Chatgruppe | null = gruppeId ? (kjentGruppe ?? { id: gruppeId, navn: '', status: 'aktiv' }) : null
  const direkteId = vistSamtale?.type === 'direkte' && direkte.pa ? vistSamtale.id : null
  /** Tilbake til lista fra en samtale, med fokus på raden den sto på. */
  const tilLista = (id: string) => {
    velg(null)
    flyttFokus([`.chatrad[data-samtale="${id}"] .chatrad__knapp`, '.chatsamtaler__sokefelt'])
  }
  const Overskrift = helside ? 'h1' : 'h2'

  return (
    <section
      ref={meny}
      className="chatmeny"
      role={helside ? 'main' : 'complementary'}
      aria-label={TITTEL}
      data-apen={vist || undefined}
      data-mobil={(mobilApen && !helside) || undefined}
      data-helside={helside || undefined}
      data-samtale={gruppe || direkteId ? '' : undefined}
      onFocus={inn}
      onBlur={ut}
    >
      {helside && (
        <ToppmenyInnhold spor="lukk">
          <Lukkeknapp onLukk={lukk} />
        </ToppmenyInnhold>
      )}
      {apen && !helside && (
        <Kanthandtak
          etikett="Bredden på chatten"
          kant="hoyre"
          maal={() => ({
            lengde: maalLengde(meny.current!, 'var(--chatpanel)'),
            minst: maalLengde(meny.current!, 'var(--chatpanel-minst)'),
            mest: maalLengde(meny.current!, 'var(--chatpanel-mest)'),
          })}
          onEndre={(ny) => {
            endrerBredde()
            settBredde(ny)
          }}
          onFerdig={lagreNyBredde}
        />
      )}

      <button
        type="button"
        className="chatboble"
        hidden={vist}
        aria-label={`Vis ${chatknappnavn(uleste).toLowerCase()}`}
        onClick={() => {
          apne()
          flyttFokus('.chatpanel__lukk')
        }}
      >
        <Ikon navn={CHATIKON} storrelse="ui" />
        {uleste > 0 && (
          <span className="nyttmerke nyttmerke--boble" aria-hidden="true">
            {merketall(uleste)}
          </span>
        )}
      </button>

      {vist && (
        <div className="chatpanel">
          <div className="chatpanel__topp">
            <Overskrift className="chatpanel__tittel kun-skjermleser">{TITTEL}</Overskrift>
            {helside ? (
              <Button variant="subtle" className="chatpanel__gjenopprett" icon={<Ikon navn="helsideAv" />} aria-keyshortcuts="Escape" onClick={gjenopprett}>
                Gjenopprett
              </Button>
            ) : (
              <>
                <button type="button" className="chatpanel__knapp chatpanel__utvid" aria-label="Utvid" title="Utvid" onClick={utvid}>
                  <Ikon navn="helside" storrelse="ui" />
                </button>
                <button type="button" className="chatpanel__knapp chatpanel__lukk" aria-label="Lukk chatten" title="Lukk" onClick={lukk}>
                  <Ikon navn="close" storrelse="ui" />
                </button>
              </>
            )}
          </div>
          <div className="chatpanel__innhold">
            <div className="chatpanel__oversikt" hidden={!helside && !!(gruppe || direkteId)}>
              {vises === 'ny' ? (
                <NyDirektemelding
                  direkte={direkte}
                  onTilbake={tilOversikten}
                  onApnet={(id) => {
                    setVisning('liste')
                    velg({ type: 'direkte', id })
                    flyttFokus(samtalefokus(), true)
                  }}
                />
              ) : vises === 'innstillinger' ? (
                <Innstillingsvisning onTilbake={tilOversikten} />
              ) : (
                <>
                  <Samtaleliste
                    samtaler={samtaler}
                    direkte={direkte}
                    kjent={kjent}
                    valgt={vistSamtale}
                    onNy={() => {
                      setVisning('ny')
                      flyttFokus(['.chatny .personsok__inndata', '.chatny__av button'])
                    }}
                    onVelg={(samtale) => {
                      velg(samtale)
                      flyttFokus(samtalefokus(), true)
                    }}
                  />
                  {harInnstillinger && (
                    <div className="chatpanel__fot">
                      <button
                        type="button"
                        className="chatpanel__knapp chatpanel__innstillinger"
                        aria-label="Innstillinger for chatten"
                        title="Innstillinger"
                        onClick={() => {
                          setVisning('innstillinger')
                          flyttFokus('.chatinnstillinger .chatny__tilbake')
                        }}
                      >
                        <Ikon navn="gears" storrelse="ui" />
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
            {gruppe ? (
              <Samtalevisning
                key={gruppe.id}
                gruppe={gruppe}
                symbol={kjentGruppe?.symbol}
                heleFagmiljoet={kjentGruppe?.hele_fagmiljoet}
                kjent={!!kjentGruppe}
                medlemmer={grupper.grupper.find((g) => g.id === gruppe.id)?.medlemmer}
                onTilbake={() => tilLista(gruppe.id)}
                onTilGruppen={() => setMobilApen(false)}
              />
            ) : direkteId ? (
              <Direktevisning key={direkteId} samtale={direkteId} direkte={direkte} onTilbake={() => tilLista(direkteId)} />
            ) : (
              helside && <p className="chatpanel__velg">Velg en samtale.</p>
            )}
          </div>
        </div>
      )}
    </section>
  )
}

/** Hva slags samtale fagmiljøets egen chat er, i lista og over samtalen (docs/gruppechat.md, «Fagmiljøenes chatter»). */
const HELE_FAGMILJOET = 'Hele fagmiljøet'

/** Én rad i samtalelista: en gruppechat eller en direktesamtale. */
interface Samtalerad {
  nokkel: Samtalenokkel
  navn: string
  art: string
  siste_kl: string | null
  uleste: number
  dempet: boolean
  bilde: ReactNode
}

/** Nyeste aktivitet først, samtaler uten meldinger sist; ellers i den rekkefølgen databasen ga. */
const nyesteForst = (a: Samtalerad, b: Samtalerad) =>
  a.siste_kl === b.siste_kl ? 0 : a.siste_kl === null ? 1 : b.siste_kl === null ? -1 : Date.parse(b.siste_kl) - Date.parse(a.siste_kl)

/** «Samtaler»: gruppechattene og direktesamtalene i én liste, nyeste aktivitet først, med søk. */
function Samtaleliste({
  samtaler,
  direkte,
  kjent,
  valgt,
  onNy,
  onVelg,
}: {
  samtaler: readonly Gruppesamtale[]
  direkte: Direktemeldinger
  kjent: boolean
  valgt: Samtalenokkel | null
  onNy: () => void
  onVelg: (samtale: Samtalenokkel) => void
}) {
  const [sok, setSok] = useBevart('chat/sok', '')
  const id = useId()
  const motparter = useMemo(() => direkte.samtaler.flatMap((s) => (s.motpart ? [s.motpart] : [])), [direkte.samtaler])
  const lenker = useAvatarlenker(motparter)
  const navn = useMemo(() => motpartnavn(direkte.samtaler), [direkte.samtaler])
  const symbollenker = useGruppesymbollenker(samtaler.map((s) => s.gruppe))

  const rader = (liste: { grupper: readonly Gruppesamtale[]; direkte: typeof direkte.samtaler }): Samtalerad[] =>
    [
      ...liste.grupper.map(
        (s): Samtalerad => ({
          nokkel: { type: 'gruppe', id: s.gruppe.id },
          navn: s.gruppe.navn,
          art: s.gruppe.hele_fagmiljoet ? HELE_FAGMILJOET : 'Gruppechat',
          siste_kl: s.siste_kl,
          uleste: s.uleste,
          dempet: false,
          bilde: <Gruppesymbol gruppe={s.gruppe} lenke={symbollenke(s.gruppe, symbollenker)} />,
        }),
      ),
      ...liste.direkte.map(
        (s): Samtalerad => ({
          nokkel: { type: 'direkte', id: s.id },
          navn: navn(s.motpart),
          art: s.dempet ? 'Direktemelding · Dempet' : 'Direktemelding',
          siste_kl: s.siste_kl,
          uleste: s.uleste,
          dempet: s.dempet,
          bilde: (
            <Personbilde
              person={s.motpart}
              aktiv={!!s.motpart && direkte.aktive.has(s.motpart.id)}
              lenke={s.motpart?.avatar_path ? (lenker.get(s.motpart.avatar_path) ?? null) : null}
            />
          ),
        }),
      ),
    ].sort(nyesteForst)

  const alle = samtaler.length + direkte.samtaler.length
  const treff = rader({ grupper: sokISamtaler(samtaler, sok), direkte: sokIDirektesamtaler(direkte.samtaler, sok) })
  const naa = new Date()
  return (
    <section className="chatsamtaler" aria-labelledby={`${id}-tittel`}>
      <div className="chatsamtaler__hode">
        <h3 id={`${id}-tittel`} className="chatsamtaler__tittel">
          <Ikon navn={CHATIKON} storrelse="ui" />
          Samtaler
        </h3>
        {direkte.pa && (
          <Button variant="kant" className="chatsamtaler__ny" icon={<Ikon navn="plus" />} onClick={onNy}>
            Ny chat
          </Button>
        )}
      </div>
      {alle > 0 && (
        <div className="chatsamtaler__sok">
          <label htmlFor={`${id}-sok`} className="kun-skjermleser">
            Søk i samtalene
          </label>
          <Ikon navn="search" storrelse="ui" />
          <input
            id={`${id}-sok`}
            type="search"
            className="chatsamtaler__sokefelt"
            placeholder="Søk i samtalene"
            value={sok}
            onChange={(e) => setSok(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && sok) {
                e.preventDefault()
                setSok('')
              }
            }}
          />
        </div>
      )}
      {!kjent ? (
        <Ventefelt tekst="Henter samtalene …" />
      ) : alle === 0 ? (
        <p className="chatsamtaler__tom">{direkte.pa ? 'Ingen samtaler ennå.' : 'Du er ikke med i noen grupper med chat ennå.'}</p>
      ) : treff.length === 0 ? (
        <p className="chatsamtaler__tom">Ingen samtaler passer med søket.</p>
      ) : (
        <ul className="chatsamtaler__liste">
          {treff.map((s) => (
            <li
              key={`${s.nokkel.type}:${s.nokkel.id}`}
              className="chatrad"
              data-samtale={s.nokkel.id}
              data-gruppe={s.nokkel.type === 'gruppe' ? s.nokkel.id : undefined}
              data-ulest={s.uleste > 0 || undefined}
              data-dempet={s.dempet || undefined}
            >
              <button
                type="button"
                className="chatrad__knapp"
                aria-current={(valgt?.type === s.nokkel.type && valgt.id === s.nokkel.id) || undefined}
                onClick={() => onVelg(s.nokkel)}
              >
                {s.bilde}
                <span className="chatrad__tekst">
                  <span className="chatrad__navn">{s.navn}</span>
                  <span className="chatrad__art">{s.art}</span>
                </span>
                <span className="chatrad__meta">
                  {s.siste_kl && <time dateTime={s.siste_kl}>{samtaletid(s.siste_kl, naa)}</time>}
                  {s.uleste > 0 && (
                    <span className="chatrad__uleste">
                      <span aria-hidden="true">{merketall(s.uleste)}</span>
                      <span className="kun-skjermleser">{ulesteTekst(s.uleste)}</span>
                    </span>
                  )}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/** Én samtale: overskriften, og gruppechatten slik den er på gruppesiden. */
function Samtalevisning({
  gruppe,
  symbol,
  heleFagmiljoet = false,
  kjent,
  medlemmer: gruppensMedlemmer,
  onTilbake,
  onTilGruppen,
}: {
  gruppe: Chatgruppe
  /** Gruppens symbol, som gruppechatten arver. */
  symbol?: Gruppesymbolet | null
  /** Fagmiljøets egen chat: den har ingen gruppeside, og medlemstallet kommer med chatten. */
  heleFagmiljoet?: boolean
  /** Gruppen står i lista eller blant gruppene; ellers vises ingen overskrift. */
  kjent: boolean
  medlemmer?: number
  onTilbake: () => void
  onTilGruppen: () => void
}) {
  const chat = useGruppechat(gruppe.id)
  const medlemmer = heleFagmiljoet ? chat.lesere.medlemmer || undefined : gruppensMedlemmer
  const symbolet = { symbol: symbol ?? null }
  const lenker = useGruppesymbollenker([symbolet])
  const utestengt = chat.status === 'ingen_tilgang'
  const tilgang = kjent && !utestengt
  // Tilgangen er borte (fjernet fra gruppen eller fagmiljøet): gruppene
  // hentes på nytt med en gang, slik samtalelista gjør (kontrolleren varsler).
  const { oppdater: oppdaterGruppene } = useGrupper()
  useEffect(() => {
    if (utestengt) oppdaterGruppene()
  }, [utestengt, oppdaterGruppene])
  return (
    <div className="chatsamtale">
      {/* På helsiden på brede flater står lista ved siden av, og knappen skjules (chat.css). */}
      <TilSamtalene onTilbake={onTilbake} />
      {tilgang && (
        <div className="chatsamtale__hode">
          <Gruppesymbol gruppe={symbolet} lenke={symbollenke(symbolet, lenker)} />
          <div className="chatsamtale__navn">
            <h3 className="chatsamtale__tittel">{gruppe.navn}</h3>
            <p className="chatsamtale__art">
              {heleFagmiljoet ? HELE_FAGMILJOET : 'Gruppechat'}
              {medlemmer !== undefined && ` · ${medlemmer === 1 ? '1 medlem' : `${medlemmer} medlemmer`}`}
            </p>
          </div>
          {!heleFagmiljoet && (
            <Knappelenke className="chatsamtale__gruppen" href={gruppeadresse(gruppe.id)} onClick={onTilGruppen} icon={<Ikon navn="grupper" />}>
              Til gruppen
            </Knappelenke>
          )}
        </div>
      )}
      <Gruppechat chat={chat} gruppe={gruppe} />
    </div>
  )
}

/** Innstillingene bak ⚙: de samme som i fanen Chat under Innstillinger, med «Til alle samtaler» tilbake. */
function Innstillingsvisning({ onTilbake }: { onTilbake: () => void }) {
  const id = useId()
  return (
    <section className="chatny chatinnstillinger" aria-labelledby={`${id}-tittel`}>
      <TilSamtalene onTilbake={onTilbake} undervisning />
      <h3 id={`${id}-tittel`} className="chatny__tittel">
        Innstillinger for chatten
      </h3>
      <Chatinnstillinger />
    </section>
  )
}

/** Fokus som holder menyen som et lag: i et felt det skrives i, eller kommet dit med tastaturet. */
function holderApen(element: HTMLElement): boolean {
  if (element.matches('input, select, textarea, [contenteditable="true"]')) return true
  try {
    return element.matches(':focus-visible')
  } catch {
    return false
  }
}
