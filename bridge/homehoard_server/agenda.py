"""Maintenance tasks and due loan returns in the family agenda."""
from __future__ import annotations

import asyncio
from datetime import date, datetime
from typing import Any, Callable, Optional
from urllib.parse import quote

from . import maintenance as MT
from . import tools as T
from .family_related import address
from .hoard_link import fam_agenda
from .kafka import SOURCE as KAFKA_SOURCE

ID_PREFIX = "homehoard:maintenance:"
LOAN_PREFIX = "homehoard:loan:"
CHANGE_PATH = fam_agenda.CHANGE_PATH
BY_LAW = {"es": "La fecha la pone la norma; se corrige en Home", "en": "The rule sets the date; correct it in Home"}


def build_items(ctx: T.Ctx, date_from: date, date_to: date) -> list[dict[str, Any]]:
    p = T._paths(ctx)
    today = ctx.today()
    items: list[dict[str, Any]] = []
    for task in ctx.store.alive("maintenance_tasks"):
        day = MT.parse_day(task.get("next_due"))
        if task.get("paused") or day is None or day > date_to:
            continue
        overdue = day < today
        if day < date_from and not overdue:
            continue
        out = T._task_out(ctx, task, p)
        name = str(out["target"].get("name") or "")
        title = str(task.get("title") or "").strip()
        if not title:
            continue
        law = (task.get("basis") or "advice") == "law"
        rule = (out.get("legal_ref") if law else "") or out["basis_label"]
        items.append({"id": f"homehoard:maintenance:{task['id']}", "title": title + (f" ({name})" if name and MT.fold(name) not in MT.fold(title) else ""),
                      "start": day.isoformat(), "all_day": True, "kind": "maintenance", "priority": "high" if (overdue or law) else "normal",
                      "url": f"{ctx.app_url.rstrip('/')}/maintenance?task={quote(str(task['id']), safe='')}" if ctx.app_url else "",
                      "detail": f"{out['basis_label']}: {rule}"[:240] if law else f"{out['basis_label']}, {out['interval']}"[:240],
                      "can": ["done"] if law else ["move", "done"], **({"fixed": BY_LAW} if law else {})})
    for loan in ctx.store.alive("item_loans"):
        day = MT.parse_day(loan.get("due"))
        if not loan.get("remaining") or day is None or day > date_to:
            continue
        overdue = day < today
        if day < date_from and not overdue:
            continue
        label = f"Devolver {loan['item_name']}"
        items.append({"id": LOAN_PREFIX + loan["id"], "title": label, "start": day.isoformat(),
                      "all_day": True, "kind": "deadline", "priority": "high" if overdue else "normal",
                      "url": f"{ctx.app_url.rstrip('/')}/loans?loan={quote(loan['id'], safe='')}&from=hoard" if ctx.app_url else "",
                      "detail": f"Unidades por devolver: {loan['remaining']}", "can": ["move"]})
    items.sort(key=lambda i: (i["start"], i["title"]))
    return items


def make_provider(get_ctx: Callable[[], Optional[T.Ctx]]) -> Callable[[date, date, str], list[dict[str, Any]]]:
    """``provider(date_from, date_to, sphere)`` for ``fam_agenda.answer``; ``sphere`` is ignored (HomeHoard has no spheres)."""
    def provider(date_from: date, date_to: date, sphere: str) -> list[dict[str, Any]]:
        ctx = get_ctx()
        return build_items(ctx, date_from, date_to) if ctx is not None else []
    return provider


def change(ctx: T.Ctx, c: fam_agenda.Change) -> dict[str, Any]:
    """A maintenance task moved or done from the family calendar, through the same tools as everywhere, and what puts it back."""
    if c.kind == "loan" and c.action == "move":
        loan = next((x for x in ctx.store.alive("item_loans") if x["id"] == c.ref), None)
        if loan is None:
            raise fam_agenda.ChangeError("gone", "Ese préstamo ya no está en Home", "That loan is no longer in Home")
        T.t_loans(ctx, {"action": "reschedule", "loan": loan["id"], "due": (c.start.date() if isinstance(c.start, datetime) else c.start).isoformat()})
        return {"undo": {"action": "move", "start": loan["due"]}}
    task = next((t for t in ctx.store.alive("maintenance_tasks") if t["id"] == c.ref), None) if c.kind == "maintenance" else None
    if task is None:
        raise fam_agenda.ChangeError("gone", "Eso ya no está en Home", "That is no longer in Home") if c.kind == "maintenance" else \
            fam_agenda.ChangeError("fixed", "Eso se cambia en Home", "That is changed in Home")
    if c.action == "move":
        if (task.get("basis") or "advice") == "law":
            raise fam_agenda.ChangeError("fixed", BY_LAW["es"], BY_LAW["en"])
        day = c.start.date() if isinstance(c.start, datetime) else c.start
        T.t_maint_update(ctx, {"task": task["id"], "next_due": None if c.raw.get("counted") else day.isoformat()})
        return {"undo": {"action": "move", "start": task["next_due"], **({} if task.get("next_due_manual") else {"counted": True})}}
    if c.action == "done":
        T.t_maint_done(ctx, {"task": task["id"]})
        return {"undo": {"action": "reopen"}}
    if c.action == "reopen":
        try:
            T.t_maint_undo(ctx, {"task": task["id"]})
        except T.ToolError as exc:
            raise fam_agenda.ChangeError("conflict", str(exc)) from exc
        return {"undo": {"action": "done"}}
    raise fam_agenda.ChangeError("fixed", "Eso se cambia en Home", "That is changed in Home")


def answer_change(ctx: Optional[T.Ctx], raw: Any) -> tuple[int, dict[str, Any]]:
    """``(status, body)`` of ``POST /api/family/agenda/change``."""
    return asyncio.run(fam_agenda.answer_change(lambda c: change(ctx, c), raw))


def dedupe_key(task_id: str) -> str:
    """The key the maintenance task has in Kafka's Hoard (``source:external_key`` of the deadline the mirror files for it), so the
    hub's Today can show the task once when both agendas list it."""
    return f"{KAFKA_SOURCE}:{task_id}"


def answer(get_ctx: Callable[[], Optional[T.Ctx]], date_from: Any = None, date_to: Any = None, sphere: str = "") -> dict[str, Any]:
    """The body of ``GET /api/family/agenda``: the library's answer with a ``dedupe_key`` on every task (the library's normaliser
    keeps only the contract's own fields, so the key is added to what it returns)."""
    body = fam_agenda.answer(make_provider(get_ctx), date_from, date_to, sphere)
    for item in body.get("items") or []:
        if str(item.get("id", "")).startswith(ID_PREFIX):
            task_id = item["id"][len(ID_PREFIX):]
            item["dedupe_key"] = dedupe_key(task_id)
            item["uri"] = address("task", task_id)
        elif str(item.get("id", "")).startswith(LOAN_PREFIX):
            item["uri"] = address("loan", item["id"][len(LOAN_PREFIX):])
    return body
