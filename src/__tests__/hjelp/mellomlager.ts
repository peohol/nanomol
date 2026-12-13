/**
 * Mellomlageret og den felles dørklokkekanalen (#898) lever i modulene, som i
 * appen mellom to sider. Mellom testene i en fil tømmes de, så en test ikke
 * ser det en annen hentet, og en kanal fra en annen test ikke tar ringingene.
 * Det samme gjelder stedet brukeren sist var i Personal (`husk.ts`, #925),
 * som huskes i fanen. Importeres etter `vi.mock`, så det er de samme modulene
 * som flatene bruker.
 */
export async function nullstillMellomlageret(): Promise<void> {
  const [{ tomMellomlageret }, { stoppKanalene }, { glemHusket }] = await Promise.all([
    import('../../personal/kalender/mellomlager'),
    import('../../personal/kalender/klokke'),
    import('../../personal/husk'),
  ])
  tomMellomlageret()
  stoppKanalene()
  glemHusket()
}
