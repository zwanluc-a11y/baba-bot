# Checklistdata

Eén JSON-bestand per set: `data/checklists/<categorie>/<seizoen>-<fabrikant>-<set>.json`.
Formaat: zie `core/checklist/types.ts` (gevalideerd bij het laden; een fout bestand faalt direct).

- Vul alleen in wat je zeker weet. `partial: true` = niet de hele set staat erin.
- `subsets`: de base set (`name: null`) en inserts. Per subset: kaarten (`number`, `player`, `team`, `rookie`) en parallels (`name`, `print_run`, `finish_hint`).
- `autograph` per subset (`sticker` / `on_card` / `none`) als dat vaststaat: dit wint van een onzekere foto.
- `name: null` bij een parallel = bestaat, maar naam onbekend (bijv. de goud 1/1 van Giggs).
- `base_print_run`: als de "gewone" versie van een subset al genummerd is (bijv. Immaculate Autographs /10).

De huidige sets bevatten alleen de kaarten uit de evaluatieset. Een import uit Collectosk
(toestemming bevestigd) vult ze later aan; die moet dezelfde structuur opleveren.
