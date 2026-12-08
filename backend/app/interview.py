"""The interview loop (TLMN-SPEC-001 §6): what to ask next, saving answers, read-back, home status."""

import difflib
import logging
import re

from pymongo.errors import DuplicateKeyError

from . import ai
from . import db as D
from .settings import fill

log = logging.getLogger("interview")
# Every sentence, limit and model id comes from settings (`cfg`, read once per request by settings.load()).
# Answers to questions about the interview itself are the fixed `fact.*` sentences, never the model's.


def word_count(s: str) -> int:
    return len(s.split())


def section_of(question_id: str) -> str:
    return "C" if question_id.startswith("C") else question_id.split(".")[0]


def same_question(a: str, b: str) -> bool:
    """Whether two questions ask the same thing in nearly the same words (only the last sentence counts,
    so a different lead-in doesn't hide a repeat)."""
    def norm(s: str) -> str:
        last = [x for x in re.split(r"(?<=[.!])\s+", s.strip()) if x][-1:] or [""]
        return " ".join(re.findall(r"[a-z0-9']+", last[0].lower()))
    # ponytail: a character match, measured on the trial's repeats (>= 0.75) and real new questions (<= 0.61).
    return difflib.SequenceMatcher(None, norm(a), norm(b)).ratio() >= 0.75


# ── Who is this ──────────────────────────────────────────────


async def rep_by_token(token: str) -> dict | None:
    return await D.db.reps.find_one({"invite_token": token}) if token else None


async def session_of(rep: dict, session_id: str) -> dict | None:
    """The sitting, only if it belongs to this signed-in person."""
    return await D.db.sessions.find_one({"_id": session_id, "rep_id": rep["_id"]})


async def category_name(category_id: str | None) -> str | None:
    if not category_id:
        return None
    c = await D.db.categories.find_one({"_id": category_id})
    return c["name"] if c else None


# ── Sections and question order ──────────────────────────────


async def part_a_sections() -> list[dict]:
    """The Part A sections, in order: [{"id", "title", "order"}]. Part B is the fixed category module "C"."""
    return [{"id": x["_id"], "title": x["title"], "order": x["order"]}
            async for x in D.db.sections.find().sort("order", 1)]


async def section_title(section: str) -> str:
    x = await D.db.sections.find_one({"_id": section})
    return x["title"] if x else section


def cats_of(q: dict) -> list[str]:
    """The categories a question belongs to; [] = every category (and every general question).
    Older documents carry a single `category_id` instead of the `category_ids` list."""
    if "category_ids" in q:
        return list(q["category_ids"] or [])
    return [q["category_id"]] if q.get("category_id") else []


def asked_in(q: dict, category_id: str | None, skip: set[str] | frozenset = frozenset()) -> bool:
    """Whether the interviewer asks `q` in this category (None = the general interview)."""
    cids = cats_of(q)
    if not cids:
        return q["question_id"] not in skip
    return category_id in cids


async def section_questions(section: str, category_id: str | None = None) -> list[dict]:
    """Active questions in asking order: the shared ones, then this category's own (no `category_id` = every category).
    A category can switch shared questions off for itself (its `skip` list)."""
    qs = await D.db.questions.find({"section": section, "active": True}).sort("order", 1).to_list()
    skip = set()
    if category_id:
        cat = await D.db.categories.find_one({"_id": category_id}, {"skip": 1})
        skip = set((cat or {}).get("skip") or [])
    return ([q for q in qs if not cats_of(q) and q["question_id"] not in skip]
            + [q for q in qs if category_id and category_id in cats_of(q)])


async def system_prompt(name: str = "interviewer") -> tuple[str, int | None]:
    """The active version of a prompt (collection `prompts`) and its version number."""
    p = await D.db.prompts.find_one({"name": name, "active": True})
    return (p["text"], p["version"]) if p else (ai.PROMPTS[name], None)


async def _main_statuses(rep_id: str, category_id: str | None, qids: list[str]) -> dict[str, list[str]]:
    """question_id -> statuses of every main turn this person gave it."""
    seen: dict[str, list[str]] = {}
    async for t in D.db.turns.find(
        {"rep_id": rep_id, "category_id": category_id, "turn_type": "main", "question_id": {"$in": qids}},
        {"question_id": 1, "answer_status": 1},
    ):
        seen.setdefault(t["question_id"], []).append(t["answer_status"])
    return seen


async def _next_main(s: dict) -> dict | None:
    qs = await section_questions(s["section"], s["category_id"])
    seen = await _main_statuses(s["rep_id"], s["category_id"], [q["question_id"] for q in qs])
    if not s.get("revisit"):
        return next((q for q in qs if q["question_id"] not in seen), None)
    # Revisit: questions only ever skipped or "don't know", not yet asked in this sitting.
    asked_here = set(await D.db.turns.distinct("question_id", {"session_id": s["_id"], "turn_type": "main"}))
    return next(
        (q for q in qs
         if q["question_id"] in seen and "answered" not in seen[q["question_id"]]
         and q["question_id"] not in asked_here),
        None,
    )


async def progress(s: dict) -> dict:
    qs = await section_questions(s["section"], s["category_id"])
    seen = await _main_statuses(s["rep_id"], s["category_id"], [q["question_id"] for q in qs])
    return {"done": sum(q["question_id"] in seen for q in qs), "total": len(qs)}


async def _advance(s: dict) -> dict | None:
    """The next main question to put on screen, or None when the section is finished."""
    q = await _next_main(s)
    if not q:
        return None
    return {
        "question_id": q["question_id"],
        "question_version": q["version"],
        "turn_type": "main",
        "parent_turn_id": None,
        "text": fill(q["text"], category=name) if (name := await category_name(s["category_id"])) else q["text"],
        "optional": q["optional"],
        "asked_at": D.now(),
        "model": None,
    }


# ── Sessions ─────────────────────────────────────────────────


async def open_session(rep: dict, section: str, category_id: str | None, revisit: bool = False) -> dict:
    """Reuse this person's open sitting for the section, or start a new one."""
    open_ = await D.db.sessions.find_one(
        {"rep_id": rep["_id"], "section": section, "category_id": category_id,
         "revisit": revisit, "status": {"$ne": "complete"}},
        sort=[("started_at", -1)],
    )
    if open_:
        return open_
    s = {
        "_id": D.new_id("sess"),
        "rep_id": rep["_id"],
        "part": "B" if section == "C" else "A",
        "category_id": category_id,
        "section": section,
        "status": "in_progress",
        "revisit": revisit,
        "pending": None,
        "started_at": D.now(),
        "ended_at": None,
    }
    s["pending"] = await _advance(s)
    await D.db.sessions.insert_one(s)
    return s


async def answer(s: dict, msg: dict, cfg: dict) -> tuple[dict, dict | None]:
    """§9.2: write the raw turn first, then ask the model what the person meant, then reply.

    Returns the session and, only when they asked to stop, the goodbye to send instead of a question.
    If the model fails, the turn stays an answer and we move on. The words are never lost.
    """
    p = s.get("pending")
    if not p:
        return s, None
    status = {"skip": "skipped", "dont_know": "dont_know"}.get(msg["action"], "answered")
    text = msg["text"] if status == "answered" else ""
    turn = {
        "_id": D.new_id("turn"),
        "session_id": s["_id"],
        "rep_id": s["rep_id"],
        "category_id": s["category_id"],
        "question_id": p["question_id"],
        "question_version": p["question_version"],
        "turn_type": p["turn_type"],
        "parent_turn_id": p["parent_turn_id"],
        "question_text": p["text"],
        "shown_text": p.get("shown") or p["text"],  # exactly what the interviewer said
        "answer_text": text,
        "answer_status": status,
        "answer_word_count": word_count(text),
        "intent": None,
        "prompt_version": None,  # set with intent, only when the model was asked
        "input_mode": msg.get("input_mode") if status == "answered" else None,
        "audio_ids": msg.get("audio_ids") or [],
        "stt_text": msg.get("stt_text"),  # exactly what speech-to-text heard, before edits
        "client_msg_id": msg["id"],
        "asked_at": p["asked_at"],
        "answered_at": D.now(),
        "model": p.get("model"),
    }
    try:
        await D.db.turns.insert_one(turn)
    except DuplicateKeyError:
        # Same message sent twice (a retry). Already saved; finish it only if its reply never landed.
        turn = await D.db.turns.find_one({"client_msg_id": msg["id"]})
        s = await D.db.sessions.find_one({"_id": s["_id"]}) or s
        p = s.get("pending")
        if not (turn and turn["session_id"] == s["_id"] and p and p["asked_at"] == turn["asked_at"]):
            return s, _msg("assistant", cfg["say.bye"], {"kind": "stop"}) if turn and turn.get("intent") == "stop" else None
    else:
        await D.db.reps.update_one({"_id": s["rep_id"]}, {"$set": {"last_active_at": turn["answered_at"]}})
    return await _reply(s, p, turn, cfg)


async def _reply(s: dict, p: dict, turn: dict, cfg: dict) -> tuple[dict, dict | None]:
    if turn["answer_status"] in ("skipped", "dont_know"):  # the Skip / I don't know buttons: no model call
        say = cfg["say.skip_button"] if turn["answer_status"] == "skipped" else cfg["say.dont_know_button"]
        return await _land(s, p, await _advance(s), say), None

    root = turn["_id"] if p["turn_type"] == "main" else p["parent_turn_id"]

    def ask(text: str, turn_type: str, model: str | None) -> dict:
        return {
            "question_id": p["question_id"],
            "question_version": p["question_version"],
            "turn_type": turn_type,
            "parent_turn_id": root,
            "text": text,
            "optional": False,
            "asked_at": D.now(),
            "model": model,
        }

    # This question's conversation in this sitting, before these words.
    prior = await D.db.turns.find({
        "session_id": s["_id"], "question_id": p["question_id"],
        "answer_status": {"$in": ["answered", "aside"]}, "answered_at": {"$lt": turn["answered_at"]},
    }).sort("answered_at", 1).to_list()
    earlier, left_out = await _earlier(s, turn["answered_at"], [t["_id"] for t in prior], cfg["limit.memory_words"])
    q = await D.db.questions.find_one({"question_id": p["question_id"], "version": p["question_version"]})
    words = turn["answer_text"]
    asked_detail = any(t["turn_type"] == "more_detail" for t in prior)
    # Only the answer to the main question must be full; a short reply to a follow-up is normal.
    thin = (p["turn_type"] == "main" and not asked_detail and not (q and q["short_ok"])
            and word_count(words) < cfg["limit.thin_words"])
    used = sum(t["turn_type"] == "follow_up" for t in prior) + (p["turn_type"] == "follow_up")
    model, max_follow_ups = cfg["model.interviewer"], cfg["limit.follow_ups"]
    system, prompt_version = await system_prompt()
    try:
        cat = await D.db.categories.find_one({"_id": s["category_id"]}) if s["category_id"] else None
        r = await ai.converse(
            p["text"],
            next((t["question_text"] for t in prior if t["turn_type"] == "main"), p["text"]),
            [(t.get("shown_text") or t["question_text"], t["answer_text"]) for t in prior],
            words, cat, thin, max(0, max_follow_ups - used), system=system,
            model=model, never_say=cfg["guard.praise"].splitlines(), earlier=earlier, left_out=left_out,
        )
    except Exception as e:  # noqa: BLE001 — any model failure means: keep it as an answer and move on
        log.warning("conversation model failed, moving on: %s", e)
        return await _land(s, p, ask(cfg["say.more_detail"], "more_detail", None) if thin else await _advance(s)), None

    kind, say = r["kind"], r["say"]
    if word_count(words) > cfg["limit.long_words"] and kind not in ("answer", "already_answered"):
        kind, say = "answer", ""  # a real answer is never misfiled

    async def mark(**fields) -> None:
        await D.db.turns.update_one({"_id": turn["_id"]}, {"$set": {"intent": kind, "prompt_version": prompt_version, **fields}})

    aside = {"turn_type": "aside", "answer_status": "aside", "answer_word_count": 0}
    again = {**p, "asked_at": D.now()}  # the same question, asked again

    if kind in ("answer", "already_answered"):
        await mark()
        follow = r["follow_up"]
        if follow and any(same_question(follow, x) for x in [p["text"]] + [t["question_text"] for t in prior]):
            follow = ""  # never the same question twice
        if kind == "answer" and thin:
            nxt = ask(follow or cfg["say.more_detail"], "more_detail", model if follow else None)
        elif kind == "answer" and follow and used < max_follow_ups:
            nxt = ask(follow, "follow_up", model)
        else:
            nxt = await _advance(s)
        return await _land(s, p, nxt, say), None

    if kind in ("decline", "dont_know"):  # their words stay in answer_text
        await mark(answer_status="skipped" if kind == "decline" else "dont_know", answer_word_count=0)
        default = cfg["say.decline"] if kind == "decline" else cfg["say.dont_know"]
        return await _land(s, p, await _advance(s), say or default), None

    if kind == "repeat":
        await mark(**aside)
        return await _land(s, p, again, cfg["say.repeat"]), None

    if kind == "stop":
        await mark(**aside)
        # The status stays as it is: the client pauses the sitting itself.
        await D.db.sessions.update_one({"_id": s["_id"], "pending.asked_at": p["asked_at"]},
                                       {"$set": {"pending.asked_at": again["asked_at"]}})
        return s, _msg("assistant", cfg["say.bye"], {"kind": "stop"})  # fixed words, so a resend says exactly the same

    # clarify, off_topic, ask_us: answer it and ask the same question again, a couple of times at most.
    if sum(t["answer_status"] == "aside" and t.get("intent") not in ("repeat", "stop") for t in prior) >= cfg["limit.asides"]:
        if p["turn_type"] == "main":
            await mark(answer_status="skipped", answer_word_count=0)
        else:
            await mark(**aside)
        return await _land(s, p, await _advance(s), cfg["say.leave_it"]), None
    await mark(**aside)
    if kind == "ask_us":
        say = cfg.get(f"fact.{r['fact']}") or cfg["fact.unknown"]
        if r["fact"] == "how_long":
            qs = await section_questions(s["section"], s["category_id"])
            n = next((i for i, x in enumerate(qs, 1) if x["question_id"] == p["question_id"]), 1)
            say = fill(say, total=len(qs), n=n) + (" " + cfg["fact.how_long_category"] if s["category_id"] else "")
    # Never answer "what do you mean?" with only the same question again.
    say = say or {"clarify": cfg["say.clarify"], "off_topic": cfg["say.off_topic"]}.get(kind, "")
    return await _land(s, p, again, say), None


async def _earlier(s: dict, before, skip: list[str], budget: int) -> tuple[list[tuple[str, str]], bool]:
    """What was said in this part (every sitting of it) before `before`, as (interviewer, team member) pairs.

    Newest first up to `budget` words, so a long part never outgrows the model: older exchanges are left out
    (the flag says so), not summarized. Everything stays saved in `turns` either way.
    """
    sids = await D.db.sessions.distinct("_id", {"rep_id": s["rep_id"], "section": s["section"], "category_id": s["category_id"]})
    out, used = [], 0
    async for t in D.db.turns.find({"session_id": {"$in": sids}, "answered_at": {"$lt": before}, "_id": {"$nin": skip}}
                                   ).sort("answered_at", -1):
        said = t.get("shown_text") or t["question_text"]
        heard = t["answer_text"] or {"skipped": "(skipped)", "dont_know": "(didn't know)"}.get(t["answer_status"], "")
        used += word_count(said) + word_count(heard)
        if used > budget:
            return out[::-1], True
        out.append((said, heard))
    return out[::-1], False


async def _land(s: dict, p: dict, nxt: dict | None, say: str = "") -> dict:
    """Put the next question on the table, only if the one just answered is still waiting."""
    if nxt:
        nxt.pop("shown", None)
        if say:
            nxt["shown"] = f"{say} {nxt['text']}"  # nxt["text"] stays the canonical question
    res = await D.db.sessions.update_one({"_id": s["_id"], "pending.asked_at": p["asked_at"]},
                                         {"$set": {"pending": nxt, "status": "in_progress"}})
    if not res.matched_count:
        return await D.db.sessions.find_one({"_id": s["_id"]}) or s
    return {**s, "pending": nxt, "status": "in_progress"}


async def pause(s: dict) -> None:
    await D.db.sessions.update_one({"_id": s["_id"], "status": {"$ne": "complete"}}, {"$set": {"status": "paused"}})


# ── Read-back ────────────────────────────────────────────────


async def readback(s: dict) -> list[dict]:
    """§6.5, built only from the person's own words: no AI summary."""
    qs = await section_questions(s["section"], s["category_id"])
    turns = await D.db.turns.find({
        "rep_id": s["rep_id"], "category_id": s["category_id"],
        "question_id": {"$in": [q["question_id"] for q in qs]}, "answer_status": {"$ne": "aside"},
    }).sort("answered_at", 1).to_list()
    items = []
    for q in qs:
        mains = [t for t in turns if t["question_id"] == q["question_id"] and t["turn_type"] == "main"]
        if not mains:
            continue
        main = mains[-1]
        thread = [main] + [t for t in turns if t.get("parent_turn_id") == main["_id"]]
        items.append({
            "question_id": q["question_id"],
            "question": main["question_text"],
            "answers": [
                {"q": t["question_text"], "a": t["answer_text"], "status": t["answer_status"],
                 "follow": t["turn_type"] != "main"}
                for t in thread
            ],
        })
    return items


def readback_text(items: list[dict]) -> str:
    out = []
    for it in items:
        lines = [f"{it['question_id']}. {it['question']}"]
        for n, a in enumerate(it["answers"]):
            if n:
                lines.append(f"  Q: {a['q']}")
            lines.append("  " + (a["a"] if a["status"] == "answered"
                                 else "(skipped)" if a["status"] == "skipped" else "(don't know)"))
        out.append("\n".join(lines))
    return "\n\n".join(out)


async def confirm(s: dict, edit: str) -> None:
    items = await readback(s)
    await D.db.confirmations.insert_one({
        "_id": D.new_id("conf"),
        "session_id": s["_id"],
        "rep_id": s["rep_id"],
        "section": s["section"],
        "category_id": s["category_id"],
        "readback_text": readback_text(items),  # the person's own answers, as shown to them
        "rep_edit": edit.strip() or None,
        "confirmed": True,
        "confirmed_at": D.now(),
    })
    await D.db.sessions.update_one(
        {"_id": s["_id"]}, {"$set": {"status": "complete", "ended_at": D.now(), "pending": None}}
    )


# ── Chat messages (AI SDK UIMessage shape) ───────────────────


def _msg(role: str, text: str, metadata: dict) -> dict:
    return {"id": D.new_id("m"), "role": role, "metadata": metadata, "parts": [{"type": "text", "text": text}]}


async def question_message(s: dict, cfg: dict) -> dict:
    p = s.get("pending")
    if not p:
        items = [] if s["status"] == "complete" else await readback(s)
        done = s["status"] == "complete" or not items
        return _msg(
            "assistant",
            cfg["say.done"] if done else cfg["say.readback"],
            {"kind": "done" if done else "readback", "readback": items},
        )
    return _msg("assistant", p.get("shown") or p["text"], {
        "kind": "question",
        "turn_type": p["turn_type"],
        "question_id": p["question_id"],
        "optional": p.get("optional", False),
        "progress": await progress(s),
    })


async def session_messages(s: dict, cfg: dict) -> list[dict]:
    """The sitting so far, rebuilt from saved turns, plus the question waiting now."""
    msgs = []
    async for t in D.db.turns.find({"session_id": s["_id"]}).sort("answered_at", 1):
        # An aside was said to a main question or a follow-up; the client only knows those kinds.
        shown_type = t["turn_type"] if t["turn_type"] != "aside" else "follow_up" if t["parent_turn_id"] else "main"
        msgs.append(_msg("assistant", t.get("shown_text") or t["question_text"],
                         {"kind": "question", "turn_type": shown_type, "question_id": t["question_id"]}))
        action = {"answered": "answer", "skipped": "skip", "aside": "aside"}.get(t["answer_status"], "dont_know")
        label = t["answer_text"] or {"skip": "Skipped", "dont_know": "I don’t know"}.get(action, "")
        msgs.append(_msg("user", label, {"kind": "answer", "action": action, "input_mode": t.get("input_mode")}))
    msgs.append(await question_message(s, cfg))
    return msgs


async def _asked_sections() -> list[dict]:
    """Part A sections the interviewee sees: those with at least one active question."""
    live = set(await D.db.questions.distinct("section", {"active": True}))
    return [x for x in await part_a_sections() if x["id"] in live]


async def session_view(s: dict, rep: dict, cfg: dict) -> dict:
    after = None
    if s["part"] == "A" and not s.get("revisit"):
        ids = [x["id"] for x in await part_a_sections()]
        if s["section"] in ids:
            # The next stored section after this one that has questions.
            live = {x["id"]: x for x in await _asked_sections()}
            after = next((live[i] for i in ids[ids.index(s["section"]) + 1:] if i in live), None)
    cat = await D.db.categories.find_one({"_id": s["category_id"]}) if s["category_id"] else None
    cat = cat or {}
    title = (cat.get("name") or "Category") if s["category_id"] else await section_title(s["section"])
    first = rep["name"].split()[0] if rep["name"].strip() else ""
    greeting = None
    if first:
        greeting = (fill(cfg["say.greeting_category"], first_name=first, title=title) if s["category_id"]
                    else fill(cfg["say.greeting_general"], first_name=first, title=title[:1].lower() + title[1:]))
    return {
        "id": s["_id"],
        "status": s["status"],
        "label": "Category module" if s["category_id"] else s["section"] + (" · revisiting skipped" if s.get("revisit") else ""),
        "title": title,
        "next": {"section": after["id"], "title": after["title"]} if after else None,
        "first_name": first,
        "greeting": greeting,
        "voice": {
            "sorry_unclear": cfg["voice.sorry_unclear"].splitlines(),
            **{k: cfg[f"voice.{k}"] for k in ("sorry_connection", "sorry_server", "give_up", "nudge",
                                              "nudge_seconds", "end_of_part")},
        },
        "subcategories": cat.get("subcategories", []),
        "messages": await session_messages(s, cfg),
    }


# ── Home screen ──────────────────────────────────────────────


async def home(rep: dict) -> dict:
    mains = await D.db.turns.find(
        {"rep_id": rep["_id"], "turn_type": "main"}, {"question_id": 1, "category_id": 1, "answer_status": 1}
    ).to_list()
    confs = await D.db.confirmations.find({"rep_id": rep["_id"]}, {"section": 1, "category_id": 1}).to_list()
    cats = await D.db.categories.find().sort("_id", 1).to_list()
    qs = await D.db.questions.find({"active": True},
                                   {"question_id": 1, "section": 1, "category_id": 1, "category_ids": 1}).to_list()
    skips = {c["_id"]: set(c.get("skip") or []) for c in cats}
    secs = await _asked_sections()
    titles = {x["id"]: x["title"] for x in await part_a_sections()}
    opens = await D.db.sessions.find(
        {"rep_id": rep["_id"], "status": {"$ne": "complete"}}
    ).sort("started_at", -1).to_list()

    def status(section: str, category_id: str | None) -> dict:
        # Only questions asked here now count: a removed one drops out, a new one reopens a finished part.
        scope = {q["question_id"] for q in qs
                 if q["section"] == section and asked_in(q, category_id, skips.get(category_id, set()))}
        by_q: dict[str, list[str]] = {}
        for t in mains:
            if t["category_id"] == category_id and t["question_id"] in scope:
                by_q.setdefault(t["question_id"], []).append(t["answer_status"])
        confirmed = any(c["section"] == section and c["category_id"] == category_id for c in confs)
        return {
            "state": "done" if confirmed and len(by_q) == len(scope)
            else "in_progress" if by_q or confirmed else "not_started",
            "done": len(by_q),
            "total": len(scope),
            "skipped": sum("answered" not in st for st in by_q.values()),
        }

    sections = [{"id": x["id"], "part": "A", "title": x["title"], "status": status(x["id"], None)} for x in secs]
    categories = [{"id": c["_id"], "name": c["name"], "subcategories": c.get("subcategories", []),
                   "status": status("C", c["_id"])} for c in cats]

    # Exactly where they left off: the open sitting and the question waiting in it.
    # The latest sitting with a question waiting; else the latest unfinished one waiting for its read-back.
    open_ = next((x for x in opens if x.get("pending")), None) or next(
        (x for x in opens if status(x["section"], x["category_id"])["state"] != "done"), None
    )
    resume = None
    if open_:
        st = status(open_["section"], open_["category_id"])
        cat = next((c for c in cats if c["_id"] == open_["category_id"]), None)
        p = open_.get("pending")
        resume = {
            "session_id": open_["_id"],
            "title": cat["name"] if cat else titles.get(open_["section"], open_["section"]),
            "label": "Category" if cat else open_["section"],
            "revisit": bool(open_.get("revisit")),
            "status": st,
            "next_question": p["text"] if p else None,
            "follow_up": bool(p and p["turn_type"] != "main"),
        }

    return {
        "name": rep["name"],
        "role": rep.get("role"),
        "email": rep.get("email"),
        "first_visit": not mains,
        "last_active_at": rep.get("last_active_at"),
        "sections": sections,
        "categories": categories,
        "resume": resume,
        "totals": {
            "questions_done": sum(s["status"]["done"] for s in sections),
            "questions_total": sum(s["status"]["total"] for s in sections),
            "sections_done": sum(s["status"]["state"] == "done" for s in sections),
            "sections_total": len(sections),
            "skipped": sum(x["status"]["skipped"] for x in sections + categories),
            "categories_done": sum(c["status"]["state"] == "done" for c in categories),
            "categories_started": sum(c["status"]["state"] != "not_started" for c in categories),
        },
    }
