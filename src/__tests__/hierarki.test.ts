import { describe, expect, it } from 'vitest'
import { erOver, oppAdresse, standardsti, stiTil } from '../domain/hierarki'
import { lesRute } from '../domain/rute'

const ID = '0b6c1f0e-4a6b-4c3f-9a51-2f5d7c8e9a10'
const r = (adresse: string) => lesRute(adresse)

describe('hierarkiet for Lukk og Escape', () => {
  it('har forsiden øverst, og sidene over hver side', () => {
    expect(erOver(r('#/'), r('#/stoff/nortriptylin'))).toBe(true)
    expect(erOver(r('#/sok?q=x'), r('#/stoff/nortriptylin'))).toBe(true)
    expect(erOver(r('#/stoffregister'), r('#/stoff/nortriptylin'))).toBe(true)
    expect(erOver(r('#/stoff/nortriptylin'), r('#/versjon/nortriptylin/3'))).toBe(true)
    // Lenger opp: søket står over versjonen, gjennom fagsiden.
    expect(erOver(r('#/sok?q=x'), r('#/versjon/nortriptylin/3'))).toBe(true)
    expect(erOver(r('#/verktoy'), r('#/verktoy/bytte-antidepressiv'))).toBe(true)
    expect(erOver(r('#/grupper'), r(`#/grupper/${ID}`))).toBe(true)
    expect(erOver(r('#/forslag/til-behandling'), r(`#/forslag/${ID}`))).toBe(true)
    expect(erOver(r('#/fortolkning/hbup'), r('#/fortolkning/hbup/rediger'))).toBe(true)
  })

  it('lar aldri søsken eller sider lenger ned stå over', () => {
    expect(erOver(r('#/stoff/amitriptylin'), r('#/stoff/nortriptylin'))).toBe(false)
    expect(erOver(r('#/stoff/amitriptylin'), r('#/versjon/nortriptylin/3'))).toBe(false)
    expect(erOver(r('#/verktoy/trappe-ned-antidepressiv'), r('#/verktoy/bytte-antidepressiv'))).toBe(false)
    expect(erOver(r('#/stoff/nortriptylin'), r('#/sok?q=x'))).toBe(false)
    expect(erOver(r(`#/grupper/${ID}`), r('#/grupper'))).toBe(false)
    expect(erOver(r('#/fortolkning/nor'), r('#/fortolkning/hbup'))).toBe(false)
    expect(erOver(r('#/stoff/nortriptylin'), r('#/'))).toBe(false)
  })

  it('lar sidene som åpnes fra fortolkningen, legge seg over den', () => {
    expect(erOver(r('#/fortolkning/nor'), r('#/stoff/nortriptylin'))).toBe(true)
    expect(erOver(r('#/fortolkning'), r('#/sok?q=x'))).toBe(true)
    expect(erOver(r('#/fortolkning/hbup/rediger'), r('#/stoff/nortriptylin'))).toBe(false)
  })

  it('legger lagene over hvilken som helst side, men ikke over et annet lag', () => {
    expect(erOver(r('#/stoff/nortriptylin'), r(`#/grupper/${ID}/ideer`))).toBe(true)
    expect(erOver(r('#/stoff/nortriptylin'), r('#/chat'))).toBe(true)
    expect(erOver(r(`#/grupper/${ID}/oppgaver`), r(`#/grupper/${ID}/ideer`))).toBe(false)
    expect(erOver(r('#/chat'), r(`#/grupper/${ID}/ideer`))).toBe(false)
  })

  it('gir standardplassen når siden åpnes direkte', () => {
    expect(standardsti(r('#/'))).toEqual([])
    expect(standardsti(r('#/stoff/nortriptylin'))).toEqual(['#/'])
    expect(standardsti(r('#/versjon/nortriptylin/3'))).toEqual(['#/', '#/stoff/nortriptylin'])
    expect(standardsti(r('#/verktoy/bytte-antidepressiv'))).toEqual(['#/', '#/verktoy'])
    expect(standardsti(r(`#/grupper/${ID}/ideer`))).toEqual(['#/', '#/grupper', `#/grupper/${ID}`])
    expect(standardsti(r('#/fortolkning/hbup/rediger'))).toEqual(['#/', '#/fortolkning', '#/fortolkning/hbup'])
  })

  it('hopper over søsken langs veien, og beholder søket og stedet på siden over', () => {
    // Søket → Nortriptylin → Amitriptylin: søket står over Amitriptylin.
    const tilNor = stiTil(r('#/stoff/nortriptylin'), ['#/', '#/sok?q=tri'])
    expect(tilNor).toEqual(['#/', '#/sok?q=tri'])
    const tilAmi = stiTil(r('#/stoff/amitriptylin'), [...tilNor, '#/stoff/nortriptylin/farmakokinetikk'])
    expect(tilAmi).toEqual(['#/', '#/sok?q=tri'])
    expect(oppAdresse(r('#/stoff/amitriptylin'), tilAmi)).toEqual({ adresse: '#/sok?q=tri', sti: ['#/'] })

    // En versjon lukkes til fagsiden, der brukeren sto.
    const tilVersjon = stiTil(r('#/versjon/nortriptylin/3'), [...tilNor, '#/stoff/nortriptylin/farmakokinetikk'])
    expect(oppAdresse(r('#/versjon/nortriptylin/3'), tilVersjon).adresse).toBe('#/stoff/nortriptylin/farmakokinetikk')

    // Et verktøy åpnet fra en gruppe lukkes til forsiden, ikke til gruppen.
    const tilVerktoy = stiTil(r('#/verktoy/bytte-antidepressiv'), ['#/', '#/grupper', `#/grupper/${ID}`])
    expect(oppAdresse(r('#/verktoy/bytte-antidepressiv'), tilVerktoy).adresse).toBe('#/')
  })

  it('tåler en sti som ikke passer siden, og faller tilbake på standardplassen', () => {
    expect(oppAdresse(r('#/versjon/nortriptylin/3'), [])).toEqual({ adresse: '#/stoff/nortriptylin', sti: ['#/'] })
    expect(oppAdresse(r('#/stoff/nortriptylin'), ['#/stoff/amitriptylin'])).toEqual({ adresse: '#/', sti: [] })
  })
})
