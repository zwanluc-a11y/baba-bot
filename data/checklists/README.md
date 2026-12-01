# Checklistdata

```
data/checklists/
  football/
    collectosk/*.json      # import uit Collectosk (pnpm checklist:import), NIET met de hand bewerken
    collectosk/sets.txt    # welke Collectosk-pagina's geïmporteerd worden
    2021-topps-living-ucl.json   # handmatige set (geen bruikbare Collectosk-pagina)
  overrides/
    football/*.json        # onze correctielaag, overleeft elke herimport
```

**Bronvolgorde** (bevestigd door BabaYan, 2026-12-01):
1. Collectosk bepaalt welke sets, kaarten, parallels en oplages bestaan (toestemming bevestigd).
2. Overrides vullen aan en corrigeren: weergavenamen (hoe kaarten verkocht en gezocht worden; de
   bronnaam blijft als alias), feiten die de bron niet heeft (sticker/on-card), en fouten in de
   bron (met een `note` waarom).
3. In de canonieke naam staat de code die op de kaart gedrukt staat (#AM-KM), niet het volgnummer
   van de bron. Gebruik `printed_number` in een override als het model de code niet kan lezen.

Formaten: sets in `core/checklist/types.ts`, overrides in `core/checklist/overrides.ts`. Een
override die geen set, subset, parallel of kaart vindt, faalt bij het laden: typefouten vallen op.

Vul alleen in wat je zeker weet. `partial: true` = niet de hele set staat erin.
