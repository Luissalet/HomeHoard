# Collections

A collection is a whole to be completed: series, the pieces each one has and the copies at home. A *piece* is a slot of the
album, owned or not. A *copy* is the thing that fills it.

## Goal

- `numbers`: one of each number, in any version. A second version is not a gap.
- `versions`: every version has its own slot.

A piece with `wanted: false` stays in the list and does not count. The copy that fills a slot is the one marked `best`, or the
one in the best condition; the rest are repeats. Conditions are the ones of the collection, from best to worst.

## Putting many in

`collection_add` reads what people write, in Spanish or English:

| Text | Meaning |
|---|---|
| `12, 14, 20-27` · `del 20 al 27` | numbers and runs |
| `dos del 31` · `31 x2` · `31 (2)` | several of one |
| `todas menos 3 y 40-44` | all except some |
| `NB2: 5, 6` · `NB2 5, 6` | the series by its code or name; it stays until another is named |
| `5 brillante usado` | version and condition |
| `Lince de ceniza` | a name nobody else has |
| `8412345678905` | a barcode; a new one is learnt with the piece it is given |

`preview: true` returns each line with what it would do: `fills` a slot, how many would be `repeated`, `choices` when it is not
clear. `cost` is for each copy; `cost_total` is shared out to the cent.

## A photo of several

The page finds the pieces against the background, or splits a page of pockets by its repeated frames, and lets the person draw,
remove or fix a box. Kafka reads the text (`ocr_image`) and the words of each box are compared with the names, numbers and
series codes of the collection, letting some letters be wrong. Each box is `sure`, `maybe` or `no`; only what the person confirms
is stored, with its crop as the photo of the copy. Without Kafka the boxes still work: type the numbers in reading order.

Several photos can be chosen at once: they are read one after another, the strip under the photo shows how many pieces of each one are
known, and those already read can be corrected in the meantime.

`collection_photo` does the same with a file on this computer. With `add: true` it stores the sure ones and returns the rest.

## Lists

`collection_import` takes `text` or `path` (`.csv`, `.tsv`, `.txt`, `.xlsx`, `.ods`). Fields: `series`, `code`, `number`, `name`,
`variant`, `rarity`, `quantity`, `grade`, `language`, `place`, `spot`, `cost`, `acquired_on`, `origin`, `value`, `value_date`,
`value_source`, `value_url`, `barcode`, `wanted`, `note`. A list that comes back completes blanks and adds only the copies that are
missing. The CSV an album exports is read back the same.

## Before buying

`collection_check` looks for the text in every collection and answers `have`, `version`, `fills`, `not_wanted`, `lot` or `unknown`,
with `says` in a sentence, the lots that bring the piece and the last sourced value. A list in the text
(“lote 12, 14, 20-27 de Norte Boreal, 12 €”) is judged as a lot: new pieces, repeats and what each new one costs.

## What is missing

`collection_watch` creates a watcher in Hermes per piece, for shops or second-hand listings, with the highest price. Offers are
read every 20 minutes and shown in the slot; `homehoard.collection.found` is emitted once per offer. While Hermes does not answer,
requests wait and are repeated less and less often, up to every six hours. Putting a piece in marks its watcher as bought.

## Value

A value is an amount, a currency, a date and a source, for a copy or for a piece in a condition. An amount without a date or a
source is refused, also when it comes in a list. Totals add only sourced values and say how many copies have none. The report is at
`/colecciones/<id>/informe`; `?desde=50` leaves only what cost or is worth 50 or more.

## Data

Everything is in `data/collections.db` and the photos in `data/collection-photos`. Each change keeps the rows as they were, so
`collection_undo` can take it back later, unless the same rows have been edited since. An agent's changes can wait as a proposal
on `hoard://homehoard/album/<id>`: its tables are `pieces` and `copies`.

Code: `bridge/homehoard_server/collecting/` and `static/colecciones/`. Tests: `bridge/test_collecting.py`, on an invented
collection of 1,200 pieces in 14 series (`bridge/collecting_sample.py`).
