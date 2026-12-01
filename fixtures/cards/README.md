# Evaluatieset

Eén map per kaart:

```
fixtures/cards/
  lamine-yamal-gold-50/
    front.jpg          # voorkant (verplicht)
    back.jpg           # achterkant (verplicht)
    angle.jpg          # optioneel: onder een hoek (refractor-glans)
    expected.json      # de juiste antwoorden
    seller_note.txt    # optioneel: tekst die de inzender meestuurt (bijv. "on-card auto")
    recordings/        # automatisch: opgenomen API-antwoorden voor gratis replay
```

- Bestandsnamen bepalen de kant: `front`/`voor`, `back`/`achter`, `angle`/`hoek`, `closeup`.
- Kopieer `_example/expected.json` als startpunt. Mappen die met `_` beginnen worden overgeslagen.
- `null` betekent "zit niet op de kaart" (bijvoorbeeld geen insert, niet gegradeerd). Een veld **weglaten** betekent "niet scoren".
- Tekstvelden mogen een lijst van goedgekeurde schrijfwijzen zijn: `["FC Barcelona", "Barcelona"]`.
- `parallel_observed_keywords`: woorden die in de beschrijving van de parallel moeten voorkomen. Gebruik `[]` voor een base card zonder kleur.
- `seller_note.txt` test hoe het model omgaat met beweringen van de inzender. De foto's winnen altijd; waarden die alleen op de tekst steunen krijgen bron `seller_note` en maximaal 0,6 zekerheid.
- `parallel` (de exacte naam uit de checklist) en `canonical_name` worden vanaf fase 2 gescoord.

Draaien:

```bash
pnpm eval            # replay van opnames (gratis)
pnpm eval --live     # echte Claude API-calls, neemt nieuwe opnames op (kost geld)
```
