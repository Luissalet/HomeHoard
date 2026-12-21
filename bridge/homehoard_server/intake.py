"""Files that come from other apps and stay with an object: its photo and its papers."""
from __future__ import annotations

import base64
from pathlib import Path
from typing import Any

from . import tools as T
from .family_related import address

PHOTO_TYPES = {".jpg": "jpeg", ".jpeg": "jpeg", ".png": "png", ".webp": "webp"}
PAPER_KINDS = ("invoice", "receipt", "warranty", "manual", "contract", "other")


def _local_file(a: dict[str, Any]) -> Path:
    path = Path(T._arg(a, "path", str, required=True)).expanduser()
    if not path.is_absolute() or not path.is_file():
        raise T.ToolError("not_found", "No encuentro ese archivo.", "Pasa la ruta completa de un archivo de este ordenador.")
    return path


def t_item_photo(ctx: T.Ctx, a: dict[str, Any]) -> dict[str, Any]:
    item = T._resolve_item(ctx, T._arg(a, "item", str, required=True))
    path = _local_file(a)
    kind = PHOTO_TYPES.get(path.suffix.lower())
    if not kind:
        raise T.ToolError("invalid", "La foto tiene que ser JPEG, PNG o WebP.")
    data = f"data:image/{kind};base64," + base64.b64encode(path.read_bytes()).decode("ascii")
    ctx.store.patch_item(item["id"], {"photo_uri": data})
    saved = ctx.store.get("items", item["id"])
    return {"status": "saved", "item": T._item_out(ctx, saved), "photo": saved.get("photo_uri"), "uri": address("item", item["id"])}


def attach_paper(ctx: T.Ctx, item: dict[str, Any], path: Path, kind: str = "") -> dict[str, Any]:
    """File a paper in the paperwork app under the object's name and keep its address on the object's card."""
    sent = ctx.kafka.call("doc_add_file", {"path": str(path.resolve()), **({"kind": kind} if kind else {}), "item": (item.get("name") or "")[:160]}, timeout=180)
    if not sent["ok"]:
        return {"ok": False, "reason": sent["reason"], "message": sent["message"], "detail": sent.get("detail")}
    docs = sent["result"].get("documents") or []
    ids = [d["id"] for d in docs if d.get("id")] or [x for x in [sent["result"].get("duplicate_of")] if isinstance(x, str) and x]
    details = T.details_of(ctx, item["id"])
    if set(ids) - set(details["kafka_doc_ids"]):
        details = T.save_details(ctx, item["id"], {"kafka_doc_ids": list(dict.fromkeys([*details["kafka_doc_ids"], *ids]))})
    return {"ok": True, "created": sent["result"].get("created"), "duplicate_of": sent["result"].get("duplicate_of"), "uri": address("item", item["id"]),
            "documents": [{**{k: d.get(k) for k in ("id", "title", "kind", "kind_label", "issuer", "issue_date")}, "uri": T._paper_uri(d["id"]) if d.get("id") else None} for d in docs], "details": details}


def t_item_add_paper(ctx: T.Ctx, a: dict[str, Any]) -> dict[str, Any]:
    kind = T._arg(a, "kind", str, "")
    if kind and kind not in PAPER_KINDS:
        raise T.ToolError("invalid", "Tipo de documento no válido.", "Tipos: " + ", ".join(PAPER_KINDS))
    out = attach_paper(ctx, T._resolve_item(ctx, T._arg(a, "item", str, required=True)), _local_file(a), kind)
    if not out["ok"]:
        raise T.ToolError(out["reason"] or "kafka_unavailable", out["message"])
    return out


INTAKE_TOOLS = [
    T.Tool("home_item_photo", T._d("Give an object a photo from an image file on this computer. Poner foto a un objeto.",
                                   "JPEG, PNG or WebP; replaces the current photo.", "foto del objeto, cambiar imagen, añadir fotografía"),
           T._obj({"item": T.ITEM, "path": T.S("Full path of the image file.")}, ("item", "path")), False, t_item_photo),
    T.Tool("home_item_add_paper", T._d("File a paper of an object: invoice, warranty, manual… Añadir un papel a un objeto.",
                                       "The file is stored by the paperwork app and its address stays on the object's card.", "guardar la factura, añadir el manual, archivar la garantía del aparato"),
           T._obj({"item": T.ITEM, "path": T.S("Full path of the PDF, photo or document."), "kind": T.S("Kind of paper; empty lets the paperwork app decide.", enum=["", *PAPER_KINDS])}, ("item", "path")), False, t_item_add_paper),
]
