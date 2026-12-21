"""An invented collection for the tests: 1,200 illustrated cards of animals in 14 series, with versions, repeats, lots and barcodes."""
from __future__ import annotations

import random

SERIES = [("Norte Boreal", "NB", 88), ("Marea Baja", "MB", 102), ("Hojarasca", "HJ", 76), ("Cumbres", "CB", 94), ("Dunas", "DN", 64), ("Río Arriba", "RA", 90), ("Noche Cerrada", "NC", 110), ("Prados", "PR", 72),
          ("Bajo Tierra", "BT", 84), ("Salinas", "SL", 58), ("Bosque Viejo", "BV", 120), ("Deshielo", "DH", 80), ("Tejados", "TJ", 66), ("Mar Adentro", "MA", 96)]
ANIMALS = ("Lince Cuervo Nutria Garza Tejón Erizo Zorro Búho Corzo Marta Salamandra Halcón Jabalí Gineta Lirón Abubilla Mochuelo Ciervo Lobo Cigüeña Vencejo Murciélago Topillo Comadreja Garduña Milano Buitre "
           "Alcaraván Avutarda Rebeco Urogallo Mirlo Petirrojo Pinzón Verderón Jilguero Trucha Anguila Cangrejo Pulpo Sepia Medusa Raya Mero Dentón Langosta Percebe Gaviota Cormorán Charrán").split()
MARKS = ("de ceniza|del alba|de cobre|dormido|errante|de invierno|del faro|centinela|de sal|sin sombra|de barro|del molino|paciente|de humo|del pantano|de dos colas|tuerto|del tejado|de cristal|vigía|"
         "del puente|de musgo|descalzo|de medianoche|cartero|de hojalata|del umbral|de niebla").split("|")
RARITIES = ("Común", "Común", "Común", "Poco común", "Poco común", "Rara")


def rows(seed: int = 7):
    """``(series, code, number, name, version, rarity, owned, condition, barcode)`` of the 1,200 pieces."""
    rng = random.Random(seed)
    names = [f"{a} {m}" for a in ANIMALS for m in MARKS]
    rng.shuffle(names)
    out = []
    for name, code, total in SERIES:
        for n in range(1, total + 1):
            owned = 0 if rng.random() < 0.3 else 1 if rng.random() < 0.88 else rng.randint(2, 4)
            out.append([name, code, f"{n:03d}/{total:03d}", names.pop(), "Brillante" if n % 29 == 0 else "", rng.choice(RARITIES), owned, rng.choice(("Nuevo", "Casi nuevo", "Usado")) if owned else "", ""])
    return out


def csv_text(seed: int = 7) -> str:
    head = "Serie;Código de serie;Número;Nombre;Versión;Rareza;Tengo;Estado;Código de barras"
    return "\n".join([head, *(";".join(str(v) for v in row) for row in rows(seed))]) + "\n"


def smudge(text: str, rng: random.Random, share: float = 0.06) -> str:
    """The text as a hurried OCR gives it back: some letters changed, lost or doubled."""
    like = {"o": "0", "l": "1", "i": "l", "e": "c", "a": "o", "n": "r", "s": "5", "b": "6", "m": "rn", "u": "v"}
    out = []
    for ch in text:
        if ch.isalpha() and rng.random() < share:
            out.append(rng.choice([like.get(ch.lower(), ch), "", ch + ch]))
        else:
            out.append(ch)
    return "".join(out)
