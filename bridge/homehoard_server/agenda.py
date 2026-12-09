"""Maintenance tasks and due loan returns in the family agenda."""
from __future__ import annotations

from datetime import date
from typing import Any, Callable, Optional
from urllib.parse import quote

from . import maintenance as MT
from . import tools as T
from .family_related import address
from .hoard_link import fam_agenda
from .kafka import SOURCE as KAFKA_SOURCE

ID_PREFIX = "homehoard:maintenance:"
LOAN_PREFIX = "homehoard:loan:"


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
                      "detail": f"{out['basis_label']}: {rule}"[:240] if law else f"{out['basis_label']} · {out['interval']}"[:240]})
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
                      "detail": f"Unidades por devolver: {loan['remaining']}"})
    items.sort(key=lambda i: (i["start"], i["title"]))
    return items


def make_provider(get_ctx: Callable[[], Optional[T.Ctx]]) -> Callable[[date, date, str], list[dict[str, Any]]]:
    """``provider(date_from, date_to, sphere)`` for ``fam_agenda.answer``; ``sphere`` is ignored (HomeHoard has no spheres)."""
    def provider(date_from: date, date_to: date, sphere: str) -> list[dict[str, Any]]:
        ctx = get_ctx()
        return build_items(ctx, date_from, date_to) if ctx is not None else []
    return provider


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
