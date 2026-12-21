"""The agent tools of the collections."""
from __future__ import annotations

from .. import tools as T
from . import desk as D
from . import market as K
from . import service as S
from .store import GOALS, GONE, IN_HAND, SHAPES

_o, _S, _I, _B, _d = T._obj, T.S, T.I, T.B, T._d
_N = lambda desc, **kw: {"type": ["number", "string"], "description": desc, **kw}  # noqa: E731
_L = lambda desc, items=None: {"type": "array", "items": items or {"type": "string"}, "description": desc}  # noqa: E731
COLLECTION = _S("Collection: name or id. It may be left out when there is only one.")
SERIES = _S("Series: name, code or id.")
PIECE = _S("Piece: id, hoard:// address, or text such as «NB2 14».")
WHICH = {"type": ["array", "string"], "items": {"type": "string"}, "description": "Pieces: ids, or text such as «NB2 12, 14, 20-27»."}
COPY = {"grade": _S("Condition."), "language": _S("Language."), "place": _S("Where it is kept: room, furniture or box of the house, or free text."), "spot": _S("Where inside it: page, pocket, slot."),
        "origin": _S("Where it came from."), "acquired_on": _S("Date it was got.")}
INSTRUCTIONS = """
Collections: what is collected and what is missing to finish it. collections lists them; collection_import makes one from a CSV, a spreadsheet or pasted text (preview=true first) and collection_save by hand. To put things in, collection_add takes text the way people say it («12, 14, 20-27, dos del 31», «todas menos 3 y 40-44») and collection_photo reads a photo of several. Before buying anything collectible call collection_check: it says whether it is already owned, which slot it fills and which half-owned lot brings it. collection_watch looks for missing pieces through Hermes with a price limit. Repeats go to collection_trade (swap lists) or collection_sell (Mercator). collection_value needs a date and a source for every figure: never give one of your own. collection_undo takes back any change."""

TOOLS: list[T.Tool] = [
    T.Tool("collections", _d("Collections and how complete they are; what is missing or repeated. Mis colecciones.",
                             "Without collection it lists them with progress and value. show: summary (series and lots), missing, repeated, all, watched (searched for now) or changes. missing "
                             "and repeated also give text, the list ready to send to someone.",
                             "qué me falta, cuáles tengo repetidas, cuánto llevo de la colección, álbum, faltas, lista de cambios"),
           _o({"collection": COLLECTION, "show": _S("What to return.", enum=["summary", "missing", "repeated", "all", "watched", "changes"]), "series": SERIES, "text": _S("Only pieces with these words."),
               "limit": _I("1–500 (default 100).", minimum=1, maximum=500), "offset": _I("Pieces to skip.", minimum=0)}), True, S.t_collections),
    T.Tool("collection_save", _d("Create or change a collection and its series, or delete it. Crear una colección.",
                                 "goal: numbers (one of each number, any version) or versions (every version has its slot). A series with total gets its slots 1 to total, so what is missing shows. "
                                 "To change a series pass its id; remove=true takes it out. delete needs confirm=true and can be undone.",
                                 "nueva colección, añadir serie, cambiar el nombre, estados de conservación, borrar la colección"),
           _o({"collection": _S("Id or name of the one to change; empty creates it."), "name": _S("Name."), "kind": _S("What it is: cards, books, figures, stamps…"), "shape": _S("Shape of the pockets.", enum=list(SHAPES)),
               "goal": _S("What counts as finished.", enum=list(GOALS)), "currency": _S("ISO code, EUR by default."), "grades": _L("Conditions, best first."), "place": COPY["place"], "note": _S("Note."),
               "series": _L("Series to add or change.", {"type": "object", "properties": {"id": _S("Series to change."), "name": _S("Name."), "code": _S("Short code printed on the pieces."),
                                                                                       "total": {"type": ["integer", "null"], "minimum": 0, "maximum": S.MAX_SLOTS, "description": "How many it has."},
                                                                                       "year": _S("Year."), "note": _S("Note."), "position": {"type": "number"}, "remove": _B("Take it out.")}, "additionalProperties": False}),
               "delete": _B("Delete it."), "confirm": _B("Confirm the deletion.")}), False, S.t_save, destructive=True),
    T.Tool("collection_import", _d("Build or complete a collection from a CSV, a spreadsheet or pasted text. Importar una lista.",
                                   "Give text or path (csv, tsv, txt, xlsx, ods). Columns are recognised by their heading in Spanish or English; columns={field: index} corrects them. Fields: series, code, number, "
                                   "name, variant, rarity, quantity, grade, language, place, spot, cost, acquired_on, origin, value, value_date, value_source, value_url, barcode, wanted, note. Pasted lines "
                                   "such as «12 Name (version) x2» work, with the series as headings. preview=true says what would happen. Importing the same list again adds nothing twice. A value without "
                                   "date and source is reported, not stored.",
                                   "importar csv, pegar una lista, hoja de cálculo, cargar el catálogo de la colección, checklist"),
           _o({"collection": _S("Collection to complete; empty with name creates it."), "name": _S("Name of the new one."), "text": _S("The list."), "path": _S("Full path of a file on this computer."),
               "columns": {"type": "object", "additionalProperties": {"type": "integer"}, "description": "Field to column index, from 0; -1 ignores it."},
               "owned": _S("Pieces whose line does not say: listed (leave them as missing) or all (they are owned).", enum=["listed", "all"]), "series": _S("Series for a list without one."),
               "place": COPY["place"], "origin": COPY["origin"], "acquired_on": COPY["acquired_on"], "value_source": _S("Where the values of the list come from."), "value_date": _S("Date of those values."),
               "kind": _S("What it is (new collection)."), "shape": _S("Shape of the pockets (new collection).", enum=list(SHAPES)), "goal": _S("Goal (new collection).", enum=list(GOALS)),
               "preview": _B("Only say what would happen.")}), False, S.t_import),
    T.Tool("collection_add", _d("Put pieces in the collection, many at once, by number, name or barcode. Meter piezas.",
                                "text is read as people write it: «12, 14, 20-27, dos del 31», «NB2: 5 brillante, 7 usado», «todas menos 3 y 40-44», names or barcodes. lines gives them one by one. preview=true shows "
                                "what each means, which slots fill and which would be repeated. cost is for each and cost_total is shared out. create=true makes the numbers that are not in the list.",
                                "he conseguido, me han llegado, añade las cartas, apunta estos números, tengo repetida la"),
           _o({"collection": COLLECTION, "text": _S("What there is."), "series": SERIES, "lines": _L("Pieces one by one.", {"type": "object", "additionalProperties": False, "properties": {
               "piece": _S("Piece id."), "number": _S("Number (with series)."), "series": SERIES, "name": _S("Name of a new one."), "quantity": _I("How many.", minimum=1, maximum=999), "grade": COPY["grade"],
               "photo": _S("Image path or data: address."), "code": _S("Barcode to remember for this piece."), "text": _S("As it was written.")}}),
               **COPY, "cost": _N("Paid for each."), "cost_total": _N("Paid for all of it."), "create": _B("Make what is not in the list."), "skip_unknown": _B("Store the rest when a line is not understood (default true)."),
               "preview": _B("Only say what would happen.")}), False, D.t_add),
    T.Tool("collection_piece", _d("One piece of a collection: its copies, values, versions and changes. Ficha de una pieza.",
                                  "action: get, create (series, number, name…), update (its fields), delete; and on a copy: copy (condition, place, cost, photo, best=true for the one that fills the slot), gone "
                                  "(sold, traded, given or lost), back, remove (it was never there).",
                                  "dónde está la carta, cambia el estado, la he perdido, ponle foto, precio máximo de esta pieza"),
           _o({"action": _S("Operation", enum=["get", "create", "update", "delete", "copy", "gone", "back", "remove"]), "piece": PIECE, "collection": COLLECTION, "series": SERIES, "number": _S("Number."),
               "name": _S("Name."), "variant": _S("Version or finish."), "rarity": _S("Rarity."), "wanted": _B("Counts for the goal."), "max_price": {"type": ["number", "string", "null"], "description": "The most to pay for it."},
               "note": _S("Note of the piece, or of the copy with action=copy."), "barcode": _S("Barcode to add."), "copy": _S("Copy id, when there are several."), **COPY,
               "cost": {"type": ["number", "string", "null"], "description": "What it cost."}, "photo": _S("Image path or data: address; empty removes it."), "best": _B("This copy fills the slot."),
               "status": _S("Copy kept, for swapping or for sale.", enum=list(IN_HAND)), "how": _S("How it went.", enum=list(GONE)), "price": _N("What was got for it."), "to": _S("Who has it now."), "on": _S("When."),
               "confirm": _B("Confirm a deletion.")}), False, D.t_piece, destructive=True),
    T.Tool("collection_photo", _d("Read a photo with several pieces and say which is each. Leer una foto de varias piezas.",
                                  "The text is read on this computer by Kafka and compared with the collection. Each slot is sure, maybe (with choices) or no. boxes=[[x, y, w, h]] in pixels says where the pieces are; "
                                  "without them the text decides. add=true stores the sure ones and returns the rest.",
                                  "foto de las cartas, página del álbum, estantería, reconocer varias a la vez, escanear cartas"),
           _o({"collection": COLLECTION, "path": _S("Full path of the image."), "boxes": _L("Where each piece is.", {"type": "array", "items": {"type": "number"}}), "codes": _L("Barcodes already read, per box.", {"type": "array", "items": {"type": "string"}}),
               "series": SERIES, "lang": _S("Language of the text (es, en…)."), "add": _B("Store the ones that are sure."), "grade": COPY["grade"], "place": COPY["place"], "origin": COPY["origin"], "acquired_on": COPY["acquired_on"]}, ("path",)), False, D.t_photo),
    T.Tool("collection_check", _d("Before buying: is it already owned, which slot does it fill, does a lot bring it? ¿La tengo?",
                                  "text is the title of the advert, a number, a name or a list («lote 12, 14, 20-27 de Norte Boreal»); code a barcode. It looks in every collection. verdict: have, version (another version is "
                                  "owned), fills (it is missing), not_wanted, lot (new and repeated pieces and what each new one costs) or unknown. says is the answer in a sentence.",
                                  "la tengo ya, me falta esta, merece la pena este lote, antes de comprar, está repetida"),
           _o({"text": _S("What is for sale."), "code": _S("Barcode."), "price": _N("What they ask for it."), "collection": COLLECTION}), True, D.t_check),
    T.Tool("collection_watch", _d("Look for missing pieces through Hermes, with a price limit. Vigilar lo que falta.",
                                  "action: list (with the offers seen), start, stop or refresh. pieces names them or missing=true takes all that are missing (of a series). second_hand=true looks in second-hand "
                                  "listings instead of shops. When a watched piece is put in, its search stops by itself.",
                                  "avísame cuando salga, busca las que me faltan, precio máximo, reposición, vigila esta carta"),
           _o({"action": _S("Operation", enum=["list", "start", "stop", "refresh"]), "collection": COLLECTION, "pieces": WHICH, "series": SERIES, "missing": _B("All the missing ones."),
               "max_price": _N("The most to pay for each."), "second_hand": _B("Second-hand listings."), "even_if_owned": _B("Look for it although it is owned.")}), False, K.t_watch),
    T.Tool("collection_lots", _d("Things sold together: what a pack brings and how much of it is new. Lotes.",
                                 "action: list, save (name, pieces, price; pass lot to change it), buy (puts its pieces in and shares out the cost) or delete. Each lot says how many of its pieces are already owned, which are "
                                 "new and what each new one comes out at.",
                                 "caja con las piezas, pack, sobre, estuche, lote a medias, he comprado el lote"),
           _o({"action": _S("Operation", enum=["list", "save", "buy", "delete"]), "collection": COLLECTION, "lot": _S("Lot: name or id."), "name": _S("Name."), "pieces": WHICH, "series": SERIES, "price": _N("Its price."),
               "url": _S("Its page."), "note": _S("Note."), "cost": _N("Paid for all of it (buy)."), "grade": COPY["grade"], "place": COPY["place"], "origin": COPY["origin"], "acquired_on": COPY["acquired_on"]}), False, D.t_lots, destructive=True),
    T.Tool("collection_value", _d("What the collection is worth, always with date and source. Valor de la colección.",
                                  "report gives the total, how many copies have no value, where the figures come from and the address of the printable report for the insurance. set stores an amount for pieces or a copy "
                                  "with its date and source; from_offer=true takes the offer Hermes has seen. A figure without a source is refused.",
                                  "cuánto vale, tasación, informe para el seguro, valor de mercado, de dónde sale el precio"),
           _o({"action": _S("Operation", enum=["report", "set", "remove"]), "collection": COLLECTION, "pieces": WHICH, "series": SERIES, "copy": _S("Only for this copy."), "amount": _N("Amount."),
               "date": _S("Date of the figure (default today)."), "source": _S("Where it comes from: appraisal, similar sale, catalogue…"), "url": _S("Its address."), "grade": _S("Condition it is for."),
               "from_offer": _B("Take the offer Hermes has seen."), "value": _S("Value id (remove)."), "limit": _I("Copies in the report.", minimum=1, maximum=500)}), False, K.t_value, destructive=True),
    T.Tool("collection_trade", _d("Swap repeats with someone: lists, what fits both, and the swap itself. Cambios.",
                                  "lists gives the missing and the repeated ready to send. compare reads the other person's lists (they_have, they_want) and says what to get and what to give. do records the swap: give (copy ids) "
                                  "and take (pieces).",
                                  "cambiar cartas, qué puedo cambiar con, lista de faltas y repes, intercambio"),
           _o({"action": _S("Operation", enum=["lists", "compare", "do"]), "collection": COLLECTION, "they_have": _S("What they offer, as they write it."), "they_want": _S("What they look for."),
               "give": _L("Copy ids that go."), "take": WHICH, "with": _S("Who with."), "on": _S("When."), "grade": COPY["grade"], "series": SERIES}), False, K.t_trade),
    T.Tool("collection_sell", _d("Get repeats ready to sell in Mercator, or say they are for swapping or sold. Vender repetidos.",
                                 "prepare opens a listing in Mercator per copy with its photo, condition and facts; nothing is published. swap and keep mark them; sold takes them out with the price. pieces takes the repeats of "
                                 "those pieces; copies names exact copies.",
                                 "vender las repetidas, poner a la venta, anuncio, ya la he vendido"),
           _o({"action": _S("Operation", enum=["prepare", "swap", "keep", "sold"]), "collection": COLLECTION, "copies": _L("Copy ids."), "pieces": WHICH, "series": SERIES, "price": _N("Asking price of each, or what was got for all of them (sold)."),
               "prices": {"type": "object", "additionalProperties": {"type": ["number", "string"]}, "description": "Asking price per copy id."},
               "to": _S("Who bought it."), "on": _S("When.")}), False, K.t_sell),
    T.Tool("collection_undo", _d("Take back a change made in a collection. Deshacer un cambio de la colección.",
                                 "The last one, or change=id from the answer of the tool that made it. What was edited later is not overwritten.", "deshacer, me he equivocado, quita lo último"),
           _o({"collection": COLLECTION, "change": _I("Change id.", minimum=1)}), False, D.t_undo),
]
PHONE = frozenset(t.name for t in TOOLS) - {"collection_import", "collection_sell"}
