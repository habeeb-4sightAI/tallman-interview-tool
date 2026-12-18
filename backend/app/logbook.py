"""Two logs, kept in MongoDB for the admin Activity page.

- `audit`: every change anyone makes (every POST, PUT, PATCH and DELETE, and data downloads): who, what, on which
  path, the result and how long it took. Endpoints add what changed with `note()`.
- `usage`: every AI call: what it was for, the model, tokens, cost (as OpenRouter reports it), time, and any error.

A request's record lives in a ContextVar box that the middleware starts; sign-in checks put who it is in it.
The box is a plain dict, so a dependency run in a thread or a task started inside the request still fills
the same one.
"""

import json
import logging
from contextvars import ContextVar

from . import db as D

log = logging.getLogger("logbook")

_box: ContextVar[dict | None] = ContextVar("logbook", default=None)
SECRET = {"key", "password", "token", "secret"}  # field names never written to the log
MAX_BODY = 4000  # characters of a request body kept; prompts and long texts are cut


def begin() -> dict:
    box = {"actor": None, "detail": {}}
    _box.set(box)
    return box


def as_actor(kind: str, id: str | None = None) -> None:
    """Who is making this request: "admin", or "rep" with their id."""
    if (box := _box.get()) is not None:
        box["actor"] = {"type": kind, **({"id": id} if id else {})}


def note(**detail) -> None:
    """What changed, added to this request's audit record."""
    if (box := _box.get()) is not None:
        box["detail"].update(detail)


def redact(body):
    if isinstance(body, dict):
        return {k: "(hidden)" if k.lower() in SECRET else redact(v) for k, v in body.items()}
    if isinstance(body, list):
        return [redact(v) for v in body]
    return body


def body_for_log(raw: bytes):
    """A JSON request body with secrets hidden, cut to MAX_BODY characters. None when it isn't JSON."""
    try:
        body = redact(json.loads(raw))
    except ValueError:
        return None
    text = json.dumps(body, ensure_ascii=False, default=str)
    return body if len(text) <= MAX_BODY else text[:MAX_BODY] + "…"


async def audit(record: dict) -> None:
    box = _box.get() or {}
    try:
        await D.db.audit.insert_one({"_id": D.new_id("aud"), "at": D.now(), "actor": box.get("actor"),
                                     **record, "detail": box.get("detail") or None})
    except Exception:  # noqa: BLE001 — the log never breaks the request it describes
        log.exception("couldn't save the audit record for %s", record.get("path"))


async def usage(record: dict) -> None:
    box = _box.get() or {}
    try:
        await D.db.usage.insert_one({"_id": D.new_id("use"), "at": D.now(), "actor": box.get("actor"), **record})
    except Exception:  # noqa: BLE001
        log.exception("couldn't save the usage record for %s", record.get("purpose"))


if __name__ == "__main__":
    assert redact({"email": "a@b.c", "password": "x", "nested": [{"key": "k", "key_attributes": "kept"}]}) == {
        "email": "a@b.c", "password": "(hidden)", "nested": [{"key": "(hidden)", "key_attributes": "kept"}]}
    assert body_for_log(b"not json") is None
    assert body_for_log(json.dumps({"text": "x" * 5000}).encode()).endswith("…")
    print("logbook ok")
