"""Admin views: overview table, transcripts, compare, export, question bank, prompts, summaries."""

import asyncio
import csv
import io
import json
import logging
import re
from datetime import UTC, datetime, timedelta

from bson import ObjectId

from . import ai, invites, logbook, settings
from . import db as D
from .interview import (_asked_sections, attribute_id, category_tree, cats_of, full_name, full_names, key_attributes,
                        part_a_sections, section_of)
from .interview import system_prompt as interview_prompt

log = logging.getLogger("admin")


def _thread_words(turns: list[dict]) -> list[dict]:
    """Words in a main answer plus its "more detail" answer: what §11 measures."""
    by_root: dict[str, dict] = {}
    for t in turns:
        if t["turn_type"] in ("follow_up", "aside"):
            continue
        root = t.get("parent_turn_id") or t["_id"]
        cur = by_root.setdefault(root, {"words": 0, "answered": False, "rep": t["rep_id"]})
        cur["words"] += t["answer_word_count"]
        if t["turn_type"] == "main" and t["answer_status"] == "answered":
            cur["answered"] = True
    return [x for x in by_root.values() if x["answered"]]


def _pct(part: int, whole: int) -> int | None:
    return round(part / whole * 100) if whole else None


def _avg(xs: list[int]) -> int | None:
    return round(sum(xs) / len(xs)) if xs else None


def _insights(reps, rows, turns) -> dict:
    """Overall participation: the funnel from added to finished, and recent activity."""
    week = datetime.now(UTC) - timedelta(days=7)
    mains = [t for t in turns if t["turn_type"] == "main"]
    return {
        "funnel": {
            "added": len(reps),
            "invited": sum(bool(r.get("invited_at") or r.get("password_set_at")) for r in reps),
            "signed_up": sum(bool(r.get("password_set_at")) for r in reps),
            "started": len({t["rep_id"] for t in mains}),
            "general_done": sum(r["general_done"] for r in rows),
            "in_category": sum(r["cats_started"] > 0 for r in rows),
        },
        "active_7d": sum(bool(r.get("last_active_at")) and r["last_active_at"] >= week for r in reps),
        "answers_7d": sum(t["answer_status"] == "answered" and _at(t) >= week for t in turns),
        "skipped": sum(t["answer_status"] == "skipped" for t in mains),
        "dont_know": sum(t["answer_status"] == "dont_know" for t in mains),
    }


_EPOCH = datetime(1970, 1, 1, tzinfo=UTC)


def _at(t: dict) -> datetime:
    return t.get("answered_at") or _EPOCH


def _summary(turns: list[dict], done: set[str]) -> dict:
    """The same numbers for any slice of turns: people, answers and how they answered.
    `done` = people who confirmed (finished) this slice."""
    week = datetime.now(UTC) - timedelta(days=7)
    mains = [t for t in turns if t["turn_type"] == "main"]
    answered = [t for t in turns if t["answer_status"] == "answered"]
    threads = _thread_words(turns)
    started = {t["rep_id"] for t in mains}
    last = max((_at(t) for t in mains), default=None)
    return {
        "started": len(started),
        "done": len(done & started),
        "in_progress": len(started - done),
        "active_7d": len({t["rep_id"] for t in mains if _at(t) >= week}),
        "answers": len(answered),
        "avg_words": _avg([x["words"] for x in threads]),
        "over25": _pct(sum(x["words"] >= 25 for x in threads), len(threads)),
        "voice": _pct(sum(bool(t.get("input_mode")) and t["input_mode"] != "typed" for t in answered), len(answered)),
        "skipped": sum(t["answer_status"] == "skipped" for t in mains),
        "dont_know": sum(t["answer_status"] == "dont_know" for t in mains),
        "follow_ups": sum(t["turn_type"] == "follow_up" for t in turns),
        "last_at": last if last and last > _EPOCH else None,
    }


async def _listed(used: set) -> tuple[list[dict], dict[str, str]]:
    """The categories admin screens list, by full name: every category, and the subcategories in `used` (those with
    answers, say: listing all of them would bury the rest). And every category id's full name."""
    tree = await category_tree()
    names = full_names(tree)
    return [c | {"name": names[c["_id"]]} for top in tree for c in (top, *top["subs"])
            if "subs" in c or c["_id"] in used], names


async def stats(scope: str) -> dict | None:
    """The overview's breakdown. scope "" = one row per category; "general" = the general
    interview by section; a category id = that category by question. Both of the latter
    also list the people in it. None if the category doesn't exist."""
    proj = {"question_text": 0, "answer_text": 0, "stt_text": 0}
    names = {r["_id"]: r["name"] for r in await D.db.reps.find({}, {"name": 1}).to_list()}

    if not scope:
        turns = await D.db.turns.find({"category_id": {"$ne": None}}, proj).to_list()
        confs = await D.db.confirmations.find({"category_id": {"$ne": None}}, {"rep_id": 1, "category_id": 1}).to_list()
        rows = []
        for c in sorted((await _listed({t["category_id"] for t in turns}))[0], key=lambda c: c["name"].lower()):
            mine = [t for t in turns if t["category_id"] == c["_id"]]
            done = {x["rep_id"] for x in confs if x["category_id"] == c["_id"]}
            rows.append({"id": c["_id"], "name": c["name"], **_summary(mine, done)})
        return {"scope": "", "categories": rows}

    if scope == "general":
        cid, label = None, "General interview"
    else:
        label = await full_name(scope)
        if not label:
            return None
        cid = scope
    turns = await D.db.turns.find({"category_id": cid}, proj).to_list()
    confs = await D.db.confirmations.find({"category_id": cid}, {"rep_id": 1, "section": 1}).to_list()

    if cid is None:
        sections = await _asked_sections()
        by_rep: dict[str, set] = {}
        for x in confs:
            by_rep.setdefault(x["rep_id"], set()).add(x["section"])
        live = {x["id"] for x in sections}
        done = {r for r, secs in by_rep.items() if sections and live <= secs}
        parts = [{
            "id": x["id"], "name": x["title"],
            **_summary([t for t in turns if section_of(t["question_id"]) == x["id"]],
                       {c["rep_id"] for c in confs if c["section"] == x["id"]}),
        } for x in sections]
        progress = {r: len(secs & live) for r, secs in by_rep.items()}
        total = len(sections)
    else:
        done = {x["rep_id"] for x in confs}
        texts = {q["question_id"]: q["text"] async for q in D.db.questions.find(
            {"question_id": {"$regex": "^C"}}, {"question_id": 1, "text": 1, "active": 1}).sort("active", 1)}
        texts |= {attribute_id(a): f"Key attribute: {a}"
                  for a in key_attributes(await D.db.categories.find_one({"_id": cid}, {"key_attributes": 1}))}
        qids = sorted({t["question_id"] for t in turns if t["turn_type"] == "main"},
                      key=lambda q: [int(x) if x.isdigit() else x for x in re.split(r"(\d+)", q)])
        parts = [{"id": q, "name": texts.get(q) or (f"Anything else ({q[2:]})" if q.startswith("C+") else q),
                  **_summary([t for t in turns if t["question_id"] == q], set())} for q in qids]
        progress, total = {}, None

    people = []
    for rid in {t["rep_id"] for t in turns if t["turn_type"] == "main"}:
        s = _summary([t for t in turns if t["rep_id"] == rid], done)
        people.append({"id": rid, "name": names.get(rid, "Removed person"), "done": rid in done,
                       "sections_done": progress.get(rid, 0) if total is not None else None,
                       **{k: s[k] for k in ("answers", "avg_words", "skipped", "dont_know", "last_at")}})
    people.sort(key=lambda p: (not p["done"], -p["answers"], p["name"]))
    return {"scope": scope, "label": label, "summary": _summary(turns, done),
            "sections_total": total, "parts": parts, "people": people}


def _places(tree: list[dict]) -> dict[str, dict]:
    """Category id -> where it sits: its own name, its top category, and its place in sheet order."""
    out, n = {}, 0
    for top in tree:
        out[top["_id"]] = {"name": top["name"], "parent_id": None, "parent": None, "top": top["_id"], "order": n}
        n += 1
        for s in top["subs"]:
            out[s["_id"]] = {"name": s["name"], "parent_id": top["_id"], "parent": top["name"], "top": top["_id"],
                             "order": n}
            n += 1
    return out


def _worked_in(mine: list[dict], done: set[str], places: dict[str, dict]) -> list[dict]:
    """The categories one person has answered in, in sheet order: answers, last answer, finished or not."""
    by: dict[str, list[dict]] = {}
    for t in mine:
        if t["category_id"]:
            by.setdefault(t["category_id"], []).append(t)
    by = {c: ts for c, ts in by.items() if any(t["turn_type"] == "main" for t in ts)}
    gone = {"name": "Removed category", "parent_id": None, "parent": None, "order": 10**6}
    rows = []
    for cid, ts in by.items():
        p = places.get(cid, gone)
        last = max((_at(t) for t in ts), default=_EPOCH)
        rows.append({"id": cid, "name": p["name"], "parent_id": p["parent_id"], "parent": p["parent"],
                     "done": cid in done, "answers": sum(t["answer_status"] == "answered" for t in ts),
                     "last_at": last if last > _EPOCH else None, "_order": p["order"]})
    return [{k: v for k, v in r.items() if k != "_order"} for r in sorted(rows, key=lambda r: r["_order"])]


async def overview() -> dict:
    reps = await D.db.reps.find().sort("created_at", 1).to_list()
    turns = await D.db.turns.find({}, {"question_text": 0, "answer_text": 0, "stt_text": 0}).to_list()
    confs = await D.db.confirmations.find({}, {"rep_id": 1, "section": 1, "category_id": 1}).to_list()
    sessions = {s["_id"]: s for s in await D.db.sessions.find(
        {}, {"rep_id": 1, "category_id": 1, "section": 1, "status": 1, "started_at": 1}).to_list()}
    cats, names = await _listed({t["category_id"] for t in turns})
    tree = await category_tree()
    places = _places(tree)
    sec_title = {x["id"]: x["title"] for x in await part_a_sections()}
    threads = _thread_words(turns)
    part_a = len(await _asked_sections())

    def latest(rep_id: str, mine: list[dict]) -> dict | None:
        """What this person did last: the sitting of their newest answer, or else their newest sitting."""
        t = max((t for t in mine if t.get("answered_at")), key=_at, default=None)
        s = sessions.get(t["session_id"]) if t else max(
            (s for s in sessions.values() if s["rep_id"] == rep_id), key=lambda s: s["started_at"], default=None)
        if not s:
            return None
        title = (names.get(s["category_id"], "Removed category") if s["category_id"]
                 else f"General interview · {sec_title.get(s['section'], s['section'])}")
        return {"title": title, "status": s["status"], "at": _at(t) if t else s["started_at"]}

    rows = []
    for r in reps:
        mine = [t for t in turns if t["rep_id"] == r["_id"]]
        mains = [t for t in mine if t["turn_type"] == "main"]
        th = [t for t in threads if t["rep"] == r["_id"]]
        rconfs = [c for c in confs if c["rep_id"] == r["_id"]]
        answered = [t for t in mine if t["answer_status"] == "answered"]
        rows.append({
            "id": r["_id"],
            "name": r["name"],
            "invite_token": r["invite_token"],
            "email": r.get("email"),
            "role": r.get("role"),
            "password_set_at": r.get("password_set_at"),
            "invited_at": r.get("invited_at"),
            "invite_method": r.get("invite_method"),
            "last_active_at": r.get("last_active_at"),
            "sections_done": len({c["section"] for c in rconfs if not c["category_id"]}),
            "sections_started": len({section_of(t["question_id"]) for t in mains if not t["category_id"]}),
            "general_done": part_a > 0 and len({c["section"] for c in rconfs if not c["category_id"]}) >= part_a,
            "cats_done": len({c["category_id"] for c in rconfs if c["category_id"]}),
            "cats_started": len({t["category_id"] for t in mains if t["category_id"]}),
            "answered": len(th),
            "avg_words": round(sum(t["words"] for t in th) / len(th)) if th else None,
            "over25": _pct(sum(t["words"] >= 25 for t in th), len(th)),
            "answers": len(answered),
            "voice": _pct(sum(bool(t.get("input_mode")) and t["input_mode"] != "typed" for t in answered), len(answered)),
            "categories": _worked_in(mine, {c["category_id"] for c in rconfs if c["category_id"]}, places),
            "latest": latest(r["_id"], mine),
        })

    answered = [t for t in turns if t["answer_status"] == "answered"]
    return {
        "insights": _insights(reps, rows, turns),
        "can_send_email": invites.can_send(),
        "rows": rows,
        "part_a": part_a,
        # How many subcategories each category has, answered or not.
        "sub_counts": {c["_id"]: len(c["subs"]) for c in tree},
        # Coverage: how many people have started and finished each category.
        "categories": [{
            "id": c["_id"], "name": c["name"], "parent_id": c.get("parent_id"),
            "started": len({t["rep_id"] for t in turns if t["turn_type"] == "main" and t["category_id"] == c["_id"]}),
            "done": len({x["rep_id"] for x in confs if x["category_id"] == c["_id"]}),
            "answers": sum(t["category_id"] == c["_id"] for t in answered),
        } for c in cats],
        "totals": {
            "people": len(reps),
            "answers": len(answered),
            "over25": _pct(sum(t["words"] >= 25 for t in threads), len(threads)),
            "voice": _pct(sum(bool(t.get("input_mode")) and t["input_mode"] != "typed" for t in answered), len(answered)),
            "follow_ups": sum(t["turn_type"] == "follow_up" for t in turns),
        },
    }


async def add_categories(names: list[str]) -> int:
    existing = await D.db.categories.find().to_list()
    have = {c["name"].lower() for c in existing if not c.get("parent_id")}
    # Number from the highest id, not the count: a removed category leaves a gap.
    n = max((int(c["_id"].rsplit("_", 1)[1]) for c in existing if re.fullmatch(r"cat_\d+", c["_id"])), default=0)
    fresh = []
    for name in dict.fromkeys(x.strip() for x in names if x.strip()):
        if name.lower() not in have:
            n += 1
            fresh.append({"_id": f"cat_{n:03d}", "name": name})
            have.add(name.lower())
    if fresh:
        await D.db.categories.insert_many(fresh)
    return len(fresh)


async def edit_rep(rep_id: str, name: str, role: str, email: str) -> tuple[int, str] | None:
    """Returns None when saved, else (HTTP status, message)."""
    rep = await D.db.reps.find_one({"_id": rep_id})
    if not rep:
        return 404, "Not found"
    name, role, email = name.strip(), role.strip(), email.strip()
    if not name:
        return 400, "Name can’t be empty"
    if email and not invites.valid_email(email):
        return 400, "That email address doesn’t look right"
    update = {"name": name, "role": role or None, "email": email or None}
    if rep.get("password_hash"):
        if not email:
            return 400, "They sign in with this email, so it can’t be empty"
        update["login"] = email.lower()
        if await D.db.reps.find_one({"login": update["login"], "_id": {"$ne": rep_id}}):
            return 409, "That email is already used by another account"
    await D.db.reps.update_one({"_id": rep_id}, {"$set": update})
    return None


async def _purge(q: dict, audio_q: dict) -> dict:
    """Delete the turns, sessions and confirmations matching q, and the recordings matching audio_q."""
    files = await D.db["audio.files"].find(audio_q, {"_id": 1}).to_list()
    for f in files:
        await D.audio.delete(f["_id"])
    answers = (await D.db.turns.delete_many(q)).deleted_count
    await D.db.sessions.delete_many(q)
    await D.db.confirmations.delete_many(q)
    await D.db.summaries.delete_many(q)
    # A story holds everyone's words in its category: it goes when any of them, or the category, goes.
    await D.db.stories.delete_many({"rep_ids": q["rep_id"]} if "rep_id" in q else q)
    return {"answers": answers, "recordings": len(files)}


async def remove_rep(rep_id: str) -> dict | None:
    if not await D.db.reps.find_one({"_id": rep_id}):
        return None
    await D.db.auth_sessions.delete_many({"rep_id": rep_id})
    out = await _purge({"rep_id": rep_id}, {"metadata.rep_id": rep_id})
    await D.db.reps.delete_one({"_id": rep_id})
    return out


async def rename_category(category_id: str, name: str) -> tuple[int, str] | None:
    """Returns None when saved, else (HTTP status, message)."""
    cat = await D.db.categories.find_one({"_id": category_id})
    if not cat:
        return 404, "Not found"
    name = name.strip()
    if not name:
        return 400, "Name can’t be empty"
    # A name clashes only with its siblings: two categories can each have "Accessories".
    others = await D.db.categories.find({"_id": {"$ne": category_id}, "parent_id": cat.get("parent_id")},
                                        {"name": 1}).to_list()
    if any(c["name"].lower() == name.lower() for c in others):
        return 409, ("Another subcategory here already has that name" if cat.get("parent_id")
                     else "Another category already has that name")
    await D.db.categories.update_one({"_id": category_id}, {"$set": {"name": name}})
    return None


async def remove_category(category_id: str) -> dict | tuple[int, str] | None:
    """Removes the category, its subcategories, and everything recorded in any of them. A subcategory with answers
    must be removed on its own first (its own typed confirmation and download): (409, message). None if not found."""
    if not await D.db.categories.find_one({"_id": category_id}):
        return None
    subs = await D.db.categories.find({"parent_id": category_id}, {"name": 1}).to_list()
    if used := [x["name"] for x in subs if await D.db.turns.find_one({"category_id": x["_id"]}, {"_id": 1})]:
        return 409, f"People have answered in {', '.join(used)}. Remove {'that subcategory' if len(used) == 1 else 'those subcategories'} first."
    ids = [category_id, *(x["_id"] for x in subs)]
    sessions = await D.db.sessions.distinct("_id", {"category_id": {"$in": ids}})
    out = await _purge({"category_id": {"$in": ids}}, {"metadata.session_id": {"$in": sessions}})
    # Questions only these categories asked go with them; ones shared with other categories just drop them.
    for q in await D.db.questions.find({"section": "C"}).to_list():
        cids = cats_of(q)
        if not set(ids) & set(cids):
            continue
        left = [c for c in cids if c not in ids]
        if not left:
            await D.db.questions.delete_one({"_id": q["_id"]})
        else:
            await D.db.questions.update_one({"_id": q["_id"]}, {
                "$set": {"category_ids": left}, "$unset": {"category_id": ""}})
    await D.db.categories.delete_many({"_id": {"$in": ids}})
    return out


async def category_list() -> list[dict]:
    """With each subcategory's answers and how many people gave them, for its remove confirmation."""
    used: dict[str, dict] = {}
    async for t in D.db.turns.find({"category_id": {"$regex": r"^sub_"}, "answer_status": "answered"},
                                   {"category_id": 1, "rep_id": 1}):
        u = used.setdefault(t["category_id"], {"answers": 0, "people": set()})
        u["answers"] += 1
        u["people"].add(t["rep_id"])
    return [{"id": c["_id"], "name": c["name"],
             "subcategories": [{"id": x["_id"], "name": x["name"], "interview": bool(x.get("interview")),
                                "key_attributes": x.get("key_attributes") or "", "notes": x.get("notes") or "",
                                "answers": (u := used.get(x["_id"], {})).get("answers", 0), "people": len(u.get("people", ()))}
                               for x in c["subs"]]}
            for c in await category_tree()]


async def add_subcategories(category_id: str, names: list[str]) -> int | None:
    """New subcategories go last, not interviewed until ticked. None if there is no such top-level category."""
    if not await D.db.categories.find_one({"_id": category_id, "parent_id": None}):
        return None
    sibs = await D.db.categories.find({"parent_id": category_id}, {"name": 1, "order": 1}).to_list()
    have = {x["name"].lower() for x in sibs}
    order = max((x.get("order", 0) for x in sibs), default=0)
    n = max((int(x["_id"][4:]) for x in await D.db.categories.find({"_id": {"$regex": r"^sub_\d+$"}}, {"_id": 1}).to_list()),
            default=0)
    fresh = []
    for name in dict.fromkeys(x.strip() for x in names if x.strip()):
        if name.lower() not in have:
            n, order = n + 1, order + 1
            fresh.append({"_id": f"sub_{n:04d}", "name": name, "parent_id": category_id, "order": order,
                          "interview": False, "key_attributes": "", "notes": ""})
            have.add(name.lower())
    if fresh:
        await D.db.categories.insert_many(fresh)
    return len(fresh)


async def edit_subcategory(category_id: str, interview: bool, key_attributes: str, notes: str) -> bool:
    res = await D.db.categories.update_one(
        {"_id": category_id, "parent_id": {"$ne": None}},
        {"$set": {"interview": interview, "key_attributes": key_attributes.strip(), "notes": notes.strip()}})
    return bool(res.matched_count)


def _turn_out(t: dict, lengths: dict[str, int | None] | None = None) -> dict:
    """A turn for the admin, with each recording's length in ms (audio_ms, in audio_ids order)."""
    out = {k: v for k, v in t.items() if k != "client_msg_id"} | {"id": t["_id"]}
    return out | {"audio_ms": [(lengths or {}).get(a) for a in t.get("audio_ids") or []]}


async def _audio_lengths(turns: list[dict]) -> dict[str, int | None]:
    """Recording lengths by audio id, as the page measured them when it uploaded them. Browser WebM
    files don't carry their own length, so the player can't read it from the file."""
    ids = [ObjectId(a) for t in turns for a in t.get("audio_ids") or [] if ObjectId.is_valid(a)]
    if not ids:
        return {}
    return {str(f["_id"]): (f.get("metadata") or {}).get("duration_ms")
            async for f in D.db["audio.files"].find({"_id": {"$in": ids}}, {"metadata.duration_ms": 1})}


async def rep_detail(rep_id: str) -> dict | None:
    rep = await D.db.reps.find_one({"_id": rep_id})
    if not rep:
        return None
    sessions = await D.db.sessions.find({"rep_id": rep_id}).sort("started_at", -1).to_list()
    turns = await D.db.turns.find({"rep_id": rep_id}).sort("answered_at", 1).to_list()
    confs = await D.db.confirmations.find({"rep_id": rep_id}).to_list()
    tree = await category_tree()
    cat_name, places = full_names(tree), _places(tree)
    sec_title = {x["id"]: x["title"] for x in await part_a_sections()}
    lengths = await _audio_lengths(turns)

    def where(s: dict) -> dict:
        """The compartment a sitting files under: the general interview, or its top category (and subcategory)."""
        if not s["category_id"]:
            return {"group": "general", "group_name": "General interview", "sub_name": None}
        p = places.get(s["category_id"])
        if not p:
            return {"group": s["category_id"], "group_name": "Removed category", "sub_name": None}
        return {"group": p["top"], "group_name": p["parent"] or p["name"], "sub_name": p["name"] if p["parent"] else None}

    return {
        "name": rep["name"],
        "role": rep.get("role"),
        "email": rep.get("email"),
        "last_active_at": rep.get("last_active_at"),
        "group_order": ["general", *(t["_id"] for t in tree)],
        # Every subcategory of each category this person worked in, answered or not, in sheet order.
        "subcategories": {t["_id"]: [{"id": x["_id"], "name": x["name"]} for x in t["subs"]]
                          for t in tree if any(where(s)["group"] == t["_id"] for s in sessions)},
        "sessions": [
            {
                "id": s["_id"],
                **where(s),
                "section": s.get("section"),
                "title": cat_name.get(s["category_id"], "Category") if s["category_id"]
                else f"{s['section']} · {sec_title.get(s['section'], s['section'])}",
                "revisit": s.get("revisit", False),
                "status": s["status"],
                "started_at": s["started_at"],
                "category_id": s["category_id"],
                "turns": [_turn_out(t, lengths) for t in turns if t["session_id"] == s["_id"]],
                "confirmations": [{"id": c["_id"], "rep_edit": c["rep_edit"], "confirmed_at": c["confirmed_at"],
                                   "in_summary": c.get("in_summary", False)}
                                  for c in confs if c["session_id"] == s["_id"]],
            }
            for s in sessions
        ],
    }


async def questions() -> list[dict]:
    qs = await D.db.questions.find({"active": True}).to_list()
    key = lambda q: [int(x) if x.isdigit() else x for x in re.split(r"(\d+)", q["question_id"])]  # noqa: E731
    return [{"id": q["question_id"], "text": q["text"]} for q in sorted(qs, key=key)]


async def compare(question_id: str, category_id: str | None) -> list[dict]:
    """Every person's thread (main answer + follow-ups) for one question."""
    q: dict = {"question_id": question_id}
    if question_id.startswith("C"):
        if category_id:
            q["category_id"] = category_id
    else:
        q["category_id"] = None
    turns = await D.db.turns.find(q).sort("answered_at", 1).to_list()
    reps = await D.db.reps.find({}, {"name": 1}).to_list()
    lengths = await _audio_lengths(turns)
    return [
        {"name": r["name"], "turns": [_turn_out(t, lengths) for t in turns if t["rep_id"] == r["_id"]]}
        for r in reps if any(t["rep_id"] == r["_id"] for t in turns)
    ]


# ── Question bank ────────────────────────────────────────────


async def question_bank() -> dict:
    docs = await D.db.questions.find().sort("version", 1).to_list()
    cats, cat_name = await _listed({c for q in docs for c in cats_of(q)})
    secs = [{**x, "part": "A"} for x in await part_a_sections()] + [{"id": "C", "part": "B", "title": "Category questions"}]
    # Distinct people with any turn on each question, any version.
    cur = await D.db.turns.aggregate([
        {"$group": {"_id": {"q": "$question_id", "r": "$rep_id"}}},
        {"$group": {"_id": "$_id.q", "n": {"$sum": 1}}},
    ])
    asked = {x["_id"]: x["n"] for x in await cur.to_list()}
    latest = {q["question_id"]: q for q in docs}  # sorted by version, so the last one wins
    active = {q["question_id"]: q for q in docs if q["active"]}

    def order(q: dict) -> tuple:  # shared first, then the ones for chosen categories, each in asking order
        return bool(cats_of(q)), q["order"]

    def out(q: dict) -> dict:
        cids = sorted(cats_of(q), key=lambda c: cat_name.get(c, c))
        return {"id": q["question_id"], "text": q["text"], "version": q["version"], "optional": q["optional"],
                "short_ok": q["short_ok"], "category_ids": cids, "asked": asked.get(q["question_id"], 0)}

    return {
        "sections": [{
            "id": s["id"],
            "title": s["title"],
            "part": s["part"],
            "questions": [out(q) for q in sorted(active.values(), key=order) if q["section"] == s["id"]],
            "removed": [out(q) for q in sorted(latest.values(), key=order)
                        if q["section"] == s["id"] and q["question_id"] not in active],
        } for s in secs],
        "categories": [{"id": c["_id"], "name": c["name"], "skip": c.get("skip") or []} for c in cats],
    }


async def _question_error(section: str, text: str, category_ids: list[str]) -> tuple[int, str] | None:
    if not text:
        return 400, "The question can’t be empty"
    if section != "C" and not await D.db.sections.find_one({"_id": section}):
        return 400, "Unknown section"
    if category_ids and section != "C":
        return 400, "Only category questions can belong to chosen categories"
    if category_ids and await D.db.categories.count_documents({"_id": {"$in": category_ids}}) != len(category_ids):
        return 400, "Unknown category"
    return None


def _clean_ids(category_ids: list[str] | None) -> list[str]:
    """Without blanks or repeats, in the order given."""
    return list(dict.fromkeys(c for c in category_ids or [] if c))


async def add_question(section: str, text: str, optional: bool, short_ok: bool,
                       category_ids: list[str]) -> tuple[int, str] | str:
    """Returns the new question's id, else (HTTP status, message). No categories = asked in every category."""
    text, category_ids = text.strip(), _clean_ids(category_ids)
    if err := await _question_error(section, text, category_ids):
        return err
    docs = await D.db.questions.find({"section": section}, {"question_id": 1, "order": 1}).to_list()
    # Every doc counts, removed and old versions too, so an id is never reused while anything refers to it.
    n = max((int(d["question_id"].rsplit(".", 1)[-1].lstrip("C")) for d in docs), default=0) + 1
    qid = f"C{n}" if section == "C" else f"{section}.{n}"
    await D.db.questions.insert_one({
        "_id": f"{qid}@v1", "question_id": qid, "part": "B" if section == "C" else "A", "section": section,
        "text": text, "order": max((d["order"] for d in docs), default=0) + 1, "version": 1,
        "short_ok": short_ok, "optional": optional, "category_ids": category_ids, "active": True,
    })
    return qid


async def edit_question(question_id: str, text: str, optional: bool, short_ok: bool,
                        category_ids: list[str] | None) -> tuple[int, str] | int:
    """Returns the active version after the edit, else (HTTP status, message). category_ids None = unchanged."""
    cur = await D.db.questions.find_one({"question_id": question_id, "active": True})
    if not cur:
        return 404, "Not found"
    text = text.strip()
    category_ids = cats_of(cur) if category_ids is None else _clean_ids(category_ids)
    if err := await _question_error(cur["section"], text, category_ids):
        return err
    fields = {"optional": optional, "short_ok": short_ok, "category_ids": category_ids}
    if text != cur["text"]:
        # New wording gets a new version only when something already refers to this one,
        # so earlier answers keep the wording they were given. A fresh typo is fixed in place.
        ref = {"question_id": question_id, "question_version": cur["version"]}
        if await D.db.turns.find_one(ref, {"_id": 1}) or await D.db.sessions.find_one(
                {"pending.question_id": question_id, "pending.question_version": cur["version"]}, {"_id": 1}):
            top = await D.db.questions.find_one({"question_id": question_id}, sort=[("version", -1)])
            v = top["version"] + 1
            new = {**cur, **fields, "_id": f"{question_id}@v{v}", "text": text, "version": v}
            new.pop("category_id", None)
            await D.db.questions.insert_one(new)
            await D.db.questions.update_one({"_id": cur["_id"]}, {"$set": {"active": False}})
            return v
        fields["text"] = text
    await D.db.questions.update_one({"_id": cur["_id"]}, {"$set": fields, "$unset": {"category_id": ""}})
    return cur["version"]


async def remove_question(question_id: str) -> bool | None:
    """True when deleted outright; False when kept but no longer asked (it has answers); None if unknown."""
    if not await D.db.questions.find_one({"question_id": question_id}, {"_id": 1}):
        return None
    if await D.db.turns.find_one({"question_id": question_id}, {"_id": 1}) or await D.db.sessions.find_one(
            {"pending.question_id": question_id}, {"_id": 1}):
        await D.db.questions.update_many({"question_id": question_id}, {"$set": {"active": False}})
        return False
    await D.db.questions.delete_many({"question_id": question_id})
    return True


async def restore_question(question_id: str) -> bool:
    top = await D.db.questions.find_one({"question_id": question_id}, sort=[("version", -1)])
    if not top:
        return False
    await D.db.questions.update_many({"question_id": question_id, "_id": {"$ne": top["_id"]}}, {"$set": {"active": False}})
    await D.db.questions.update_one({"_id": top["_id"]}, {"$set": {"active": True}})
    return True


async def set_skip(category_id: str, question_id: str, skip: bool) -> tuple[int, str] | None:
    """Switch a shared category question off (skip) or back on for one category."""
    if not await D.db.categories.find_one({"_id": category_id}, {"_id": 1}):
        return 404, "Unknown category"
    q = await D.db.questions.find_one({"question_id": question_id}, {"section": 1, "category_id": 1, "category_ids": 1})
    if not q:
        return 404, "Not found"
    if q["section"] != "C" or cats_of(q):
        return 400, "Only questions asked in every category can be switched off for one"
    op = "$addToSet" if skip else "$pull"
    await D.db.categories.update_one({"_id": category_id}, {op: {"skip": question_id}})
    return None


async def move_question(question_id: str, up: bool, category_id: str | None = None) -> bool | None:
    """Swap places with the neighbouring active question in the same section and scope. None if not active.
    Shared questions move among shared ones; the others among those for chosen categories, or, given
    `category_id`, among that category's own (so the move is the one the admin sees for that category)."""
    cur = await D.db.questions.find_one({"question_id": question_id, "active": True})
    if not cur:
        return None
    shared = not cats_of(cur)
    peers = [q for q in await D.db.questions.find({"section": cur["section"], "active": True}).sort("order", 1).to_list()
             if (not cats_of(q) if shared else bool(cats_of(q)) and (not category_id or category_id in cats_of(q)))]
    if all(q["question_id"] != question_id for q in peers):
        return False
    i = next(i for i, q in enumerate(peers) if q["question_id"] == question_id) + (-1 if up else 1)
    if not 0 <= i < len(peers):
        return False
    other = peers[i]
    # `order` lives on every version, so both questions keep their place across versions.
    await D.db.questions.update_many({"question_id": question_id}, {"$set": {"order": other["order"]}})
    await D.db.questions.update_many({"question_id": other["question_id"]}, {"$set": {"order": cur["order"]}})
    return True


# ── Sections (Part A) ────────────────────────────────────────


async def add_section(title: str) -> tuple[int, str] | str:
    """Returns the new section's id, else (HTTP status, message)."""
    title = title.strip()
    if not title:
        return 400, "The title can’t be empty"
    ids = await D.db.sections.distinct("_id") + await D.db.questions.distinct("section")
    n = max((int(x[1:]) for x in ids if re.fullmatch(r"G\d+", x)), default=0) + 1
    last = await D.db.sections.find_one(sort=[("order", -1)])
    await D.db.sections.insert_one({"_id": f"G{n}", "title": title, "order": (last["order"] if last else 0) + 1})
    return f"G{n}"


async def rename_section(section_id: str, title: str) -> tuple[int, str] | None:
    if not await D.db.sections.find_one({"_id": section_id}):
        return 404, "Not found"
    if not title.strip():
        return 400, "The title can’t be empty"
    await D.db.sections.update_one({"_id": section_id}, {"$set": {"title": title.strip()}})
    return None


async def remove_section(section_id: str) -> tuple[int, str] | None:
    if not await D.db.sections.find_one({"_id": section_id}):
        return 404, "Not found"
    if await D.db.questions.find_one({"section": section_id}, {"_id": 1}):
        return 400, "Remove its questions first"
    await D.db.sections.delete_one({"_id": section_id})
    return None


async def move_section(section_id: str, up: bool) -> bool | None:
    secs = await part_a_sections()
    i = next((i for i, x in enumerate(secs) if x["id"] == section_id), None)
    if i is None:
        return None
    j = i + (-1 if up else 1)
    if not 0 <= j < len(secs):
        return False
    await D.db.sections.update_one({"_id": section_id}, {"$set": {"order": secs[j]["order"]}})
    await D.db.sections.update_one({"_id": secs[j]["id"]}, {"$set": {"order": secs[i]["order"]}})
    return True


# ── Prompt ───────────────────────────────────────────────────


async def prompt(name: str = "interviewer") -> dict:
    """`name` is one of ai.PROMPTS."""
    p = await D.db.prompts.find_one({"name": name, "active": True})
    default = ai.PROMPTS[name]
    text = p["text"] if p else default
    custom = text.strip() != default.strip()
    cfg = await settings.load()
    return {
        "text": text,
        "default": default,
        "custom": custom,
        "updated_at": p["created_at"] if p and custom else None,
        "model": cfg["model.interviewer"] if name == "interviewer" else cfg["model.summary"],
        "turn_example": ai.turn_example() if name == "interviewer" else "",
        "version": p["version"] if p else None,
    }


async def save_prompt(text: str, name: str = "interviewer") -> dict:
    """A new active version, unless the text is the active one already. Old versions are kept as they are.

    Empty text means the starting text (`ai.PROMPTS[name]`). Returns {"custom", "version"}.
    """
    default = ai.PROMPTS[name]
    text = text.strip() or default
    custom = text.strip() != default.strip()
    cur = await D.db.prompts.find_one({"name": name, "active": True})
    if cur and text == cur["text"]:
        return {"custom": custom, "version": cur["version"]}
    top = await D.db.prompts.find_one({"name": name}, sort=[("version", -1)])
    v = (top["version"] if top else 0) + 1
    _id = f"{name}@v{v}"
    await D.db.prompts.insert_one({"_id": _id, "name": name, "version": v, "text": text,
                                   "active": False, "created_at": D.now()})
    # One update: the new version becomes the only active one.
    await D.db.prompts.update_many({"name": name}, [{"$set": {"active": {"$eq": ["$_id", _id]}}}])
    return {"custom": custom, "version": v}


# ── Summaries: one per person per category ───────────────────


async def _conversation(rep_id: str, category_id: str) -> list[dict]:
    """Everything this person said in this category, every sitting, in order. Side remarks left out."""
    return await D.db.turns.find({"rep_id": rep_id, "category_id": category_id, "answer_status": {"$ne": "aside"}},
                                 {"question_text": 1, "answer_text": 1, "answer_status": 1, "answered_at": 1}
                                 ).sort("answered_at", 1).to_list()


def _transcript(turns: list[dict], confs: list[dict] | None = None) -> str:
    """Their answers, then the read-back corrections an admin ticked for the summaries, in the same form."""
    said = {"skipped": "(skipped)", "dont_know": "(didn't know)"}
    return "\n\n".join(
        [f"Interviewer: {t['question_text']}\nTeam member: {t['answer_text'] or said.get(t['answer_status'], '')}"
         for t in turns]
        + [f"Interviewer: Here are your answers read back to you. Anything to correct or add?\nTeam member: {c['rep_edit']}"
           for c in confs or [] if c["in_summary"]])


async def _corrections(q: dict) -> list[dict]:
    """Read-back corrections whose tick an admin has set (on or off since), narrowed by q (category, person).
    `in_summary_at` is the last change, so a summary written before it counts as out of date."""
    return await D.db.confirmations.find({**q, "in_summary_at": {"$exists": True}},
                                         {"rep_id": 1, "rep_edit": 1, "in_summary": 1, "in_summary_at": 1}
                                         ).sort("confirmed_at", 1).to_list()


async def use_correction(conf_id: str, on: bool) -> bool:
    """An admin's tick: use this read-back correction in the person's summary and the category story.
    False if there is no such correction (or the person typed none)."""
    res = await D.db.confirmations.update_one({"_id": conf_id, "rep_edit": {"$type": "string"}},
                                              {"$set": {"in_summary": on, "in_summary_at": D.now()}})
    return bool(res.matched_count)


async def summaries(category_id: str) -> dict | None:
    """Everyone who answered in this category, with their summary (None if not written) and
    whether it's out of date (they answered more after it was written). None if no such category."""
    cat = await D.db.categories.find_one({"_id": category_id})
    if not cat:
        return None
    last: dict[str, dict] = {}
    async for t in D.db.turns.find({"category_id": category_id, "answer_status": {"$ne": "aside"}},
                                   {"rep_id": 1, "answered_at": 1}):
        cur = last.setdefault(t["rep_id"], {"n": 0, "at": t["answered_at"]})
        cur["n"] += 1
        cur["at"] = max(cur["at"], t["answered_at"])
    for c in await _corrections({"category_id": category_id}):  # a tick changed counts like a new answer
        if c["rep_id"] in last:
            last[c["rep_id"]]["at"] = max(last[c["rep_id"]]["at"], c["in_summary_at"])
    sums ={s["rep_id"]: s async for s in D.db.summaries.find({"category_id": category_id})}
    names = {r["_id"]: r["name"] for r in await D.db.reps.find({"_id": {"$in": list(last)}}, {"name": 1}).to_list()}
    people = [{
        "rep_id": rid,
        "name": names.get(rid, "Removed person"),
        "answers": x["n"],
        "summary": {"text": s["text"], "written_at": s["written_at"], "stale": s["answered_through"] < x["at"],
                    "edited_at": s.get("edited_at")}
        if (s := sums.get(rid)) else None,
    } for rid, x in last.items()]
    people.sort(key=lambda p: p["name"].lower())
    st = await D.db.stories.find_one({"_id": category_id})
    latest = max((x["at"] for x in last.values()), default=None)
    story = None
    if st:
        # Out of date once anyone answers more, someone's answers are removed, or the research notes change.
        through = st["answered_through"]
        stale = ((latest is not None and (through is None or latest > through)) or set(st["rep_ids"]) - set(last)
                 or st["research"] != (cat.get("research") or ""))
        story = {"text": st["text"], "written_at": st["written_at"], "stale": bool(stale), "edited_at": st.get("edited_at")}
    return {"id": category_id, "name": await full_name(category_id), "people": people,
            "research": cat.get("research") or "", "story": story}


def one_keywords_line(text: str) -> str:
    """A summary ends with one "Keywords:" line: two or more are merged into one at the end, each term once."""
    lines = text.splitlines()
    kw = [i for i, line in enumerate(lines) if line.strip().lower().startswith("keywords:")]
    if len(kw) < 2:
        return text
    terms = dict.fromkeys(t.strip() for i in kw for t in lines[i].split(":", 1)[1].split(",") if t.strip())
    return "\n".join(x for i, x in enumerate(lines) if i not in kw).rstrip() + "\n\nKeywords: " + ", ".join(terms)


async def write_summaries(category_id: str, redo: bool) -> dict | None:
    """Writes the summaries that are missing or out of date (every one with `redo`), all at once.
    Returns {"written", "failed"}; None if no such category."""
    view = await summaries(category_id)
    if view is None:
        return None
    todo = [p for p in view["people"] if redo or not p["summary"] or p["summary"]["stale"]]
    system, version = await interview_prompt("summary")
    model = (await settings.load())["model.summary"]

    async def one(p: dict) -> bool:
        turns = await _conversation(p["rep_id"], category_id)
        confs = await _corrections({"rep_id": p["rep_id"], "category_id": category_id})
        try:
            text = one_keywords_line(
                await ai.write(system, f"Product category: {view['name']}\n\n{_transcript(turns, confs)}", model=model,
                         purpose="summary"))
        except Exception as e:  # noqa: BLE001
            log.warning("summary for %s in %s failed: %s", p["rep_id"], category_id, e)
            return False
        await D.db.summaries.replace_one({"_id": f"{p['rep_id']}:{category_id}"}, {
            "rep_id": p["rep_id"], "category_id": category_id, "text": text,
            "answered_through": max([turns[-1]["answered_at"], *(c["in_summary_at"] for c in confs)]), "turns": len(turns),
            "model": model, "prompt_version": version, "written_at": D.now(),
        }, upsert=True)
        return True

    done = await asyncio.gather(*(one(p) for p in todo))
    return {"written": sum(done), "failed": len(done) - sum(done)}


async def edit_summary(category_id: str, rep_id: str, text: str) -> bool:
    """An admin's correction of one person's summary. Writing it again replaces the edit. False if none."""
    res = await D.db.summaries.update_one({"_id": f"{rep_id}:{category_id}"},
                                          {"$set": {"text": text.strip(), "edited_at": D.now()}})
    return bool(res.matched_count)


async def edit_story(category_id: str, text: str) -> bool:
    """An admin's correction of the category story. Writing it again replaces the edit. False if none."""
    res = await D.db.stories.update_one({"_id": category_id}, {"$set": {"text": text.strip(), "edited_at": D.now()}})
    return bool(res.matched_count)


async def save_research(category_id: str, text: str) -> bool:
    """The category's research notes (what its products are and do), master data the story is written from."""
    res = await D.db.categories.update_one({"_id": category_id}, {"$set": {"research": text.strip()}})
    return bool(res.matched_count)


async def write_story(category_id: str) -> tuple[int, str] | None:
    """One story for the category from everyone's answers plus its research notes. None when written,
    else (HTTP status, message)."""
    cat = await D.db.categories.find_one({"_id": category_id})
    if not cat:
        return 404, "Not found"
    turns = await D.db.turns.find({"category_id": category_id, "answer_status": {"$ne": "aside"}},
                                  {"rep_id": 1, "question_text": 1, "answer_text": 1, "answer_status": 1, "answered_at": 1}
                                  ).sort("answered_at", 1).to_list()
    research = cat.get("research") or ""
    if not turns and not research:
        return 400, "Nobody has answered here and there are no research notes yet"
    reps = list(dict.fromkeys(t["rep_id"] for t in turns))
    confs = await _corrections({"category_id": category_id})
    # People are numbered, not named: the story never carries names.
    answers = "\n\n".join(
        f"Team member {i}:\n{_transcript([t for t in turns if t['rep_id'] == r], [c for c in confs if c['rep_id'] == r])}"
        for i, r in enumerate(reps, 1))
    # The real category names, so "When it's not this category" points at one that exists (never a made-up name).
    tree = await category_tree()
    names = full_names(tree)
    mine = next((c["subs"] for c in tree if c["_id"] == category_id), [])
    # From Tallman's key attributes sheet: the questions asked to pick a product here, in order.
    sheet = "".join(f"\n{label}: {cat[k]}" for k, label in (("key_attributes", "Key attributes, in the order they are asked"),
                                                             ("notes", "Notes")) if cat.get(k))
    user = (f"Category: {names[category_id]}\nProduct types: {', '.join(x['name'] for x in mine) or '(none listed)'}{sheet}\n\n"
            f"Interview answers:\n{answers or '(none yet)'}\n\nResearch notes:\n{research or '(none)'}\n\n"
            "Tallman's other categories. Under \"When it's not this category\", name the category it belongs to "
            "exactly as written here, or write \"Not sure\" when none fits:\n"
            + "\n".join(f"- {c['name']}: {', '.join(x['name'] for x in c['subs']) or '(no product types listed)'}"
                        for c in tree if c["_id"] != category_id))
    system, version = await interview_prompt("story")
    model = (await settings.load())["model.summary"]
    try:
        text = await ai.write(system, user, model=model, purpose="story")
    except Exception as e:  # noqa: BLE001
        log.warning("story for %s failed: %s", category_id, e)
        return 502, "The AI didn’t write the story. Try again."
    await D.db.stories.replace_one({"_id": category_id}, {
        "category_id": category_id, "text": text, "rep_ids": reps, "research": research,
        "answered_through": max([*(t["answered_at"] for t in turns[-1:]), *(c["in_summary_at"] for c in confs)],
                                default=None),
        "model": model, "prompt_version": version, "written_at": D.now(),
    }, upsert=True)
    return None


def picked(text: str, question: str) -> dict:
    """An Ask answer's opening lines as fields: the category, the product type (a subcategory), and the customer's words
    that point there (only words really in the question). "text" is the answer after those lines."""
    head: dict[str, str] = {}
    lines = text.strip().splitlines()
    while lines and (m := re.match(r"\s*\**(category|product type|words)\**:\s*(.*)$", lines[0], re.IGNORECASE)):
        head[m[1].lower()] = m[2].strip().rstrip(".").strip()
        lines.pop(0)

    def given(v: str | None) -> str | None:
        return None if not v or v.lower() in ("none", "n/a", "-") else v

    cat, kind = head.get("category"), given(head.get("product type"))
    if cat and " › " in cat:  # a subcategory with notes of its own is named in full
        cat, _, sub = cat.partition(" › ")
        kind = kind or sub
    if kind and cat and kind.lower().startswith(cat.lower() + " › "):
        kind = kind[len(cat) + 3:]
    words = [w for w in (x.strip().strip("\"“”'") for x in (given(head.get("words")) or "").split("|"))
             if w and w.lower() in question.lower()]
    return {"category": cat, "product_type": kind, "words": list(dict.fromkeys(words)), "text": "\n".join(lines).strip()}


async def ask(question: str, category_id: str | None) -> dict | None:
    """The same question answered twice, from the people's summaries and from the category stories, each
    alongside every category's name and product types. A side with no notes in scope is None; None when neither has any.
    Each side: {"category", "product_type", "words", "text"} (see picked)."""
    q = {"category_id": category_id} if category_id else {}
    sums = await D.db.summaries.find(q).sort([("category_id", 1), ("rep_id", 1)]).to_list()
    stories = await D.db.stories.find(q).to_list()
    if not sums and not stories:
        return None
    names = {r["_id"]: r["name"] for r in await D.db.reps.find({}, {"name": 1}).to_list()}
    tree = await category_tree()
    cat_name = full_names(tree)
    system, _ = await interview_prompt("ask")
    model = (await settings.load())["model.summary"]

    def knowledge(notes: dict[str, list[str]]) -> str:
        # ponytail: every note goes in one message; pick the relevant ones first once there are hundreds.
        # Every category with its product types; a subcategory only when it has notes of its own.
        return "\n\n---\n\n".join("\n".join(
            [f"Category: {cat_name[c['_id']]}"]
            + ([f"Product types: {', '.join(x['name'] for x in c['subs']) or '(none listed)'}"] if "subs" in c else [])
            + notes.get(c["_id"], []))
            for c in [y for top in tree for y in (top, *top["subs"])] if "subs" in c or c["_id"] in notes)

    async def answer(notes: dict[str, list[str]]) -> dict:
        text = await ai.write(system, f"Knowledge:\n\n{knowledge(notes)}\n\n---\n\nQuestion: {question}",
                              model=model, purpose="ask")
        return picked(text, question)

    by_sum: dict[str, list[str]] = {}
    for x in sums:
        by_sum.setdefault(x["category_id"], []).append(f"Summary by {names.get(x['rep_id'], 'Removed person')}:\n{x['text']}")
    by_story = {x["_id"]: [f"Category story:\n{x['text']}"] for x in stories}
    a, b = await asyncio.gather(answer(by_sum) if sums else asyncio.sleep(0), answer(by_story) if stories else asyncio.sleep(0))
    logbook.note(**{side: {k: x[k] for k in ("category", "product_type")} for side, x in (("summaries", a), ("stories", b)) if x})
    return {"summaries": a, "stories": b}


# ── Activity: AI usage and the audit log ────────────────────


async def activity(days: int) -> dict:
    """The period at a glance: AI usage by purpose (calls, failures, tokens, cost, time) and how many changes and
    failed requests. The records themselves come a page at a time from logs()."""
    since = D.now() - timedelta(days=days)
    cur = await D.db.usage.aggregate([
        {"$match": {"at": {"$gte": since}}},
        {"$group": {
            "_id": "$purpose",
            "calls": {"$sum": 1},
            "failed": {"$sum": {"$cond": [{"$ifNull": ["$error", False]}, 1, 0]}},
            "tokens_in": {"$sum": {"$ifNull": ["$tokens_in", 0]}},
            "tokens_out": {"$sum": {"$ifNull": ["$tokens_out", 0]}},
            "cost": {"$sum": {"$ifNull": ["$cost", 0]}},
            "priced": {"$sum": {"$cond": [{"$isNumber": "$cost"}, 1, 0]}},  # calls OpenRouter gave a cost for
            "ms": {"$avg": "$ms"},
            "models": {"$addToSet": "$model"},
        }},
        {"$sort": {"cost": -1, "calls": -1}},
    ])
    usage = [{"purpose": u.pop("_id"), **u, "ms": round(u["ms"] or 0)} for u in await cur.to_list()]
    period = {"at": {"$gte": since}}
    return {"days": days, "usage": usage,
            "changes": await D.db.audit.count_documents(period),
            "changes_failed": await D.db.audit.count_documents(period | {"status": {"$gte": 400}})}


LOG_PAGE = 25


def _who_id(actor: dict | None) -> str:
    """An actor as one filter value: "admin", "anon" (not signed in), or the person's id."""
    return "anon" if not actor else "admin" if actor["type"] == "admin" else actor.get("id") or "anon"


def _who_match(who: str) -> dict:
    return ({"actor": None} if who == "anon" else {"actor.type": "admin"} if who == "admin"
            else {"actor.type": "rep", "actor.id": who})


async def logs(kind: str, days: int, who: str, what: str, result: str, q: str, page: int) -> dict:
    """One page of the change log (kind "changes", the audit collection) or the AI call log ("ai", usage), newest
    first, filtered by who, what (the action or purpose), result ("ok" or "failed") and text. With the people and
    kinds of record in the period, and how many of each, for the filter menus."""
    changes = kind == "changes"
    coll, field = (D.db.audit, "action") if changes else (D.db.usage, "purpose")
    names = {r["_id"]: r["name"] for r in await D.db.reps.find({}, {"name": 1}).to_list()}

    def label(who_id: str) -> str:
        return {"anon": "Not signed in", "admin": "Admin"}.get(who_id) or names.get(who_id, "Removed person")

    period = {"at": {"$gte": D.now() - timedelta(days=days)}}
    by_who: dict[str, int] = {}
    for g in await (await coll.aggregate([{"$match": period}, {"$group": {"_id": "$actor", "n": {"$sum": 1}}}])).to_list():
        w = _who_id(g["_id"])
        by_who[w] = by_who.get(w, 0) + g["n"]
    kinds = await (await coll.aggregate([{"$match": period}, {"$group": {"_id": f"${field}", "n": {"$sum": 1}}},
                                         {"$sort": {"n": -1}}])).to_list()

    match = dict(period)
    if who:
        match |= _who_match(who)
    if what:
        match[field] = what
    if result in ("ok", "failed"):
        failed = {"status": {"$gte": 400}} if changes else {"error": {"$ne": None}}
        ok = {"status": {"$lt": 400}} if changes else {"error": None}
        match |= failed if result == "failed" else ok
    if q.strip():
        rx = {"$regex": re.escape(q.strip()), "$options": "i"}
        fields = ["path", "action", "detail.name", "error"] if changes else ["purpose", "model", "error"]
        match["$or"] = [{f: rx} for f in fields]

    total = await coll.count_documents(match)
    page = min(page, max(1, -(-total // LOG_PAGE)))
    items = await coll.find(match, {"_id": 0}).sort("at", -1).skip((page - 1) * LOG_PAGE).limit(LOG_PAGE).to_list()
    for x in items:
        x["who_id"] = _who_id(x.pop("actor", None))
        x["who"] = label(x["who_id"])
    return {
        "kind": kind, "total": total, "page": page, "size": LOG_PAGE, "items": items,
        "who": sorted(({"id": w, "label": label(w), "n": n} for w, n in by_who.items()), key=lambda x: -x["n"]),
        "what": [{"id": k["_id"], "n": k["n"]} for k in kinds if k["_id"]],
    }


# ── Export ───────────────────────────────────────────────────

COLUMNS = [
    "rep_name", "category", "question_id", "question_version", "turn_type", "question_text", "interviewer_said",
    "answer_text", "answer_status", "intent", "answer_word_count", "input_mode", "stt_text", "asked_at", "answered_at",
    "session_id", "turn_id", "parent_turn_id", "model", "prompt_version",
]


async def export_rows(category_id: str | None, question_id: str | None, rep_id: str | None) -> list[dict]:
    """question_id "G3" matches the whole section, "C" all category questions."""
    q: dict = {}
    if category_id:
        q["category_id"] = category_id
    if rep_id:
        q["rep_id"] = rep_id
    if question_id:
        q["question_id"] = (
            {"$regex": rf"^{question_id}\."} if re.fullmatch(r"G\d+", question_id)
            else {"$regex": r"^C"} if question_id == "C"  # with CK... (key attributes) and C+1 (anything else)
            else question_id
        )
    turns = await D.db.turns.find(q).sort([("rep_id", 1), ("answered_at", 1)]).to_list()
    rep_name = {r["_id"]: r["name"] for r in await D.db.reps.find({}, {"name": 1}).to_list()}
    cat_name = full_names(await category_tree())
    return [
        {
            "turn_id": t["_id"],
            "session_id": t["session_id"],
            "rep_id": t["rep_id"],
            "rep_name": rep_name.get(t["rep_id"], ""),
            "category_id": t["category_id"],
            "category": cat_name.get(t["category_id"], "") if t["category_id"] else None,
            "interviewer_said": t.get("shown_text") or t["question_text"],
            "intent": t.get("intent"),
            **{k: t.get(k) for k in (
                "question_id", "question_version", "turn_type", "parent_turn_id", "question_text",
                "answer_text", "answer_status", "answer_word_count", "input_mode", "stt_text",
                "audio_ids", "model", "prompt_version", "asked_at", "answered_at",
            )},
        }
        for t in turns
    ]


def _cell(v) -> str:
    if v is None:
        return ""
    return v.isoformat() if isinstance(v, datetime) else str(v)


def to_csv(rows: list[dict]) -> str:
    buf = io.StringIO()
    w = csv.writer(buf, quoting=csv.QUOTE_ALL, lineterminator="\r\n")
    w.writerow(COLUMNS)
    for r in rows:
        w.writerow([_cell(r.get(c)) for c in COLUMNS])
    return "﻿" + buf.getvalue()


def to_markdown(rows: list[dict], stamp: str) -> str:
    out = [f"# Tallman discovery export ({stamp})"]
    rep = heading = None
    for r in rows:
        if r["rep_name"] != rep:
            rep, heading = r["rep_name"], None
            out.append(f"\n## {rep}")
        # A new heading per question, not per main turn: an aside can come before the main answer.
        if (r["question_id"], r["category"]) != heading:
            heading = (r["question_id"], r["category"])
            out.append(f"\n### {r['question_id']}{' · ' + r['category'] if r['category'] else ''}\n")
        label = {"main": "Q", "aside": "Aside"}.get(r["turn_type"], "Follow-up")
        if r["answer_status"] in ("answered", "aside"):
            ans = r["answer_text"]
        else:
            ans = "_(skipped)_" if r["answer_status"] == "skipped" else "_(don't know)_"
            ans += f" {r['answer_text']}" if r["answer_text"] else ""
        out.append(f"**{label}:** {r['question_text']}\n\n{ans}\n")
    return "\n".join(out)


def to_json(rows: list[dict]) -> str:
    return json.dumps(rows, default=_cell, indent=2, ensure_ascii=False)
