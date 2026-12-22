"""End-to-end check of the interview loop and admin API against a throwaway database.

Run: uv run python test_flow.py   (needs local MongoDB; no OpenRouter calls are made)
"""

import contextlib
import json
import os
from datetime import UTC, datetime

os.environ["MONGODB_URI"] = "mongodb://127.0.0.1:27017"  # always local, never the database named in .env
os.environ["MONGODB_DB"] = "tallman_discovery_selftest"
os.environ["ADMIN_KEY"] = "selftest-key"
os.environ["AZURE_FOUNDRY_API_KEY"] = ""  # never the Foundry key in .env: the Foundry check below brings its own

import httpx  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from pymongo import MongoClient  # noqa: E402

from app import admin, ai, interview, settings  # noqa: E402
from app import db as D  # noqa: E402
from app.main import app  # noqa: E402
from app.questions import C as C_TEXT  # noqa: E402
from app.questions import G as G_TEXT  # noqa: E402

sync = MongoClient(os.environ.get("MONGODB_URI", "mongodb://127.0.0.1:27017"))
sync.drop_database("tallman_discovery_selftest")
tdb = sync["tallman_discovery_selftest"]
tdb.reps.insert_one({"_id": "rep_t", "name": "Test Person", "role": None, "invite_token": "tok",
                     "created_at": None, "last_active_at": None})
tdb.categories.insert_many([
    {"_id": "cat_001", "name": "Sample category"},
    *({"_id": f"sub_000{i}", "name": n, "parent_id": "cat_001", "order": i, "interview": False, "key_attributes": "", "notes": ""}
      for i, n in [(1, "Hand cutters"), (2, "Ratchet cutters")])])

# Scripted model: each call is recorded and pops the next reply (or raises).
# A call with nothing scripted is still recorded, so `chat` fails it instead of the interview swallowing it.
script: list = []
calls: list[dict] = []


async def fake_converse(question, main_question, thread, latest, category, thin, follow_ups_left, **kw):
    calls.append({"question": question, "main": main_question, "thread": thread, "latest": latest,
                  "category": category, "thin": thin, "left": follow_ups_left, **kw})
    step = script.pop(0)
    if isinstance(step, Exception):
        raise step
    return ai._checked(step, kw["never_say"])  # the same checks the real converse applies


def said(kind="answer", say="", follow_up="", fact="none"):
    return {"kind": kind, "say": say, "follow_up": follow_up, "fact": fact}


NEVER = settings.default("guard.praise").splitlines()
MORE_DETAIL, BYE = settings.default("say.more_detail"), settings.default("say.bye")


def checked(out):
    return ai._checked(out, NEVER)


# The model's line is checked before it is spoken: no praise for an answer, no question in it; small talk may say "nice".
assert checked(said("answer", "Nice, voltage first."))["say"] == "" and checked(said("answer", "And then?"))["say"] == ""
assert checked(said("off_topic", "It sure is a nice day."))["say"] == "It sure is a nice day."
assert checked(said("decline", "No problem.", follow_up="Why not?"))["follow_up"] == "", "a follow-up only after an answer"

# Speech-to-text reading the vocabulary prompt back on silent audio is dropped; real answers are kept.
VOCAB = ["Tallman", "Fall Protection", "Climbing Gear", "Anchoring", "Blocks", "Cable Preparation", "Crimpers", "Cutters"]
assert ai.echoes_vocabulary("Tallman, Fall Protection, Climbing Gear, Anchoring, Blocks, Cable Preparation, Crimpers", VOCAB)
assert ai.echoes_vocabulary("Vocabulary: Tallman.", VOCAB) and ai.echoes_vocabulary("Tallman", VOCAB)
assert ai.echoes_vocabulary("Climbing gear, anchoring, blocks, cable preparation, crimpers, cutters", VOCAB)
for real in ["Fall Protection.", "Crimpers and cutters", "Fall protection, climbing gear and anchoring",
             "I've been at Tallman five years.", "They called about a harness."]:
    assert not ai.echoes_vocabulary(real, VOCAB), real

REAL_CONVERSE, REAL_WRITE = ai.converse, ai.write  # the Foundry check calls the real ones
ai.converse = fake_converse


def send(c, sid, mid, text, action="answer"):
    r = c.post(f"/api/sessions/{sid}/chat", json={"message": {
        "id": mid, "text": text, "action": action, "input_mode": "typed", "audio_ids": [], "stt_text": None}})
    assert r.status_code == 200, r.text
    assert r.headers["x-vercel-ai-ui-message-stream"] == "v1"
    lines = [ln for ln in r.text.split("\n\n") if ln]
    assert all(ln.startswith("data: ") for ln in lines) and lines[-1] == "data: [DONE]"
    start = json.loads(lines[0][6:])
    delta = json.loads(lines[2][6:])
    assert start["type"] == "start" and delta["type"] == "text-delta"
    return start["messageMetadata"], delta["delta"]


def chat(c, sid, mid, text, *steps, action="answer"):
    """One message with the model's scripted replies: every reply used, and no other model call."""
    script[:], calls[:] = list(steps), []
    out = send(c, sid, mid, text, action)
    assert not script and len(calls) == len(steps), (mid, script, calls)
    return out


class Browser:
    """A second browser on the same client: its own cookie jar, swapped in per request."""

    def __init__(self, c):
        self.c, self.jar = c, type(c.cookies)()  # httpx's or httpx2's, whichever the test client uses

    def _call(self, method, *a, **k):
        saved = self.c.cookies
        self.c.cookies = self.jar  # the setter copies, keeping each cookie's domain
        try:
            return getattr(self.c, method)(*a, **k)
        finally:
            self.jar = self.c.cookies
            self.c.cookies = saved

    def get(self, *a, **k):
        return self._call("get", *a, **k)

    def post(self, *a, **k):
        return self._call("post", *a, **k)

    def request(self, *a, **k):
        return self._call("request", *a, **k)


with TestClient(app) as c:
    other = Browser(c)
    # Set-password link: works once, then the person signs in with email + password.
    assert c.get("/api/invite/nope").status_code == 404
    assert c.get("/api/invite/tok").json() == {"name": "Test Person", "role": "", "email": "", "set_up": False}
    assert c.get("/api/me").status_code == 401, "not signed in yet"
    assert c.post("/api/invite/tok/setup", json={"email": "Test@Example.com", "password": "short"}).status_code == 400
    assert c.post("/api/invite/tok/setup", json={"email": "Test@Example.com", "password": "long enough pw", "role": " Inside sales "}).json()["ok"]
    assert "password_hash" in tdb.reps.find_one({"_id": "rep_t"}) and "long enough" not in str(tdb.reps.find_one({"_id": "rep_t"}))
    assert c.get("/api/invite/tok").json()["set_up"]
    assert c.post("/api/invite/tok/setup", json={"email": "x@example.com", "password": "takeover attempt"}).status_code == 409
    home = c.get("/api/me").json()
    assert home["first_visit"] and len(home["sections"]) == 10 and home["categories"][0]["name"] == "Sample category"
    assert home["totals"]["questions_total"] == 49 and home["resume"] is None
    assert home["role"] == "Inside sales" and home["name"] == "Test Person", "role saved, blank name keeps the invited name"

    sid = c.post("/api/me/sessions", json={"section": "G1"}).json()["session_id"]
    assert other.get(f"/api/sessions/{sid}").status_code == 401, "sign-in required"
    view = c.get(f"/api/sessions/{sid}").json()
    assert view["messages"][-1]["metadata"]["question_id"] == "G1.1"
    assert view["next"]["section"] == "G2"

    # G1.1 is short_ok: no detail nudge; model asks a follow-up (one question only).
    meta, text = chat(c, sid, "m1", "Inside sales.", said(follow_up="What does that role involve day to day? And why?"))
    assert meta["turn_type"] == "follow_up" and text == "What does that role involve day to day?", text
    assert not calls[0]["thin"] and calls[0]["left"] == 2 and calls[0]["category"] is None
    assert calls[0]["system"] == ai.SYSTEM, "the starting prompt (version 1) until another is saved"
    assert tdb.turns.find_one({"client_msg_id": "m1"})["prompt_version"] == 1

    meta, text = chat(c, sid, "m2", "I take calls and emails from contractors and find them the right gear for each job.", said())
    assert meta["question_id"] == "G1.2" and meta["progress"] == {"done": 1, "total": 5}
    assert text == "How long have you been at Tallman, and how long in this industry?", text
    assert calls[0]["left"] == 1 and calls[0]["main"] == "What is your name and role at Tallman?"
    assert calls[0]["thread"] == [("What is your name and role at Tallman?", "Inside sales.")]
    assert calls[0]["earlier"] == [] and not calls[0]["left_out"], "the question's own thread is not repeated as earlier"

    meta, _ = chat(c, sid, "m3", "Five years.", said())
    assert meta["question_id"] == "G1.3"
    # The AI remembers the part so far: every earlier exchange, as the interviewer said it.
    assert calls[0]["earlier"] == [("What is your name and role at Tallman?", "Inside sales."),
                                   ("What does that role involve day to day?",
                                    "I take calls and emails from contractors and find them the right gear for each job.")]

    # Thin answer: code says it is thin; with no model probe the canned nudge is asked.
    meta, text = chat(c, sid, "m4", "Contractors mostly.", said())
    assert meta["turn_type"] == "more_detail" and text == MORE_DETAIL and calls[0]["thin"]

    # Retry of the same message is not saved twice, makes no model call, and gets the identical reply.
    assert chat(c, sid, "m4", "Contractors mostly.") == (meta, text)
    assert tdb.turns.count_documents({"client_msg_id": "m4"}) == 1

    # Model failure: answer kept, move to the next main question.
    meta, _ = chat(c, sid, "m5", "Line contractors and utility crews, plus a few municipal teams every quarter.",
                   RuntimeError("model down"))
    assert meta["question_id"] == "G1.4"
    t5 = tdb.turns.find_one({"client_msg_id": "m5"})
    assert t5["answer_word_count"] == 12 and t5["answer_status"] == "answered" and t5["intent"] is None
    assert t5["prompt_version"] is None, "no model reply, no prompt version"

    h = c.get("/api/me").json()
    assert h["resume"]["session_id"] == sid and h["resume"]["status"]["done"] == 3
    assert h["resume"]["next_question"] == "Which product areas do you know best?" and not h["resume"]["follow_up"]
    assert h["totals"]["questions_done"] == 3 and h["last_active_at"]

    meta, text = chat(c, sid, "m6", "Skipped", action="skip")
    assert meta["question_id"] == "G1.5" and text == "No problem. Walk me through a normal day when you are helping customers."
    meta, _ = chat(c, sid, "m7", "I don't know", action="dont_know")
    assert meta["kind"] == "readback" and len(meta["readback"]) == 5
    assert meta["readback"][2]["answers"][1]["q"] == MORE_DETAIL

    assert meta["notes"] == [], "no notes yet"
    assert c.post(f"/api/sessions/{sid}/confirm", json={"edit": "  Also municipal crews. "}).json()["ok"]
    # The note is shown back: on the finished sitting, and at the next read-back of the same part.
    done = c.get(f"/api/sessions/{sid}").json()["messages"][-1]["metadata"]
    assert done["kind"] == "done" and [n["text"] for n in done["notes"]] == ["Also municipal crews."], done
    assert datetime.fromisoformat(done["notes"][0]["at"]).tzinfo is not None
    g1 = c.get("/api/me").json()["sections"][0]["status"]
    assert g1 == {"state": "done", "done": 5, "total": 5, "skipped": 2}, g1
    t = c.get("/api/me").json()["totals"]
    assert t["sections_done"] == 1 and t["skipped"] == 2 and t["questions_done"] == 5, t
    assert tdb.confirmations.find_one({"session_id": sid})["rep_edit"] == "Also municipal crews."

    # Revisit only the skipped ones.
    rid = c.post("/api/me/sessions", json={"section": "G1", "revisit": True}).json()["session_id"]
    assert c.get(f"/api/sessions/{rid}").json()["messages"][-1]["metadata"]["question_id"] == "G1.4"
    # The conversation so far on this part shows above: the earlier sitting first, then this one.
    msgs = c.get(f"/api/sessions/{rid}").json()["messages"]
    early = [m for m in msgs if m["metadata"].get("earlier")]
    assert len(early) == 2 * tdb.turns.count_documents({"session_id": sid}) and msgs[:len(early)] == early
    assert early[1]["parts"][0]["text"] == "Inside sales." and early[0]["metadata"]["sitting"] != msgs[-1]["metadata"]["sitting"]
    assert not msgs[-1]["metadata"].get("earlier")
    r = c.get("/api/me").json()["resume"]
    assert r["session_id"] == rid and r["revisit"] and r["next_question"] == "Which product areas do you know best?", r

    # Category module fills in the name, and nothing else.
    cid = c.post("/api/me/sessions", json={"section": "C", "category_id": "cat_001"}).json()["session_id"]
    cv = c.get(f"/api/sessions/{cid}").json()
    assert (cv["label"], cv["parent"], cv["subcategories"]) == ("Category module", None, ["Hand cutters", "Ratchet cutters"])
    first = cv["messages"][-1]
    assert first["parts"][0]["text"].startswith("Think of a recent customer who needed something from this category.")
    C1, C2, C3, C4, C5, C6 = C_TEXT[:6]

    def pending():
        return tdb.sessions.find_one({"_id": cid})["pending"]

    def turn(mid):
        return tdb.turns.find_one({"client_msg_id": mid})

    rich = "A crew lead called about cutters for a storm job, he needed something that would cut big aluminum cable fast."
    # Answer -> follow-up: the reflect line is spoken first; the stored question stays the bare follow-up.
    meta, text = chat(c, cid, "c1", rich, said(say="So storm work, and fast cuts on big cable.",
                                               follow_up="What size was the cable? And the job?"))
    assert text == "So storm work, and fast cuts on big cable. What size was the cable?", text
    assert meta["turn_type"] == "follow_up" and pending()["text"] == "What size was the cable?"
    assert calls[0]["category"] == {"name": "Sample category"} and calls[0]["question"] == C1

    # Clarify on a follow-up: an aside, the same follow-up asked again.
    meta, text = chat(c, cid, "c2", "What do you mean?", said("clarify", "I mean how thick the cable was."))
    assert text == "I mean how thick the cable was. What size was the cable?" and meta["turn_type"] == "follow_up"
    assert turn("c2")["turn_type"] == "aside" and turn("c2")["parent_turn_id"] == turn("c1")["_id"]

    # A short reply to a follow-up is not thin; the same follow-up again is never asked: on to the next question.
    meta, text = chat(c, cid, "c3", "About 750 kcmil.", said(say="Right.", follow_up="So what size was the cable?"))
    assert text == "Right. " + C2 and meta["question_id"] == "C2" and meta["progress"] == {"done": 1, "total": 10}
    assert not calls[0]["thin"], "only the main answer must be full"
    assert interview.same_question("Can you take me through the last time that came up?", "Earlier you said length. "
                                   "Can you take me through the last time that choice came up?")
    assert not interview.same_question("What do you mean by snakes?", "Who usually says snakes?")
    t = turn("c3")
    assert t["question_text"] == "What size was the cable?" and t["shown_text"] == "I mean how thick the cable was. What size was the cable?"
    assert calls[0]["question"] == "What size was the cable?" and calls[0]["main"] == C1 and calls[0]["left"] == 1
    assert [q for q, _ in calls[0]["thread"]] == [C1, "So storm work, and fast cuts on big cable. What size was the cable?"]

    assert calls[0]["earlier"] == [], "C1 is still the question on the table"

    # "I don't want to answer that": skipped with their words kept, no detail nudge, next question.
    meta, text = chat(c, cid, "c4", "I don't want to answer that", said("decline"))
    assert [a for _, a in calls[0]["earlier"]] == [rich, "What do you mean?", turn("c3")["answer_text"]]
    assert calls[0]["earlier"][2][0] == "I mean how thick the cable was. What size was the cable?" and not calls[0]["left_out"]
    assert text == "No problem, we'll skip that one. " + C3 and meta["turn_type"] == "main" and meta["question_id"] == "C3"
    t = turn("c4")
    assert (t["answer_status"], t["answer_text"], t["answer_word_count"], t["intent"]) == ("skipped", "I don't want to answer that", 0, "decline")
    assert t["question_text"] == C2 and t["shown_text"] == "Right. " + C2

    # Clarify on a main question: an aside, the same question waits, progress unchanged.
    meta, text = chat(c, cid, "c5", "What do you mean by the full order?",
                      said("clarify", "I mean every question you ask, from the first to the last."))
    assert text == "I mean every question you ask, from the first to the last. " + C3, text
    assert meta["question_id"] == "C3" and meta["progress"] == {"done": 2, "total": 10}
    assert pending()["text"] == C3 and turn("c5")["answer_status"] == "aside"

    # Repeat does not count toward the aside limit; ask_us speaks the fixed fact, not the model's line.
    meta, text = chat(c, cid, "c6", "Can you say that again?", said("repeat"))
    assert text == "Sure. " + C3 and turn("c6")["intent"] == "repeat"
    meta, text = chat(c, cid, "c7", "How long is this going to take?", said("ask_us", "About an hour.", fact="how_long"))
    assert text == ("This part has 10 questions and you're on number 3. A category usually takes 10 to 15 minutes. " + C3), text
    assert turn("c7")["answer_status"] == "aside" and meta["question_id"] == "C3"

    # A third (non-repeat) aside on a main question: it becomes the skipped main turn and we move on.
    meta, text = chat(c, cid, "c8", "Nice weather today, huh", said("off_topic", "It sure is."))
    assert text == "Let's leave that one for now. " + C4 and meta["question_id"] == "C4"
    t = turn("c8")
    assert (t["turn_type"], t["answer_status"], t["answer_text"], t["intent"]) == ("main", "skipped", "Nice weather today, huh", "off_topic")

    # Stop: goodbye only, the question stays waiting; a retry gets the goodbye again without a model call.
    before = pending()
    meta, text = chat(c, cid, "c9", "Let's stop here for today", said("stop", "Okay, it's all saved. Come back whenever."))
    assert meta == {"kind": "stop"} and text == BYE, "the goodbye is fixed wording, not the model's"
    after = tdb.sessions.find_one({"_id": cid})
    assert {**after["pending"], "asked_at": None} == {**before, "asked_at": None} and after["pending"]["asked_at"] != before["asked_at"]
    assert after["status"] == "in_progress" and turn("c9")["intent"] == "stop"
    assert chat(c, cid, "c9", "Let's stop here for today") == ({"kind": "stop"}, BYE), "a resend says exactly the same"
    assert c.post(f"/api/sessions/{cid}/pause").json()["ok"]
    msgs = c.get(f"/api/sessions/{cid}").json()["messages"]
    assert msgs[-1]["parts"][0]["text"] == "Let's leave that one for now. " + C4 and msgs[-1]["metadata"]["kind"] == "question"
    assert msgs[-2]["metadata"]["action"] == "aside" and msgs[-2]["parts"][0]["text"] == "Let's stop here for today"
    assert [m["metadata"]["turn_type"] for m in msgs if m["role"] == "assistant"][:-1] == \
        ["main", "follow_up", "follow_up", "main", "main", "main", "main", "main", "main"]
    assert msgs[7]["metadata"]["action"] == "skip" and msgs[7]["parts"][0]["text"] == "I don't want to answer that"

    # A long answer the model calls "stop" is still saved as an answer.
    long = ("First I ask what they are cutting and how big it is, then whether it is live work or not, "
            "and then how often they will use it, because that decides hand or ratchet.")
    meta, text = chat(c, cid, "c10", long, said("stop", "Bye for now, it's all saved."))
    assert text == C5 and meta["question_id"] == "C5"
    t = turn("c10")
    assert (t["answer_status"], t["intent"], t["turn_type"]) == ("answered", "answer", "main")
    assert tdb.sessions.find_one({"_id": cid})["status"] == "in_progress"

    # The reply never landed (server died after saving the words): a resend finishes it, once.
    p = pending()
    tdb.turns.insert_one({**turn("c10"), "_id": "turn_lost", "client_msg_id": "c11", "question_id": "C5",
                          "question_text": C5, "shown_text": C5, "answer_text": long, "intent": None,
                          "asked_at": p["asked_at"], "answered_at": datetime.now(UTC)})
    meta, text = chat(c, cid, "c11", long, said(say="So the spec sheet first."))
    assert text == "So the spec sheet first. " + C6 and tdb.turns.count_documents({"client_msg_id": "c11"}) == 1
    assert chat(c, cid, "c11", long) == (meta, text), "identical reply on a resend"

    # Skip the rest; then, before the read-back, "anything else?": each new topic gets follow-ups and is asked again,
    # a short answer is fine there, and "that's all" ends it.
    for n in range(5):  # C6 to C10
        meta, text = chat(c, cid, f"cs{n}", "Skipped", action="skip")
    ELSE1 = settings.default("say.anything_else").replace("{category}", "Sample category")
    ELSE2 = settings.default("say.anything_else_again").replace("{category}", "Sample category")
    assert (meta["kind"], meta["question_id"], meta["closing"], meta["optional"]) == ("question", "C+1", True, True), meta
    assert text == "No problem. " + ELSE1
    meta, text = chat(c, cid, "ae1", "Linings.", said(say="", follow_up="What do linings change?"))
    assert (meta["question_id"], meta["turn_type"], text) == ("C+1", "follow_up", "What do linings change?"), "no more-detail nudge"
    assert not calls[0]["thin"]
    meta, text = chat(c, cid, "ae2", "Rubber or urethane, it depends on the conductor.", said())
    assert (meta["question_id"], meta["turn_type"], meta["closing"], text) == ("C+2", "main", True, ELSE2)
    meta, text = chat(c, cid, "ae3", "No, that's all.", said("already_answered", "Okay."))
    assert meta["kind"] == "readback" and len(meta["readback"]) == 11
    assert meta["readback"][-1] == {"question_id": "C+1", "question": ELSE1, "answers": [
        {"q": ELSE1, "a": "Linings.", "status": "answered", "follow": False},
        {"q": "What do linings change?", "a": "Rubber or urethane, it depends on the conductor.", "status": "answered",
         "follow": True}]}, "the topic they added, not the \"no\""
    msgs = c.get(f"/api/sessions/{cid}").json()["messages"]
    assert [m["metadata"].get("closing") for m in msgs if m["metadata"].get("question_id") == "C+1"] == [True, True]
    meta["readback"] = meta["readback"][:10]
    rb = json.dumps(meta["readback"])
    assert "What do you mean" not in rb and "How long is this" not in rb and "stop here" not in rb
    assert [a["q"] for a in meta["readback"][0]["answers"]] == [C1, "What size was the cable?"]
    assert "Aside" not in interview.readback_text(meta["readback"])
    assert admin._thread_words([
        {"_id": "a", "rep_id": "r", "turn_type": "main", "parent_turn_id": None, "answer_status": "answered", "answer_word_count": 20},
        {"_id": "b", "rep_id": "r", "turn_type": "aside", "parent_turn_id": "a", "answer_status": "aside", "answer_word_count": 5},
    ]) == [{"words": 20, "answered": True, "rep": "r"}]

    # Sign in from a second browser: wrong password, right password, case-insensitive email.
    assert other.post("/api/login", json={"email": "test@example.com", "password": "nope nope"}).status_code == 401
    assert other.post("/api/login", json={"email": "nobody@example.com", "password": "nope nope"}).status_code == 401
    assert other.post("/api/login", json={"email": "TEST@example.com", "password": "long enough pw"}).json()["ok"]
    assert other.get(f"/api/sessions/{sid}").status_code == 200
    assert other.post("/api/logout").json()["ok"] and other.get("/api/me").status_code == 401

    # A second person can't open or answer the first person's sitting.
    tdb.reps.insert_one({"_id": "rep_o", "name": "Other Person", "invite_token": "tok2", "created_at": None})
    assert other.post("/api/invite/tok2/setup", json={"email": "other@example.com", "password": "other password"}).json()["ok"]
    assert other.get(f"/api/sessions/{sid}").status_code == 404
    assert other.post(f"/api/sessions/{sid}/chat", json={"message": {
        "id": "x1", "text": "hi", "action": "answer", "audio_ids": []}}).status_code == 404
    assert other.get("/api/me").json()["totals"]["questions_done"] == 0
    assert other.post("/api/invite/tok2/setup", json={"email": "test@example.com", "password": "x" * 9}).status_code == 409
    assert other.get("/api/admin/overview").status_code == 401, "interviewee sign-in is not admin"

    # Lockout after 5 wrong passwords, even with the right one.
    for _ in range(5):
        other.post("/api/login", json={"email": "other@example.com", "password": "wrong guess"})
    assert other.post("/api/login", json={"email": "other@example.com", "password": "other password"}).status_code == 429

    # Admin: locked without the cookie, open with it.
    assert c.get("/api/admin/overview").status_code == 401
    for method, url in [("get", "/api/admin/question-bank"), ("post", "/api/admin/question-bank"),
                        ("patch", "/api/admin/question-bank/G1.1"), ("delete", "/api/admin/question-bank/G1.1"),
                        ("post", "/api/admin/question-bank/G1.1/restore"), ("get", "/api/admin/prompt"),
                        ("put", "/api/admin/prompt")]:
        assert c.request(method, url, json={}).status_code == 401, (method, url)
    assert c.post("/api/admin/login", json={"key": "wrong"}).status_code == 401
    assert c.post("/api/admin/login", json={"key": " selftest-key\n"}).status_code == 200, "pasted spaces are ignored"
    assert c.post("/api/admin/login", json={"key": "selftest-ke"}).status_code == 401
    o = c.get("/api/admin/overview").json()
    assert o["totals"]["people"] == 2 and o["rows"][0]["sections_done"] == 1 and o["rows"][0]["password_set_at"]
    assert "password_hash" not in json.dumps(o) and "login" not in o["rows"][0]
    who = o["rows"][0]
    assert who["answers"] >= who["answered"] and who["latest"]["title"] and who["latest"]["at"]
    assert who["categories"] and all(x["answers"] >= 0 and "parent" in x for x in who["categories"])
    tr = c.get(f"/api/admin/reps/{who['id']}").json()
    assert tr["group_order"][0] == "general" and {s["group"] for s in tr["sessions"]} <= set(tr["group_order"])
    assert all((s["group"] == "general") == (s["category_id"] is None) for s in tr["sessions"])
    assert set(tr["subcategories"]) == {s["group"] for s in tr["sessions"]} - {"general"}
    assert all(isinstance(v, list) for v in tr["subcategories"].values()) and isinstance(o["sub_counts"], dict)
    ins = o["insights"]
    assert ins["funnel"]["added"] == 2 and ins["funnel"]["started"] >= 1 and ins["funnel"]["signed_up"] >= 1
    assert ins["active_7d"] >= 1 and ins["answers_7d"] > 0 and ins["skipped"] >= 1
    st = c.get("/api/admin/stats").json()
    assert st["scope"] == "" and any(x["started"] for x in st["categories"])
    busy = next(x for x in st["categories"] if x["started"])
    one = c.get(f"/api/admin/stats?scope={busy['id']}").json()
    assert one["label"] == busy["name"] and one["summary"]["answers"] == busy["answers"]
    assert one["parts"] and one["parts"][0]["id"].startswith("C") and one["people"]
    gen = c.get("/api/admin/stats?scope=general").json()
    assert gen["sections_total"] >= 1 and any(x["done"] for x in gen["parts"]) and gen["people"][0]["sections_done"] >= 1
    assert all(x["started"] >= x["done"] for x in gen["parts"])
    assert c.get("/api/admin/stats?scope=cat_nope").status_code == 404
    csv_text = c.get("/api/admin/export?format=csv&question_id=G1").text
    assert csv_text.count("\r\n") == 8, csv_text  # header + 7 G1 turns
    assert "Also municipal" not in csv_text and '"Contractors mostly."' in csv_text
    md = c.get("/api/admin/export?format=md").text
    assert "### G1.3" in md and f"**Aside:** {C3}\n\nWhat do you mean by the full order?" in md
    assert "_(skipped)_ I don't want to answer that" in md and md.count("### C3") == 1
    assert csv_text.startswith('\ufeff"rep_name","category","question_id","question_version","turn_type","question_text","interviewer_said"')
    rows = {r["turn_id"]: r for r in c.get("/api/admin/export?format=json&question_id=C").json()}
    r4 = rows[turn("c4")["_id"]]
    assert (r4["interviewer_said"], r4["question_text"], r4["intent"]) == ("Right. " + C2, C2, "decline")
    assert rows[turn("c5")["_id"]]["turn_type"] == "aside" and rows[turn("c5")["_id"]]["intent"] == "clarify"
    assert r4["prompt_version"] == 1 and rows[turn("cs0")["_id"]]["prompt_version"] is None, "the Skip button asks no model"
    assert csv_text.split("\r\n")[0].endswith(',"model","prompt_version"')
    assert len(c.get("/api/admin/compare?question_id=G1.3").json()[0]["turns"]) == 2

    def bank():
        """The question bank, with `asked` checked against the turns."""
        b = c.get("/api/admin/question-bank").json()
        for sec in b["sections"]:
            for q in sec["questions"] + sec["removed"]:
                assert q["asked"] == len(tdb.turns.distinct("rep_id", {"question_id": q["id"]})), q
        return b

    b = bank()
    assert [(x["id"], len(x["questions"]), len(x["removed"])) for x in b["sections"]] == [
        ("G1", 5, 0), ("G2", 5, 0), ("G3", 6, 0), ("G4", 6, 0), ("G5", 5, 0), ("G6", 4, 0), ("G7", 5, 0),
        ("G8", 5, 0), ("G9", 5, 0), ("G10", 3, 0), ("C", 10, 0)]
    assert b["sections"][-1]["title"] == "Category questions" and b["sections"][0]["part"] == "A"
    assert b["sections"][-1]["questions"][0] == {"id": "C1", "text": C1, "version": 2, "optional": False,
                                                 "short_ok": False, "category_ids": [], "asked": 1}
    assert b["sections"][0]["questions"][2]["asked"] == 1 and b["sections"][1]["questions"][0]["asked"] == 0
    assert b["categories"] == [{"id": "cat_001", "name": "Sample category", "skip": []}]

    # Invites: add a person with an email, preview, draft, then real send through a fake SMTP server.
    for k in ("SMTP_HOST", "SMTP_FROM", "SMTP_USER", "SMTP_PASSWORD"):
        os.environ.pop(k, None)
    assert c.post("/api/admin/reps", json={"name": "Chris Doe", "email": "not an email"}).status_code == 400
    rid = c.post("/api/admin/reps", json={"name": "Chris Doe", "email": "chris@example.com"}).json()["id"]
    pv = c.get(f"/api/admin/reps/{rid}/invite?base_url=https://discovery.example.com/").json()
    tok = tdb.reps.find_one({"_id": rid})["invite_token"]
    assert pv["to"] == "chris@example.com" and not pv["can_send"]
    assert pv["body"].startswith("Hi Chris,") and f"https://discovery.example.com/i/{tok}" in pv["body"]
    body = {"email": "chris@example.com", "base_url": "https://discovery.example.com", "method": "email"}
    assert c.post(f"/api/admin/reps/{rid}/invite", json=body).status_code == 400, "no SMTP configured"
    assert c.post(f"/api/admin/reps/{rid}/invite", json={**body, "method": "draft"}).status_code == 200
    assert tdb.reps.find_one({"_id": rid})["invite_method"] == "draft"

    sent = []

    class FakeSMTP:
        def __init__(self, host, port, timeout):
            assert (host, port) == ("smtp.test", 587)
        def __enter__(self):
            return self
        def __exit__(self, *a):
            return False
        def starttls(self):
            pass
        def login(self, u, p):
            assert (u, p) == ("bot@example.com", "pw")
        def send_message(self, m):
            sent.append(m)

    import app.invites as inv
    inv.smtplib.SMTP = FakeSMTP
    os.environ.update(SMTP_HOST="smtp.test", SMTP_FROM="bot@example.com", SMTP_USER="bot@example.com", SMTP_PASSWORD="pw")
    assert c.get("/api/admin/overview").json()["can_send_email"]
    assert c.post(f"/api/admin/reps/{rid}/invite", json={**body, "email": "chris.d@example.com"}).json()["ok"]
    m = sent[0]
    assert m["To"] == "chris.d@example.com" and "Tallman Discovery <bot@example.com>" == m["From"]
    assert f"https://discovery.example.com/i/{tok}" in m.get_content()
    r = tdb.reps.find_one({"_id": rid})
    assert r["email"] == "chris.d@example.com" and r["invite_method"] == "email" and r["invited_at"]
    row = next(x for x in c.get("/api/admin/overview").json()["rows"] if x["id"] == rid)
    assert row["invite_method"] == "email" and row["email"] == "chris.d@example.com"
    assert "https://discovery.example.com\nwith your email" in m.get_content()

    # Microsoft Graph instead of SMTP (Microsoft 365 that blocks password sign-in): a token, then sendMail as MAIL_FROM.
    graph_calls: list = []
    refuse = []

    def graph(req):
        graph_calls.append(req)
        if req.url.host == "login.microsoftonline.com":
            return httpx.Response(200, json={"access_token": "tok123"})
        return httpx.Response(403, json={"error": "denied"}) if refuse else httpx.Response(202)

    inv._http = lambda **kw: httpx.Client(transport=httpx.MockTransport(graph), **kw)
    os.environ.update(MS_TENANT_ID="tenant-1", MS_CLIENT_ID="client-1", MS_CLIENT_SECRET="secret-1", MAIL_FROM="me@example.com")
    sent.clear()
    assert c.post(f"/api/admin/reps/{rid}/invite", json={**body, "email": "chris.g@example.com"}).json()["ok"]
    assert not sent, "Graph, not SMTP"
    tok_req, mail_req = graph_calls
    assert str(tok_req.url) == "https://login.microsoftonline.com/tenant-1/oauth2/v2.0/token"
    form = dict(x.split("=", 1) for x in tok_req.content.decode().split("&"))
    assert (form["client_id"], form["grant_type"], form["client_secret"]) == ("client-1", "client_credentials", "secret-1")
    assert str(mail_req.url) == "https://graph.microsoft.com/v1.0/users/me%40example.com/sendMail"
    assert mail_req.headers["authorization"] == "Bearer tok123"
    gm = json.loads(mail_req.content)
    assert gm["message"]["toRecipients"] == [{"emailAddress": {"address": "chris.g@example.com"}}] and gm["saveToSentItems"]
    assert f"https://discovery.example.com/i/{tok}" in gm["message"]["body"]["content"]
    assert tdb.reps.find_one({"_id": rid})["email"] == "chris.g@example.com"
    refuse.append(1)
    r = c.post(f"/api/admin/reps/{rid}/invite", json={**body, "email": "chris.h@example.com"})
    assert r.status_code == 502 and "mail settings" in r.json()["detail"]
    assert tdb.reps.find_one({"_id": rid})["email"] == "chris.g@example.com", "a refused send changes nothing"
    for k in ("MS_TENANT_ID", "MS_CLIENT_ID", "MS_CLIENT_SECRET", "MAIL_FROM"):
        os.environ.pop(k)
    inv._http = httpx.Client

    # Admin reset: old link dead, signed out everywhere, new link sets a new password.
    assert c.get("/api/me").status_code == 200
    assert c.post("/api/admin/reps/rep_t/reset").json()["ok"]
    assert c.get("/api/me").status_code == 401, "reset signs them out"
    assert c.get("/api/invite/tok").status_code == 404, "old link no longer works"
    new_tok = tdb.reps.find_one({"_id": "rep_t"})["invite_token"]
    assert not c.get(f"/api/invite/{new_tok}").json()["set_up"]
    assert c.post(f"/api/invite/{new_tok}/setup", json={"email": "test@example.com", "password": "brand new pw"}).json()["ok"]
    assert c.get("/api/me").json()["totals"]["questions_done"] == 5, "answers kept across reset"

    def overview_row(rep_id):
        return next((x for x in c.get("/api/admin/overview").json()["rows"] if x["id"] == rep_id), None)

    # Admin edits a person; someone without a password may have their email cleared.
    assert c.patch("/api/admin/reps/nope", json={"name": "X", "role": "", "email": ""}).status_code == 404
    assert c.patch(f"/api/admin/reps/{rid}", json={"name": "  ", "role": "", "email": ""}).status_code == 400
    assert c.patch(f"/api/admin/reps/{rid}", json={"name": "Chris", "role": "", "email": "not an email"}).status_code == 400
    assert c.patch(f"/api/admin/reps/{rid}", json={"name": " Chris Dee ", "role": "Field sales", "email": "chris.dee@example.com"}).json()["ok"]
    row = overview_row(rid)
    assert (row["name"], row["role"], row["email"]) == ("Chris Dee", "Field sales", "chris.dee@example.com"), row
    assert c.patch(f"/api/admin/reps/{rid}", json={"name": "Chris Dee", "role": "", "email": ""}).json()["ok"]
    assert (overview_row(rid)["role"], overview_row(rid)["email"]) == (None, None)

    # Someone who has set a password signs in with their email: changing it changes their sign-in.
    third = Browser(c)
    me = {"name": "Test Person", "role": "Inside sales"}
    assert c.patch("/api/admin/reps/rep_t", json={**me, "email": ""}).status_code == 400
    assert c.patch("/api/admin/reps/rep_t", json={**me, "email": "OTHER@example.com"}).status_code == 409
    assert c.patch("/api/admin/reps/rep_t", json={**me, "email": "Test.New@Example.com"}).json()["ok"]
    assert third.post("/api/login", json={"email": "test@example.com", "password": "brand new pw"}).status_code == 401
    assert third.post("/api/login", json={"email": "test.new@example.com", "password": "brand new pw"}).json()["ok"]
    assert overview_row("rep_t")["email"] == "Test.New@Example.com"

    # Categories: rename keeps the id, so answers stay linked.
    assert c.post("/api/admin/categories", json={"names": ["Second", "Third"]}).json()["added"] == 2
    assert c.patch("/api/admin/categories/nope", json={"name": "X"}).status_code == 404
    assert c.patch("/api/admin/categories/cat_001", json={"name": "  "}).status_code == 400
    assert c.patch("/api/admin/categories/cat_001", json={"name": "SECOND"}).status_code == 409
    assert c.patch("/api/admin/categories/cat_001", json={"name": "Cutters"}).json()["ok"]
    assert c.patch("/api/admin/categories/cat_001", json={"name": "Cutters"}).json()["ok"], "its own name is not a clash"
    cats = c.get("/api/admin/overview").json()["categories"]
    assert [(x["id"], x["name"]) for x in cats] == [("cat_001", "Cutters"), ("cat_002", "Second"), ("cat_003", "Third")]
    r10 = next(r for r in c.get("/api/admin/export?format=json").json() if r["turn_id"] == turn("c10")["_id"])
    assert (r10["category_id"], r10["category"]) == ("cat_001", "Cutters")

    # Seed answers, sittings, confirmations and recordings in cat_002 for both people, and one more of each elsewhere.
    from gridfs import GridFSBucket
    fs = GridFSBucket(tdb, bucket_name="audio")
    base = {k: v for k, v in turn("c10").items() if k not in ("_id", "client_msg_id")}
    for rep, cat in [("rep_t", "cat_002"), ("rep_o", "cat_002"), ("rep_o", "cat_001")]:
        sess = f"sess_{rep}_{cat}"
        tdb.sessions.insert_one({"_id": sess, "rep_id": rep, "part": "B", "category_id": cat, "section": "C",
                                 "status": "done", "revisit": False, "pending": None, "started_at": datetime.now(UTC)})
        tdb.turns.insert_one({**base, "_id": f"turn_{sess}", "client_msg_id": f"m_{sess}", "rep_id": rep,
                              "session_id": sess, "category_id": cat})
        tdb.confirmations.insert_one({"_id": f"conf_{sess}", "session_id": sess, "rep_id": rep, "section": "C",
                                      "category_id": cat, "rep_edit": None, "confirmed_at": datetime.now(UTC)})
        fs.upload_from_stream("a.webm", b"x", metadata={"rep_id": rep, "session_id": sess})
    fs.upload_from_stream("b.webm", b"x", metadata={"rep_id": "rep_t", "session_id": cid})
    cats = c.get("/api/admin/overview").json()["categories"]
    assert cats[0]["answers"] == 8 and cats[1]["answers"] == 2 and cats[2]["answers"] == 0, cats  # 3 at "anything else?"
    for x in cats:
        assert x["answers"] == tdb.turns.count_documents({"category_id": x["id"], "answer_status": "answered"})

    # Remove a category: everything in it goes, for every person; other categories and the sections stay.
    kept = tdb.turns.count_documents({"category_id": {"$ne": "cat_002"}})
    assert tdb.turns.count_documents({"category_id": None}) and tdb.turns.count_documents({"category_id": "cat_001"})
    assert c.delete("/api/admin/categories/cat_002").json() == {"ok": True, "deleted": {"answers": 2, "recordings": 2}}
    for coll in ("turns", "sessions", "confirmations"):
        assert tdb[coll].count_documents({"category_id": "cat_002"}) == 0, coll
    assert tdb["audio.files"].count_documents({"metadata.session_id": {"$in": ["sess_rep_t_cat_002", "sess_rep_o_cat_002"]}}) == 0
    assert tdb["audio.files"].count_documents({}) == 2 and tdb["audio.chunks"].count_documents({}) == 2
    assert tdb.turns.count_documents({}) == kept
    assert c.delete("/api/admin/categories/cat_002").status_code == 404

    # A new category after a middle one was removed gets a fresh id.
    assert c.post("/api/admin/categories", json={"names": ["Fourth"]}).json()["added"] == 1
    ids = [x["id"] for x in c.get("/api/admin/overview").json()["categories"]]
    assert ids == ["cat_001", "cat_003", "cat_004"], ids

    # Remove a person: their answers, sittings, recordings and sign-ins go; nobody else's do.
    mine = tdb.turns.count_documents({"rep_id": "rep_t"})
    theirs = tdb.turns.count_documents({"rep_id": {"$ne": "rep_t"}})
    assert mine and theirs and tdb.auth_sessions.count_documents({"rep_id": "rep_t"}) == 2
    assert c.get("/api/me").status_code == 200 and third.get("/api/me").status_code == 200
    assert c.delete("/api/admin/reps/rep_t").json() == {"ok": True, "deleted": {"answers": mine, "recordings": 1}}
    for coll in ("turns", "sessions", "confirmations", "auth_sessions"):
        assert tdb[coll].count_documents({"rep_id": "rep_t"}) == 0, coll
    assert tdb["audio.files"].count_documents({"metadata.rep_id": "rep_t"}) == 0
    assert tdb["audio.files"].count_documents({"metadata.rep_id": "rep_o"}) == 1
    assert c.get("/api/me").status_code == 401 and third.get("/api/me").status_code == 401, "signed out"
    assert tdb.turns.count_documents({}) == theirs
    assert overview_row("rep_t") is None and c.get("/api/admin/overview").json()["totals"]["people"] == 2
    assert c.delete("/api/admin/reps/rep_t").status_code == 404

    # ── Question bank and prompt (admin) ─────────────────────
    # Left: rep_o (signed in as `other`, nothing in Part A yet), categories cat_001, cat_003, cat_004.
    QB = "/api/admin/question-bank"

    def status_of(who, key):
        h = who.get("/api/me").json()
        return next(x["status"] for x in h["sections"] + h["categories"] if x.get("id") == key)

    def bank_q(qid):
        return next((q, sec["id"], kind) for sec in bank()["sections"] for kind in ("questions", "removed")
                    for q in sec[kind] if q["id"] == qid)

    def start(who, section, category_id=None):
        sid = who.post("/api/me/sessions", json={"section": section, "category_id": category_id}).json()["session_id"]
        return sid, who.get(f"/api/sessions/{sid}").json()["messages"][-1]

    # Prompt: version 1 is the starting text.
    PR = "/api/admin/prompt"
    pr = c.get(PR).json()
    assert (pr["text"], pr["default"], pr["custom"], pr["updated_at"], pr["version"]) == (ai.SYSTEM, ai.SYSTEM, False, None, 1)
    assert pr["model"] == settings.default("model.interviewer") and pr["turn_example"].startswith("Product category: Cutters\n")
    assert "Question on the table: What size was the cable?" in pr["turn_example"]
    assert pr["turn_example"].endswith("follow_ups_left: 1\nthin: true")
    assert "Earlier in this part of the interview:\nInterviewer: Think of a recent customer" in pr["turn_example"]

    # A general question added while someone is part-way through that section is asked in order.
    g2, first = start(other, "G2")
    assert first["metadata"]["question_id"] == "G2.1" and status_of(other, "G2")["total"] == 5
    assert c.post(QB, json={"section": "G2", "text": "  How often do customers come back?  "}).json() == {"ok": True, "id": "G2.6"}
    assert status_of(other, "G2")["total"] == 6
    for n in range(1, 6):
        meta, text = chat(other, g2, f"g2_{n}", "Skipped", action="skip")
    assert meta["question_id"] == "G2.6" and text == "No problem. How often do customers come back?"
    assert meta["progress"] == {"done": 5, "total": 6}

    # A saved prompt is a new version, and what the model gets next; the turn records which.
    assert c.put(PR, json={"text": "  You are a test interviewer.  "}).json() == {"ok": True, "custom": True, "version": 2}
    pr = c.get(PR).json()
    assert pr["custom"] and pr["text"] == "You are a test interviewer." and pr["updated_at"] and pr["version"] == 2
    meta, _ = chat(other, g2, "g2_6", "Most come back within a month or so, and the big line crews are back every single week of the year.", said())
    assert calls[0]["system"] == "You are a test interviewer." and meta["kind"] == "readback" and len(meta["readback"]) == 6
    assert tdb.turns.find_one({"client_msg_id": "g2_6"})["prompt_version"] == 2
    assert c.put(PR, json={"text": "You are a test interviewer.\n"}).json() == {"ok": True, "custom": True, "version": 2}
    assert tdb.prompts.count_documents({"name": "interviewer"}) == 2, "the same text again writes nothing"
    assert c.put(PR, json={"text": "   "}).json() == {"ok": True, "custom": False, "version": 3}, "empty means the starting text"
    assert c.put(PR, json={"text": "Another one."}).json() == {"ok": True, "custom": True, "version": 4}
    assert c.put(PR, json={"text": ai.SYSTEM + "\n"}).json() == {"ok": True, "custom": False, "version": 5}
    pr = c.get(PR).json()
    assert (pr["text"], pr["custom"], pr["updated_at"], pr["version"]) == (ai.SYSTEM, False, None, 5)
    olds = list(tdb.prompts.find({"name": "interviewer"}).sort("version", 1))
    assert [(x["_id"], x["active"]) for x in olds] == [(f"interviewer@v{v}", v == 5) for v in range(1, 6)]
    assert [x["text"] for x in olds] == [ai.SYSTEM, "You are a test interviewer.", ai.SYSTEM, "Another one.", ai.SYSTEM]
    assert not tdb.settings.count_documents({}), "the prompt is not a setting"
    assert c.put(PR, json={"text": "x" * 20_001}).status_code == 422

    # A finished section plus a new question: in progress again, and opening it asks just the new one.
    assert other.post(f"/api/sessions/{g2}/confirm", json={"edit": "First note."}).json()["ok"]
    assert status_of(other, "G2") == {"state": "done", "done": 6, "total": 6, "skipped": 5}
    assert c.post(QB, json={"section": "G2", "text": "Who else do customers call?", "short_ok": True}).json()["id"] == "G2.7"
    assert status_of(other, "G2") == {"state": "in_progress", "done": 6, "total": 7, "skipped": 5}
    g2b, first = start(other, "G2")
    assert g2b != g2 and first["metadata"]["question_id"] == "G2.7" and first["metadata"]["progress"] == {"done": 6, "total": 7}
    meta, _ = chat(other, g2b, "g2b_7", "Skipped", action="skip")
    assert meta["kind"] == "readback" and len(meta["readback"]) == 7
    assert [n["text"] for n in meta["notes"]] == ["First note."], "the earlier note is shown at the next read-back"
    assert other.post(f"/api/sessions/{g2b}/confirm", json={"edit": "Second note."}).json()["ok"]
    assert status_of(other, "G2")["state"] == "done"
    done = other.get(f"/api/sessions/{g2b}").json()["messages"][-1]["metadata"]
    assert [n["text"] for n in done["notes"]] == ["First note.", "Second note."], "this part's notes only, oldest first"

    # A question for one category comes after the shared ones, and only there.
    assert c.post(QB, json={"section": "C", "text": "What is special about this one?", "category_id": "cat_003"}).json()["id"] == "C11"
    assert (status_of(other, "cat_003")["total"], status_of(other, "cat_004")["total"]) == (11, 10)
    assert c.post(QB, json={"section": "C", "text": "Anything else about this category?", "optional": True}).json()["id"] == "C12"
    assert (status_of(other, "cat_003")["total"], status_of(other, "cat_004")["total"]) == (12, 11)
    assert [q["id"] for q in bank()["sections"][-1]["questions"]][-3:] == ["C10", "C12", "C11"]
    c3, first = start(other, "C", "cat_003")
    asked = [first["metadata"]["question_id"]]
    for n in range(13):
        meta, _ = chat(other, c3, f"c3_{n}", "Skipped", action="skip")
        asked.append(meta.get("question_id"))
    assert asked == [f"C{i}" for i in range(1, 11)] + ["C12", "C11", "C+1", None] and meta["kind"] == "readback", asked
    assert len(meta["readback"]) == 12 and not any(x["question_id"].startswith("C+") for x in meta["readback"]), \
        "Skip at \"anything else?\" ends it, and adds nothing to the read-back"
    assert other.post(f"/api/sessions/{c3}/confirm", json={"edit": ""}).json()["ok"]

    # Back in a finished category: straight to "anything else?" (more to add), within the rounds limit; 0 turns it off.
    tdb.settings.update_one({"_id": "limit.more_rounds"}, {"$set": {"value": 2}}, upsert=True)
    c3b, first = start(other, "C", "cat_003")
    assert c3b != c3 and first["metadata"]["question_id"] == "C+1", first
    meta, _ = chat(other, c3b, "c3b_1", "Snatch blocks for rigging.", said())
    assert meta["question_id"] == "C+2"
    meta, _ = chat(other, c3b, "c3b_2", "Also helicopter blocks.", said())
    assert meta["kind"] == "readback" and [x["question_id"] for x in meta["readback"]][-2:] == ["C+1", "C+2"], "2 rounds"
    assert other.post(f"/api/sessions/{c3b}/confirm", json={"edit": ""}).json()["ok"]
    tdb.settings.update_one({"_id": "limit.more_rounds"}, {"$set": {"value": 0}})
    c3c, first = start(other, "C", "cat_003")
    assert first["metadata"]["kind"] == "readback", "off: straight to the read-back, as before"
    rb = [x["question_id"] for x in first["metadata"]["readback"]]
    assert rb[-2:] == ["C+1", "C+2"] and len(rb) == 14, "what they added in an earlier sitting stays in the read-back"
    assert other.post(f"/api/sessions/{c3c}/confirm", json={"edit": ""}).json()["ok"]
    tdb.settings.delete_one({"_id": "limit.more_rounds"})

    # Wording edit with answers: a new version; the old answer keeps its wording and version.
    new26 = "How often do repeat customers come back?"
    assert c.patch(f"{QB}/G2.6", json={"text": new26, "optional": False, "short_ok": False, "category_id": None}).json() == {"ok": True, "version": 2}
    old = tdb.turns.find_one({"client_msg_id": "g2_6"})
    assert (old["question_text"], old["question_version"]) == ("How often do customers come back?", 1)
    assert not tdb.questions.find_one({"_id": "G2.6@v1"})["active"] and tdb.questions.find_one({"_id": "G2.6@v2"})["active"]
    # Flags only: no new version.
    assert c.patch(f"{QB}/G2.6", json={"text": new26 + " ", "optional": True, "short_ok": False, "category_id": None}).json()["version"] == 2
    q, _, kind = bank_q("G2.6")
    assert (q["text"], q["version"], q["optional"], q["asked"], kind) == (new26, 2, True, 1, "questions")
    assert tdb.questions.count_documents({"question_id": "G2.6"}) == 2
    # Wording edit with no answers: fixed in place.
    assert c.post(QB, json={"section": "G3", "text": "Waht do you ask frist?"}).json()["id"] == "G3.7"
    assert c.patch(f"{QB}/G3.7", json={"text": "What do you ask first?", "optional": False, "short_ok": False, "category_id": None}).json()["version"] == 1
    assert bank_q("G3.7")[0]["text"] == "What do you ask first?" and tdb.questions.count_documents({"question_id": "G3.7"}) == 1

    # Remove: never asked means gone; answered means kept but no longer asked. Restore brings it back.
    assert c.delete(f"{QB}/G3.7").json() == {"ok": True, "deleted": True}
    assert not tdb.questions.count_documents({"question_id": "G3.7"}) and "G3.7" not in json.dumps(bank())
    tdb.reps.insert_one({"_id": "rep_n", "name": "New Person", "invite_token": "tok3", "created_at": None})
    fresh = Browser(c)
    assert fresh.post("/api/invite/tok3/setup", json={"email": "new@example.com", "password": "new person pw"}).json()["ok"]
    g2n, first = start(fresh, "G2")
    meta, _ = chat(fresh, g2n, "n1", "Skipped", action="skip")
    assert meta["question_id"] == "G2.2"
    assert c.delete(f"{QB}/G2.3").json() == {"ok": True, "deleted": False}
    q, sec, kind = bank_q("G2.3")
    assert (sec, kind, q["asked"]) == ("G2", "removed", 1) and not tdb.questions.count_documents({"question_id": "G2.3", "active": True})
    for x in other.get("/api/me").json()["sections"]:
        assert x["status"]["done"] <= x["status"]["total"], x
    assert status_of(other, "G2") == {"state": "done", "done": 6, "total": 6, "skipped": 5}
    assert [r["rep_name"] for r in c.get("/api/admin/export?format=json&question_id=G2.3").json()] == ["Other Person"]
    meta, _ = chat(fresh, g2n, "n2", "Skipped", action="skip")
    assert meta["question_id"] == "G2.4", "a removed question is not asked"
    chat(fresh, g2n, "n4", "Skipped", action="skip")
    meta, text = chat(fresh, g2n, "n5", "Skipped", action="skip")
    assert meta["question_id"] == "G2.6" and text == "No problem. " + new26, "the next person gets the new wording"
    meta, _ = chat(fresh, g2n, "n6", "Every month or so for most of them, and the bigger crews come back nearly every week of the year.", said())
    assert calls[0]["system"] == ai.SYSTEM and meta["question_id"] == "G2.7", "back to the starting text"
    t = tdb.turns.find_one({"client_msg_id": "n6"})
    assert t["prompt_version"] == 5
    assert (t["question_text"], t["question_version"]) == (new26, 2)
    assert c.post(f"{QB}/G2.3/restore").json() == {"ok": True}
    q, _, kind = bank_q("G2.3")
    assert kind == "questions" and q["version"] == 1 and not bank()["sections"][1]["removed"]
    meta, _ = chat(fresh, g2n, "n7", "Skipped", action="skip")
    assert meta["question_id"] == "G2.3", "a restored question is asked again"

    # Validation.
    bad = [({"section": "G1", "text": "   "}, "The question can’t be empty"), ({"section": "G99", "text": "x"}, "Unknown section"),
           ({"section": "G1", "text": "x", "category_id": "cat_001"}, "Only category questions can belong to chosen categories"),
           ({"section": "C", "text": "x", "category_id": "cat_999"}, "Unknown category")]
    for body, msg in bad:
        r = c.post(QB, json=body)
        assert (r.status_code, r.json()["detail"]) == (400, msg), (body, r.text)
    edit = {"text": "x", "optional": False, "short_ok": False, "category_id": None}
    assert c.patch(f"{QB}/G1.1", json={**edit, "text": " "}).json()["detail"] == "The question can’t be empty"
    assert c.patch(f"{QB}/G1.1", json={**edit, "category_id": "cat_001"}).status_code == 400
    assert c.patch(f"{QB}/C1", json={**edit, "category_id": "cat_999"}).json()["detail"] == "Unknown category"
    assert c.post(QB, json={"section": "G1", "text": "x" * 601}).status_code == 422
    for r in (c.patch(f"{QB}/G9.99", json=edit), c.delete(f"{QB}/G9.99"), c.post(f"{QB}/G9.99/restore")):
        assert (r.status_code, r.json()["detail"]) == (404, "Not found")
    assert c.patch(f"{QB}/G2.3", json=edit).json()["ok"]  # restored, so editable again
    c.delete(f"{QB}/G2.3")
    assert c.patch(f"{QB}/G2.3", json=edit).status_code == 404, "a removed question is restored before editing"

    # Seeding happens once: a restart does not undo admin edits.
    before = bank()
    c.portal.call(D._setup)
    assert bank() == before and tdb.questions.count_documents({"question_id": "G2.6"}) == 2

    # Removing a category deletes its own questions.
    assert tdb.questions.count_documents({"category_ids": "cat_003"}) == 1
    assert c.delete("/api/admin/categories/cat_003").json()["ok"]
    assert not tdb.questions.count_documents({"question_id": "C11"}) and "C11" not in json.dumps(bank())

    # ── Settings (admin) ─────────────────────────────────────
    ST = "/api/admin/settings"
    noadm = Browser(c)
    for method, url in [("get", ST), ("put", ST), ("post", "/api/admin/sections"), ("patch", "/api/admin/sections/G1"),
                        ("delete", "/api/admin/sections/G1"), ("post", "/api/admin/sections/G1/move"),
                        ("post", f"{QB}/G1.1/move")]:
        assert noadm.request(method, url, json={}).status_code == 401, (method, url)

    def put(values):
        return c.put(ST, json={"values": values})

    def field(key):
        return next(f for g in c.get(ST).json()["groups"] for f in g["fields"] if f["key"] == key)

    groups = c.get(ST).json()["groups"]
    assert [g["id"] for g in groups] == ["say", "facts", "voice", "limits", "models", "invite", "guard"]
    assert groups[0]["title"] == "What the interviewer says" and groups[0]["note"].startswith("Fixed sentences.")
    keys = [f["key"] for g in groups for f in g["fields"]]
    assert keys[:3] == ["say.greeting_category", "say.greeting_general", "say.more_detail"] and keys[-1] == "guard.praise"
    assert len(keys) == len(settings.FIELDS) == 49
    for g in groups:
        for f in g["fields"]:
            assert f["value"] == f["default"] and not f["custom"] and f["type"] in ("text", "long", "lines", "number"), f
            assert ("min" in f) == (f["type"] == "number") and f["label"]
            assert f.get("placeholders", True), "placeholders only where there are any"
    assert field("say.more_detail")["value"] == MORE_DETAIL and field("say.bye")["value"] == BYE
    assert {k: field("limit.follow_ups")[k] for k in ("value", "min", "max", "type")} == {"value": 2, "min": 0, "max": 5, "type": "number"}
    assert field("fact.how_long")["placeholders"] == ["{total}", "{n}"] and "placeholders" not in field("fact.why")
    assert field("voice.sorry_unclear")["value"].count("\n") == 1 and "good point" in field("guard.praise")["value"].splitlines()
    assert field("invite.body")["type"] == "long" and "{setup_link}" in field("invite.body")["value"]

    # Validation: one plain sentence naming the field, and nothing saved.
    for values, msg in [
        ({"x": 1}, "Unknown setting: x"),
        ({"say.repeat": "  "}, "“Repeat” can’t be empty"),
        ({"say.repeat": "Sure thing.", "limit.follow_ups": 9}, "“Follow-ups per question” must be between 0 and 5"),
        ({"limit.follow_ups": 1.5}, "“Follow-ups per question” must be a whole number"),
        ({"limit.follow_ups": True}, "“Follow-ups per question” must be a whole number"),
        ({"invite.body": "Hi {first_name}"}, "“Invite email body” must keep {setup_link}"),
        ({"voice.sorry_unclear": " \n \n"}, "“Didn’t understand” needs at least one line"),
        ({"say.repeat": "x" * 2001}, "“Repeat” is too long (at most 2000 characters)"),
        ({"invite.body": "{setup_link}" + "x" * 6000}, "“Invite email body” is too long (at most 6000 characters)"),
    ]:
        r = put(values)
        assert (r.status_code, r.json()["detail"]) == (400, msg), (values, r.text)
    assert not tdb.settings.count_documents({}), "all or nothing"

    # Greeting and voice lines for the sitting follow the settings.
    g4 = fresh.post("/api/me/sessions", json={"section": "G4"}).json()["session_id"]
    view = fresh.get(f"/api/sessions/{g4}").json()
    assert view["greeting"] == "Hi New. This part is about finding the product." and view["title"] == "Finding the product"
    assert view["voice"] == {
        "sorry_unclear": ["Sorry, I couldn’t quite understand that. Could you please say it again?",
                          "Sorry, I didn’t catch that. Could you repeat it?"],
        "sorry_connection": "Sorry, I lost the connection for a moment and missed that. Could you say it again?",
        "sorry_server": "Sorry, something went wrong on my side. Give me a second.",
        "give_up": "I’m having trouble connecting right now. Tap try again when you’re ready, or type your answer instead.",
        "nudge": "Take your time. Whenever you’re ready, just start talking.", "nudge_seconds": 30,
        "end_of_part": "That’s every question in this part. Have a look at what you told me, and confirm it’s right."}
    cview = fresh.get(f"/api/sessions/{fresh.post('/api/me/sessions', json={'section': 'C', 'category_id': 'cat_001'}).json()['session_id']}").json()
    assert cview["greeting"] == "Hi New. Let’s talk about Cutters."
    assert put({"say.greeting_general": " Welcome {first_name}, {title}! {x} ", "voice.nudge_seconds": "45",
                "voice.sorry_unclear": "One\n\n  Two  \nThree"}).json() == {"ok": True}
    view = fresh.get(f"/api/sessions/{g4}").json()
    assert view["greeting"] == "Welcome New, finding the product! {x}", "plain replace: a stray brace stays as typed"
    assert view["voice"]["nudge_seconds"] == 45 and view["voice"]["sorry_unclear"] == ["One", "Two", "Three"]
    assert field("voice.sorry_unclear")["value"] == "One\nTwo\nThree" and field("voice.sorry_unclear")["custom"]
    tdb.reps.insert_one({"_id": "rep_x", "name": "", "invite_token": "tok4", "created_at": None})
    nameless = Browser(c)
    assert nameless.post("/api/invite/tok4/setup", json={"email": "x@example.com", "password": "nameless pw"}).json()["ok"]
    sx = nameless.post("/api/me/sessions", json={"section": "G4"}).json()["session_id"]
    assert nameless.get(f"/api/sessions/{sx}").json()["greeting"] is None

    # Edited sentences, a limit, a fact, the never-say list and the model all apply on the next turn.
    G4 = G_TEXT["G4"]
    assert put({"say.skip_button": "Okay, moving on.", "limit.thin_words": 0, "model.interviewer": "test/model-x",
                "guard.praise": "\n splendid \n\n", "fact.how_long": "Question {n} of {total} {oops}.",
                "say.bye": "Bye for now.", "say.readback": "Here you go."}).json()["ok"]
    meta, text = chat(fresh, g4, "s1", "Skipped", action="skip")
    assert text == "Okay, moving on. " + G4[1]
    meta, text = chat(fresh, g4, "s2", "Shelf first.", said(say="Splendid, shelf first."))
    assert text == G4[2] and meta["turn_type"] == "main", "a never-say word drops the line; 0 words turns the nudge off"
    assert not calls[0]["thin"] and calls[0]["model"] == "test/model-x" and calls[0]["never_say"] == ["splendid"]
    meta, text = chat(fresh, g4, "s3", "How long is this?", said("ask_us", "Ages.", fact="how_long"))
    assert text == "Question 3 of 6 {oops}. " + G4[2]
    # A small memory keeps the newest exchanges and says older ones were left out; skips show as "(skipped)".
    t2 = tdb.turns.find_one({"client_msg_id": "s2"})
    assert put({"limit.memory_words": len(f"{t2['shown_text']} {t2['answer_text']}".split())}).json()["ok"]
    meta, text = chat(fresh, g4, "s4", "The catalogue.", said(say="Great, the catalogue.", follow_up="Which one?"))
    assert calls[0]["earlier"] == [(t2["shown_text"], "Shelf first.")] and calls[0]["left_out"]
    assert put({"limit.memory_words": settings.default("limit.memory_words")}).json()["ok"]
    assert text == "Great, the catalogue. Which one?", "words no longer on the list may be said"
    assert tdb.sessions.find_one({"_id": g4})["pending"]["model"] == "test/model-x"
    chat(fresh, g4, "s5", "The printed one.", said())
    assert tdb.turns.find_one({"client_msg_id": "s5"})["model"] == "test/model-x", "the model used is recorded"
    assert chat(fresh, g4, "s6", "Let's stop", said("stop", "See ya.")) == ({"kind": "stop"}, "Bye for now.")
    assert chat(fresh, g4, "s6", "Let's stop") == ({"kind": "stop"}, "Bye for now."), "a resend says the saved goodbye"
    for n in range(3):
        meta, text = chat(fresh, g4, f"s7{n}", "Skipped", action="skip")
    assert meta["kind"] == "readback" and text == "Here you go."
    assert c.get("/api/admin/prompt").json()["model"] == "test/model-x"

    # The invite email follows the saved subject, body and signature.
    assert put({"invite.subject": "Come talk to us", "invite.body": "Hello {first_name}: {setup_link} {signature}",
                "invite.signature": "Team X"}).json()["ok"]
    tok = tdb.reps.find_one({"_id": rid})["invite_token"]
    pv = c.get(f"/api/admin/reps/{rid}/invite?base_url=https://d.example.com").json()
    assert (pv["subject"], pv["body"]) == ("Come talk to us", f"Hello Chris: https://d.example.com/i/{tok} Team X")

    # Saving a starting value removes the override.
    starting = {k: settings.default(k) for k in tdb.settings.distinct("_id")}
    assert len(starting) == 13 and put(starting).json()["ok"]
    assert not tdb.settings.count_documents({}) and not field("say.bye")["custom"]
    assert put({"invite.body": settings.default("invite.body").strip() + "\n\n"}).json()["ok"] and not tdb.settings.count_documents({})
    assert c.get(f"/api/admin/reps/{rid}/invite?base_url=https://d.example.com").json()["subject"] == "Your Tallman discovery interview"

    # ── Sections (admin) ─────────────────────────────────────
    SE = "/api/admin/sections"

    def home_ids(who=other):
        return [x["id"] for x in who.get("/api/me").json()["sections"]]

    def next_of(section, who=other):
        sid = who.post("/api/me/sessions", json={"section": section}).json()["session_id"]
        return (who.get(f"/api/sessions/{sid}").json()["next"] or {}).get("section")

    G_IDS = [f"G{i}" for i in range(1, 11)]
    assert home_ids() == G_IDS and next_of("G9") == "G10" and next_of("G10") is None
    assert c.post(SE, json={"title": "  "}).json()["detail"] == "The title can’t be empty"
    assert c.post(SE, json={"title": "x" * 81}).status_code == 422
    assert c.post(SE, json={"title": " Extra part "}).json() == {"ok": True, "id": "G11"}
    assert [x["id"] for x in bank()["sections"]] == G_IDS + ["G11", "C"] and bank()["sections"][-2]["title"] == "Extra part"
    assert home_ids() == G_IDS and next_of("G10") is None, "an empty section is hidden from the interviewee"
    assert fresh.post("/api/me/sessions", json={"section": "G12"}).status_code == 404
    assert c.post(QB, json={"section": "G11", "text": "Anything we missed?"}).json()["id"] == "G11.1"
    assert home_ids() == G_IDS + ["G11"] and next_of("G10") == "G11"
    assert c.patch(f"{SE}/G11", json={"title": "Extra"}).json() == {"ok": True}
    assert c.patch(f"{SE}/G11", json={"title": " "}).status_code == 400 and c.patch(f"{SE}/G99", json={"title": "x"}).status_code == 404
    assert other.get("/api/me").json()["sections"][-1]["title"] == "Extra"
    assert c.post(f"{SE}/G11/move", json={"dir": "up"}).json() == {"ok": True, "moved": True}
    assert home_ids() == G_IDS[:9] + ["G11", "G10"] and next_of("G9") == "G11"
    assert [x["id"] for x in bank()["sections"]][-3:] == ["G11", "G10", "C"]
    assert c.post(f"{SE}/G1/move", json={"dir": "up"}).json()["moved"] is False
    assert c.post(f"{SE}/G10/move", json={"dir": "down"}).json()["moved"] is False
    assert c.post(f"{SE}/G99/move", json={"dir": "down"}).status_code == 404
    assert c.post(f"{SE}/G1/move", json={"dir": "sideways"}).status_code == 422
    r = c.delete(f"{SE}/G11")
    assert (r.status_code, r.json()["detail"]) == (400, "Remove its questions first")
    assert c.delete(f"{QB}/G11.1").json()["deleted"]
    assert home_ids() == G_IDS and next_of("G9") == "G10", "an emptied section is skipped in the next chain"
    assert c.delete(f"{SE}/G11").json() == {"ok": True} and c.delete(f"{SE}/G11").status_code == 404
    assert [x["id"] for x in bank()["sections"]] == G_IDS + ["C"]

    # ── Question order (admin) ───────────────────────────────
    def order_of(section):
        return [q["id"] for q in next(x for x in bank()["sections"] if x["id"] == section)["questions"]]

    assert c.post(f"{QB}/G5.2/move", json={"dir": "up"}).json() == {"ok": True, "moved": True}
    assert order_of("G5") == ["G5.2", "G5.1", "G5.3", "G5.4", "G5.5"]
    assert c.post(f"{QB}/G5.2/move", json={"dir": "up"}).json()["moved"] is False
    assert c.post(f"{QB}/G5.5/move", json={"dir": "down"}).json()["moved"] is False
    assert start(other, "G5")[1]["metadata"]["question_id"] == "G5.2", "asked in the new order"
    assert c.post(f"{QB}/G9.99/move", json={"dir": "up"}).status_code == 404
    assert c.post(f"{QB}/G2.3/move", json={"dir": "up"}).status_code == 404, "a removed question has no place to move"
    # Every version moves: G2.6 has two.
    assert c.post(f"{QB}/G2.6/move", json={"dir": "up"}).json()["moved"]
    assert len(tdb.questions.distinct("order", {"question_id": "G2.6"})) == 1 and order_of("G2")[3:5] == ["G2.6", "G2.5"]
    # Never across scopes: a category's own question stays after the shared ones.
    assert c.post(QB, json={"section": "C", "text": "Only for cutters?", "category_id": "cat_001"}).json()["id"] == "C13"
    assert c.post(f"{QB}/C13/move", json={"dir": "up"}).json()["moved"] is False
    assert c.post(f"{QB}/C12/move", json={"dir": "down"}).json()["moved"] is False
    assert c.post(f"{QB}/C1/move", json={"dir": "down"}).json()["moved"]
    assert order_of("C") == ["C2", "C1"] + [f"C{i}" for i in range(3, 11)] + ["C12", "C13"]

    # Per category: a shared question can be switched off for one category only.
    SK = "/api/admin/categories/cat_001/skip"
    assert c.put(f"{SK}/C3", json={"skip": True}).json()["ok"]
    assert c.put(f"{SK}/C3", json={"skip": True}).json()["ok"], "switching off twice is harmless"
    assert next(x for x in bank()["categories"] if x["id"] == "cat_001")["skip"] == ["C3"]
    qids = lambda cat: [q["question_id"] for q in c.portal.call(interview.section_questions, "C", cat)]
    assert "C3" not in qids("cat_001") and "C13" in qids("cat_001")
    assert "C3" in qids("cat_003") and "C13" not in qids("cat_003"), "other categories still ask it"
    assert c.put(f"{SK}/C13", json={"skip": True}).status_code == 400, "a category's own question is removed, not skipped"
    assert c.put(f"{SK}/G1.1", json={"skip": True}).status_code == 400
    assert c.put(f"{SK}/C99", json={"skip": True}).status_code == 404
    assert c.put("/api/admin/categories/nope/skip/C3", json={"skip": True}).status_code == 404
    assert c.put(f"{SK}/C3", json={"skip": False}).json()["ok"]
    assert "C3" in qids("cat_001") and next(x for x in bank()["categories"] if x["id"] == "cat_001")["skip"] == []

    # One question for several categories at once.
    assert c.post("/api/admin/categories", json={"names": ["Fifth"]}).json()["added"] == 1
    C5ID = next(x["id"] for x in bank()["categories"] if x["name"] == "Fifth")
    qb_q = lambda qid: next(q for q in next(x for x in bank()["sections"] if x["id"] == "C")["questions"] if q["id"] == qid)
    r = c.post(QB, json={"section": "C", "text": "For cutters and the fourth?", "category_ids": ["cat_004", "cat_001", "cat_001", ""]})
    assert r.json()["id"] == "C14" and sorted(qb_q("C14")["category_ids"]) == ["cat_001", "cat_004"], "repeats and blanks dropped"
    assert "C14" in qids("cat_001") and "C14" in qids("cat_004") and "C14" not in qids(C5ID)
    assert qids("cat_001")[-2:] == ["C13", "C14"], "after the shared ones, in order"
    assert c.post(QB, json={"section": "C", "text": "x", "category_ids": ["cat_001", "cat_999"]}).status_code == 400
    assert c.post(QB, json={"section": "G1", "text": "x", "category_ids": ["cat_001"]}).status_code == 400
    # Edit: change the set; leaving the categories out keeps them.
    e14 = {"text": "For cutters and the fourth?", "optional": False, "short_ok": False}
    assert c.patch(f"{QB}/C14", json={**e14, "category_ids": [C5ID, "cat_004"]}).json()["ok"]
    assert "C14" not in qids("cat_001") and "C14" in qids(C5ID)
    assert c.patch(f"{QB}/C14", json={**e14, "optional": True}).json()["ok"]
    assert sorted(qb_q("C14")["category_ids"]) == sorted([C5ID, "cat_004"]) and qb_q("C14")["optional"]
    # A multi-category question can't be skipped, only taken out of categories.
    assert c.put(f"{SK}/C14", json={"skip": True}).status_code == 400
    # Moving with a category moves among what that category asks.
    assert c.patch(f"{QB}/C13", json={**e14, "text": "Only for cutters?", "category_ids": ["cat_001", C5ID]}).json()["ok"]
    assert qids(C5ID)[-2:] == ["C13", "C14"]
    assert c.post(f"{QB}/C14/move", json={"dir": "up", "category_id": C5ID}).json()["moved"]
    assert qids(C5ID)[-2:] == ["C14", "C13"] and qids("cat_001")[-1] == "C13"
    assert c.post(f"{QB}/C14/move", json={"dir": "up", "category_id": C5ID}).json()["moved"] is False
    # Home progress counts the same questions the interviewer asks (skips and chosen categories included).
    assert c.put(f"{SK}/C3", json={"skip": True}).json()["ok"]
    home = {x["id"]: x["status"]["total"] for x in other.get("/api/me").json()["categories"]}
    assert home["cat_001"] == len(qids("cat_001")) and home[C5ID] == len(qids(C5ID)), home
    assert c.put(f"{SK}/C3", json={"skip": False}).json()["ok"]
    # Removing a category takes it out of shared questions; a question only it had goes.
    assert c.delete("/api/admin/categories/cat_004").json()["ok"]
    assert sorted(qb_q("C14")["category_ids"]) == [C5ID]

    # ── Summaries: one per person per category, and questions answered from them ──
    writes: list[dict] = []

    async def fake_write(system, user, *, model, max_tokens=6000, purpose="write"):
        writes.append({"system": system, "user": user, "model": model, "purpose": purpose})
        if "BOOM" in user:
            raise RuntimeError("model down")
        if "carabiner" in user.lower():
            return ("Category: Sample category › Hand cutters\nProduct type: none\nWords: carabiner | not in the question"
                    "\nIt points there.\n\nWhy: because.")
        return f"summary {len(writes)}"

    ai.write = fake_write
    # Two Keywords lines (the keywords question's answer, then the closing list) become one, each term once.
    assert admin.one_keywords_line("A: x\nKeywords: anchor, drive tools\n\nKeywords: anchor, down guy") == \
        "A: x\n\nKeywords: anchor, drive tools, down guy"
    assert admin.one_keywords_line("A: x\n\nKeywords: a, b") == "A: x\n\nKeywords: a, b"
    assert c.post("/api/admin/categories", json={"names": ["Hot sticks"]}).json()["added"] == 1
    hs = next(x["id"] for x in c.get("/api/admin/overview").json()["categories"] if x["name"] == "Hot sticks")
    tdb.reps.insert_one({"_id": "rep_s", "name": "Sam Summary", "role": None, "invite_token": "tok_s",
                         "created_at": None, "last_active_at": None})

    def said_in(rep, n, text, status="answered", kind="main", q="What do customers call it?"):
        tdb.turns.insert_one({**base, "_id": f"t_{rep}_{n}", "client_msg_id": f"m_{rep}_{n}", "rep_id": rep,
                              "session_id": f"s_{rep}_{hs}", "category_id": hs, "question_text": q, "answer_text": text,
                              "answer_status": status, "turn_type": kind, "answered_at": datetime(2026, 12, 1, n, tzinfo=UTC)})

    said_in("rep_o", 1, "Hot sticks, or shotguns.")
    said_in("rep_o", 2, "What do you mean?", "aside", "aside")
    said_in("rep_o", 3, "", "skipped", q="What quick keywords point you to it?")
    said_in("rep_s", 4, "Linemen say hot stick.")
    SM = f"/api/admin/summaries/{hs}"
    view = c.get(SM).json()
    assert view["name"] == "Hot sticks" and [(p["name"], p["answers"], p["summary"]) for p in view["people"]] == [
        ("Other Person", 2, None), ("Sam Summary", 1, None)], "side remarks don't count"
    assert c.post(SM, json={}).json() == {"written": 2, "failed": 0}
    mine = next(w for w in writes if "shotguns" in w["user"])
    assert mine["system"] == ai.SUMMARY and mine["model"] == settings.default("model.summary") and mine["purpose"] == "summary"
    assert mine["user"] == ("Product category: Hot sticks\n\nInterviewer: What do customers call it?\nTeam member: Hot sticks, or "
                            "shotguns.\n\nInterviewer: What quick keywords point you to it?\nTeam member: (skipped)"), mine["user"]
    view = c.get(SM).json()
    assert all(p["summary"] and not p["summary"]["stale"] for p in view["people"])
    assert c.post(SM, json={}).json() == {"written": 0, "failed": 0}, "nothing new to summarize"
    said_in("rep_s", 5, "Also extendo sticks.")
    assert [p["summary"]["stale"] for p in c.get(SM).json()["people"]] == [False, True], "answered more since"
    assert c.post(SM, json={}).json() == {"written": 1, "failed": 0}
    assert c.post(SM, json={"redo": True}).json() == {"written": 2, "failed": 0}
    said_in("rep_o", 6, "BOOM")
    kept = tdb.summaries.find_one({"rep_id": "rep_o", "category_id": hs})["text"]
    assert c.post(SM, json={}).json() == {"written": 0, "failed": 1}
    assert tdb.summaries.find_one({"rep_id": "rep_o", "category_id": hs})["text"] == kept, "a failure keeps the old one"
    assert c.get("/api/admin/summaries/cat_nope").status_code == 404 and c.post("/api/admin/summaries/cat_nope", json={}).status_code == 404

    # Asking: answered from the summaries (with whose they are) and from the stories, each with the whole catalog.
    r = c.post("/api/admin/ask", json={"question": "  What do linemen call it?  ", "category_id": hs}).json()
    assert r == {"summaries": {"category": None, "product_type": None, "words": [], "text": f"summary {len(writes)}"},
                 "stories": None}, "no story written yet"
    assert writes[-1]["system"] == ai.ASK and writes[-1]["purpose"] == "ask"
    assert "Category: Hot sticks\nProduct types: (none listed)\nSummary by Other Person:\nsummary" in writes[-1]["user"]
    assert "\nSummary by Sam Summary:\nsummary" in writes[-1]["user"]
    assert "Category: Cutters\nProduct types: Hand cutters, Ratchet cutters" in writes[-1]["user"], "every category's name and types"
    assert writes[-1]["user"].endswith("\n\n---\n\nQuestion: What do linemen call it?")
    assert c.post("/api/admin/ask", json={"question": "Which category?"}).json()["summaries"]
    assert c.post("/api/admin/ask", json={"question": "x", "category_id": "cat_001"}).status_code == 400, "none written there"
    assert c.post("/api/admin/ask", json={"question": "BOOM"}).status_code == 502
    # Where it points comes back as fields: a subcategory named in full gives the product type; only words really in
    # the question are kept, to be marked there.
    r = c.post("/api/admin/ask", json={"question": "The gate on my Carabiner sticks"}).json()["summaries"]
    assert r == {"category": "Sample category", "product_type": "Hand cutters", "words": ["carabiner"],
                 "text": "It points there.\n\nWhy: because."}, r
    au = tdb.audit.find_one({"action": "admin_ask"}, sort=[("at", -1)])
    assert au["body"] == {"question": "The gate on my Carabiner sticks"} and au["actor"] == {"type": "admin"}
    assert au["detail"] == {"summaries": {"category": "Sample category", "product_type": "Hand cutters"}}, au
    assert tdb.audit.find_one({"action": "admin_ask", "body.question": "BOOM"})["status"] == 502
    for method, url in [("get", SM), ("post", SM), ("post", "/api/admin/ask")]:
        assert noadm.request(method, url, json={"question": "x"}).status_code == 401, (method, url)

    # The summary and answer prompts are prompt-master entries of their own.
    sp = c.get(f"{PR}?name=summary").json()
    assert (sp["text"], sp["version"], sp["turn_example"], sp["model"]) == (ai.SUMMARY, 1, "", settings.default("model.summary"))
    assert c.put(f"{PR}?name=summary", json={"text": "Summarize briefly."}).json() == {"ok": True, "custom": True, "version": 2}
    assert c.post(SM, json={"redo": True}).json() == {"written": 1, "failed": 1} and writes[-1]["system"] == "Summarize briefly."
    assert tdb.summaries.find_one({"rep_id": "rep_s"})["prompt_version"] == 2
    assert c.get(f"{PR}?name=nope").status_code == 422

    # The category story: everyone's answers (numbered, never named) plus the category's research notes.
    STY, RS = f"/api/admin/stories/{hs}", f"/api/admin/categories/{hs}/research"
    assert (c.get(SM).json()["story"], c.get(SM).json()["research"]) == (None, "")
    assert c.put(RS, json={"text": "  Hot sticks are insulated poles.  "}).json()["ok"]
    assert tdb.categories.find_one({"_id": hs})["research"] == "Hot sticks are insulated poles."
    assert c.put("/api/admin/categories/cat_nope/research", json={"text": "x"}).status_code == 404
    assert c.post(STY).status_code == 502 and not tdb.stories.count_documents({}), "a failure saves nothing"
    tdb.turns.delete_one({"answer_text": "BOOM"})
    assert c.post(STY).json()["ok"]
    w = writes[-1]
    assert w["system"] == ai.STORY and w["model"] == settings.default("model.summary")
    assert w["user"].startswith("Category: Hot sticks\nProduct types: (none listed)\n\nInterview answers:\nTeam member 1:\n"
                                "Interviewer: What do customers call it?\nTeam member: Hot sticks, or shotguns."), w["user"]
    assert "Team member 2:\nInterviewer: What do customers call it?\nTeam member: Linemen say hot stick." in w["user"]
    assert "Sam" not in w["user"] and "Other Person" not in w["user"] and "What do you mean?" not in w["user"]
    assert "Research notes:\nHot sticks are insulated poles.\n\nTallman's other categories." in w["user"]
    assert "\n- Hot sticks:" not in w["user"], "only the other categories"
    others = [x for x in tdb.categories.find({"_id": {"$ne": hs}, "parent_id": None}).sort("_id", 1)]
    subs = lambda x: [y["name"] for y in tdb.categories.find({"parent_id": x["_id"]}).sort("order", 1)]  # noqa: E731
    assert others and w["user"].endswith("\n".join(
        f"- {x['name']}: {', '.join(subs(x)) or '(no product types listed)'}" for x in others)), w["user"][-400:]
    st = c.get(SM).json()["story"]
    assert st["text"] == f"summary {len(writes)}" and not st["stale"] and tdb.stories.find_one()["prompt_version"] == 1
    assert c.put(RS, json={"text": "Changed."}).json()["ok"] and c.get(SM).json()["story"]["stale"], "new research"
    assert c.post(STY).json()["ok"] and not c.get(SM).json()["story"]["stale"]
    said_in("rep_s", 7, "Some say grab-all.")
    assert c.get(SM).json()["story"]["stale"], "someone answered more"
    assert c.post(STY).json()["ok"]
    r = c.post("/api/admin/ask", json={"question": "Which category is a grab-all?"}).json()
    assert r["summaries"] and r["stories"] and {w["system"] for w in writes[-2:]} == {ai.ASK}
    assert any("Hot sticks are insulated" not in w["user"] and "Category story:\nsummary" in w["user"] for w in writes[-2:])
    assert any("Summary by Sam Summary:" in w["user"] and "Category story:" not in w["user"] for w in writes[-2:])
    assert c.post("/api/admin/categories", json={"names": ["Nothing yet"]}).json()["added"] == 1
    empty = next(x["id"] for x in c.get("/api/admin/overview").json()["categories"] if x["name"] == "Nothing yet")
    assert c.post(f"/api/admin/stories/{empty}").status_code == 400 and c.post("/api/admin/stories/cat_nope").status_code == 404
    sp = c.get(f"{PR}?name=story").json()
    assert (sp["text"], sp["version"], sp["model"]) == (ai.STORY, 1, settings.default("model.summary"))
    for method, url in [("post", STY), ("put", RS)]:
        assert noadm.request(method, url, json={"text": "x"}).status_code == 401, (method, url)
    # Admins can correct a summary and the story by hand; writing again replaces the edit.
    assert c.put(f"/api/admin/summaries/{hs}/rep_o", json={"text": "  Corrected by hand.  "}).json()["ok"]
    mine = next(p for p in c.get(SM).json()["people"] if p["rep_id"] == "rep_o")["summary"]
    assert mine["text"] == "Corrected by hand." and mine["edited_at"]
    assert c.put(f"/api/admin/summaries/{hs}/rep_nobody", json={"text": "x"}).status_code == 404
    assert c.put(f"/api/admin/summaries/{hs}/rep_o", json={"text": "   "}).status_code == 400
    assert c.put(f"/api/admin/summaries/{hs}/rep_o", json={"text": ""}).status_code == 422
    assert c.put(STY, json={"text": "Story fixed."}).json()["ok"]
    st = c.get(SM).json()["story"]
    assert st["text"] == "Story fixed." and st["edited_at"]
    assert c.put("/api/admin/stories/cat_nope", json={"text": "x"}).status_code == 404
    assert c.post(STY).json()["ok"] and c.get(SM).json()["story"]["edited_at"] is None, "written again: the edit is gone"
    for method, url in [("put", f"/api/admin/summaries/{hs}/rep_o"), ("put", STY)]:
        assert noadm.request(method, url, json={"text": "x"}).status_code == 401, (method, url)

    # A read-back correction goes into the summary and the story only once an admin ticks it.
    tdb.sessions.insert_one({"_id": f"s_rep_s_{hs}", "rep_id": "rep_s", "part": "B", "category_id": hs, "section": "C",
                             "status": "complete", "revisit": False, "pending": None, "started_at": datetime.now(UTC)})
    for cid, edit in [("conf_hs", "Also called a switch stick."), ("conf_hs_none", None)]:
        tdb.confirmations.insert_one({"_id": cid, "session_id": f"s_rep_s_{hs}", "rep_id": "rep_s", "section": "C",
                                      "category_id": hs, "rep_edit": edit, "confirmed_at": datetime.now(UTC)})
    CF = "/api/admin/confirmations/conf_hs"

    def sam():
        return next(p for p in c.get(SM).json()["people"] if p["rep_id"] == "rep_s")["summary"]

    def ticked():
        sess = next(x for x in c.get("/api/admin/reps/rep_s").json()["sessions"] if x["id"] == f"s_rep_s_{hs}")
        return {x["id"]: x["in_summary"] for x in sess["confirmations"]}

    assert c.post(SM, json={"redo": True}).json()["written"] == 2 and c.post(STY).json()["ok"]
    assert not any("switch stick" in w["user"] for w in writes), "not ticked: left out"
    assert ticked() == {"conf_hs": False, "conf_hs_none": False} and not sam()["stale"]
    assert c.put(CF, json={"in_summary": True}).json()["ok"] and ticked()["conf_hs"] is True
    assert sam()["stale"] and c.get(SM).json()["story"]["stale"], "a new tick makes both out of date"
    assert c.post(SM, json={}).json() == {"written": 1, "failed": 0}, "only Sam's"
    assert writes[-1]["user"].endswith("Team member: Some say grab-all.\n\nInterviewer: Here are your answers read back "
                                       "to you. Anything to correct or add?\nTeam member: Also called a switch stick."), writes[-1]["user"]
    assert not sam()["stale"]
    assert c.post(STY).json()["ok"] and "Team member: Also called a switch stick." in writes[-1]["user"]
    assert not c.get(SM).json()["story"]["stale"]
    assert c.put(CF, json={"in_summary": False}).json()["ok"] and sam()["stale"], "unticked: out of date again"
    assert c.post(SM, json={}).json()["written"] == 1 and "switch stick" not in writes[-1]["user"]
    assert c.put("/api/admin/confirmations/conf_hs_none", json={"in_summary": True}).status_code == 404, "nothing typed"
    assert c.put("/api/admin/confirmations/conf_nope", json={"in_summary": True}).status_code == 404
    assert c.put(CF, json={}).status_code == 422
    assert noadm.request("put", CF, json={"in_summary": True}).status_code == 401

    # Removing a person takes their summaries, and the story that holds their words.
    assert c.delete("/api/admin/reps/rep_s").json()["ok"] and not tdb.summaries.count_documents({"rep_id": "rep_s"})
    assert not tdb.stories.count_documents({})

    # Transcripts carry each recording's length (browser WebM files don't say it) and each sitting's category.
    from gridfs import GridFSBucket as _Bucket
    rec = _Bucket(tdb, bucket_name="audio").upload_from_stream("v.webm", b"x", metadata={"rep_id": "rep_o", "duration_ms": 196809})
    tdb.sessions.insert_one({"_id": "sess_len", "rep_id": "rep_o", "part": "B", "category_id": "cat_001", "section": "C",
                             "status": "in_progress", "revisit": False, "pending": None, "started_at": datetime.now(UTC)})
    tdb.turns.insert_one({**base, "_id": "turn_len", "client_msg_id": "m_len", "rep_id": "rep_o", "session_id": "sess_len",
                          "category_id": "cat_001", "audio_ids": [str(rec), "not-an-id"], "input_mode": "voice"})
    sess = next(x for x in c.get("/api/admin/reps/rep_o").json()["sessions"] if x["id"] == "sess_len")
    assert sess["category_id"] == "cat_001" and sess["turns"][0]["audio_ms"] == [196809, None], sess["turns"][0]
    assert all("audio_ms" in t for x in c.get("/api/admin/reps/rep_o").json()["sessions"] for t in x["turns"])

    # Subcategories: a person opens a category and picks the whole category or any subcategory; each is its own
    # interview with its own summaries and story. Answers list a subcategory for the admin.
    CA = "/api/admin/categories"
    assert c.post(CA, json={"names": ["Cover Up"]}).json()["added"] == 1
    tree = c.get(CA).json()
    assert next(x for x in tree if x["id"] == "cat_001")["subcategories"] == [
        {"id": f"sub_000{i}", "name": n, "interview": False, "key_attributes": "", "notes": "", "answers": 0, "people": 0}
        for i, n in [(1, "Hand cutters"), (2, "Ratchet cutters")]]
    cu = next(x["id"] for x in tree if x["name"] == "Cover Up")
    names = ["Rubber Line Hose", "rubber line hose", " ", "Insulator Hoods"]
    assert c.post(f"{CA}/{cu}/subcategories", json={"names": names}).json() == {"added": 2}
    assert c.post(f"{CA}/{cu}/subcategories", json={"names": ["Insulator hoods"]}).json() == {"added": 0}
    assert c.post(f"{CA}/sub_0001/subcategories", json={"names": ["x"]}).status_code == 404, "one level only"
    assert c.post(f"{CA}/nope/subcategories", json={"names": ["x"]}).status_code == 404
    hose, hoods = [x["id"] for x in next(x for x in c.get(CA).json() if x["id"] == cu)["subcategories"]]
    assert (hose, hoods) == ("sub_0003", "sub_0004")

    def row(cid):
        return next(x for x in other.get("/api/me").json()["categories"] if x["id"] == cid)

    cover = row(cu)
    assert [(x["id"], x["name"], x["status"]["state"]) for x in cover["subcategories"]] == [
        (hose, "Rubber Line Hose", "not_started"), (hoods, "Insulator Hoods", "not_started")]
    assert cover["status"]["state"] == cover["state"] == "not_started", cover
    SUB = f"/api/admin/subcategories/{hose}"
    assert c.put(SUB, json={"interview": True, "key_attributes": " 1. class\n2. length ", "notes": "By hand."}).json()["ok"]
    assert tdb.categories.find_one({"_id": hose})["key_attributes"] == "1. class\n2. length"
    assert [x["id"] for x in row(cu)["subcategories"]] == [hose, hoods], "the sheet's Y hides nothing"
    assert c.put(f"/api/admin/subcategories/{cu}", json={"interview": True, "key_attributes": "", "notes": ""}).status_code == 404
    assert c.put(SUB, json={"interview": True}).status_code == 422
    assert noadm.request("put", SUB, json={"interview": True, "key_attributes": "", "notes": ""}).status_code == 401
    assert noadm.get(CA).status_code == 401

    sub_sid = other.post("/api/me/sessions", json={"section": "C", "category_id": hose}).json()["session_id"]
    v = other.get(f"/api/sessions/{sub_sid}").json()
    assert (v["title"], v["parent"], v["subcategories"]) == ("Rubber Line Hose", "Cover Up", []), v
    assert v["greeting"].endswith("Let’s talk about Rubber Line Hose in Cover Up."), "named with the category it sits in"
    # The list beside the chat: every main question of the part, worded as asked, key attributes included.
    assert [q["id"] for q in v["questions"]][-2:] == [interview.attribute_id("class"), interview.attribute_id("length")]
    assert all("{category}" not in q["text"] for q in v["questions"]) and "Rubber Line Hose" in v["questions"][-1]["text"]
    assert [q.get("attribute") for q in v["questions"]][-3:] == [None, "class", "length"], "key attributes are named"
    assert v["messages"][-1]["metadata"]["question"] == v["questions"][0]["text"], "the question alone, without any reflection"
    # Catalog capitals are read as names, here and in the interviewer's questions.
    for raw, shown in [("FULL BODY HARNESS", "Full Body Harness"), ("BUCKET ESCAPE & RESCUE", "Bucket Escape & Rescue"),
                       ("CU/AL CONNECTORS", "CU/AL Connectors"), ("HOT-LINE CLAMPS AND TAPS", "Hot-Line Clamps and Taps"),
                       ("Fall Protection", "Fall Protection"), ("LED LIGHTS FOR THE TRUCK", "LED Lights for the Truck")]:
        assert interview.pretty(raw) == shown, (raw, interview.pretty(raw))
    chat(other, sub_sid, "sub1", rich, said())
    assert calls[0]["category"] == {"name": "Cover Up › Rubber Line Hose"}, "the interviewer knows both names"
    cover = row(cu)
    assert (cover["subcategories"][0]["status"]["state"], cover["status"]["state"], cover["state"]) == (
        "in_progress", "not_started", "in_progress"), "the row is started once any part of it is"
    assert other.get("/api/me").json()["resume"]["title"] == "Cover Up › Rubber Line Hose"

    # Its key attributes from the sheet: one question each, after the category questions, before "anything else?".
    K1, K2 = interview.attribute_id("class"), interview.attribute_id("length")
    assert interview.key_attributes({"key_attributes": " 1. class\n2) length\n- Class \n\n• LENGTH"}) == ["class", "length"]
    total = row(cu)["subcategories"][0]["status"]["total"]
    asked = []
    for n in range(total - 1):
        meta, _ = chat(other, sub_sid, f"subk{n}", "Skipped", action="skip")
        asked.append(meta.get("question_id"))
    assert asked[-3:] == [K1, K2, "C+1"], asked
    ask_k1 = settings.default("say.key_attribute").replace("{category}", "Rubber Line Hose").replace("{attribute}", "class")
    assert tdb.turns.find_one({"session_id": sub_sid, "question_id": K1})["question_text"] == ask_k1
    meta, _ = chat(other, sub_sid, "subk_end", "Skipped", action="skip")
    assert meta["kind"] == "readback" and [x["question_id"] for x in meta["readback"]][-2:] == [K1, K2]
    st = row(cu)["subcategories"][0]["status"]
    assert st["done"] == st["total"] == total, st
    # Moving an attribute keeps its answer; rewording it makes a new question to ask.
    kv = lambda k: {"interview": True, "key_attributes": k, "notes": "By hand."}  # noqa: E731
    assert c.put(SUB, json=kv("1. length\n2. class")).json()["ok"] and row(cu)["subcategories"][0]["status"]["done"] == total
    assert c.put(SUB, json=kv("1. class rating\n2. length")).json()["ok"]
    assert row(cu)["subcategories"][0]["status"]["done"] == total - 1
    assert c.put(SUB, json=kv("1. class\n2. length")).json()["ok"]
    names = {x["id"]: x["name"] for x in c.get(f"/api/admin/stats?scope={hose}").json()["parts"]}
    assert (names[K1], names["C+1"]) == ("Key attribute: class", "Anything else (1)"), names
    over = {x["id"]: x for x in c.get("/api/admin/overview").json()["categories"]}
    assert (over[hose]["name"], over[hose]["parent_id"], over[hose]["answers"]) == ("Cover Up › Rubber Line Hose", cu, 1)
    assert cu in over and hoods not in over and over["cat_001"]["parent_id"] is None, "subcategories once answered"
    assert c.get(f"/api/admin/summaries/{hose}").json()["name"] == "Cover Up › Rubber Line Hose"
    r_sub = next(r for r in c.get("/api/admin/export?format=json").json() if r["category_id"] == hose)
    assert r_sub["category"] == "Cover Up › Rubber Line Hose"

    # Its story sees the key attributes and notes; every category is listed with its subcategories.
    assert c.post(f"/api/admin/stories/{hose}").json()["ok"]
    w = writes[-1]["user"]
    assert w.startswith("Category: Cover Up › Rubber Line Hose\nProduct types: (none listed)\nKey attributes, in the "
                        "order they are asked: 1. class\n2. length\nNotes: By hand.\n\nInterview answers:\n"), w
    assert "\n- Cover Up: Rubber Line Hose, Insulator Hoods" in w and "\n- Cutters: Hand cutters, Ratchet cutters" in w
    assert c.post("/api/admin/ask", json={"question": "Which hose?"}).json()["stories"]
    assert any("Category: Cover Up\nProduct types: Rubber Line Hose, Insulator Hoods\n\n---\n\n"
               "Category: Cover Up › Rubber Line Hose\nCategory story:" in x["user"] for x in writes[-2:])

    # A subcategory's name clashes only with its siblings.
    assert c.patch(f"{CA}/{hoods}", json={"name": "RUBBER LINE HOSE"}).status_code == 409
    assert c.patch(f"{CA}/{hoods}", json={"name": "Cutters"}).json()["ok"], "a category's name is fine here"


    # A subcategory with answers is removed on its own first (its own confirmation); then the category takes the rest.
    sub = next(x for x in c.get(CA).json() if x["id"] == cu)["subcategories"][0]
    assert (sub["id"], sub["answers"], sub["people"]) == (hose, 1, 1), sub
    r = c.delete(f"{CA}/{cu}")
    assert r.status_code == 409 and r.json()["detail"] == "People have answered in Rubber Line Hose. Remove that subcategory first."
    n = tdb.turns.count_documents({"category_id": hose})
    assert n and c.delete(f"{CA}/{hose}").json()["deleted"]["answers"] == n
    assert not tdb.turns.count_documents({"category_id": hose}) and not tdb.stories.count_documents({"_id": hose})
    assert not tdb.sessions.count_documents({"category_id": hose}) and tdb.categories.count_documents({"parent_id": cu}) == 1
    assert c.delete(f"{CA}/{cu}").json()["ok"]
    assert not tdb.categories.count_documents({"$or": [{"_id": cu}, {"parent_id": cu}]})

    # ── More words for an answer already sent ──
    tdb.reps.insert_one({"_id": "rep_add", "name": "Ada Adder", "role": None, "invite_token": "tok_add",
                         "created_at": None, "last_active_at": None})
    ada = Browser(c)
    assert ada.post("/api/invite/tok_add/setup", json={"email": "ada@example.com", "password": "long enough pw"}).json()["ok"]
    asid = ada.post("/api/me/sessions", json={"section": "G1"}).json()["session_id"]
    ADD = f"/api/sessions/{asid}/add"

    def add(mid, text, **k):
        return ada.post(ADD, json={"id": mid, "text": text, "input_mode": "typed", **k})

    assert add("a0", "Too early.").status_code == 409, "nothing answered yet"
    assert chat(ada, asid, "am1", "Inside sales.", said(follow_up="What does that role involve?"))[1] == \
        "What does that role involve?"
    # The interviewer reads the whole answer again and puts the next question on the table again.
    script[:], calls[:] = [said(follow_up="Which customers do you help most?")], []
    r = add("a1", "I also run the counter on Fridays.", input_mode="voice", audio_ids=["aud1"],
            stt_text="I also run the counter on Fridays.")
    assert r.status_code == 200, r.text
    r = r.json()
    assert r["answer"] == "Inside sales.\n\nI also run the counter on Fridays."
    assert (r["message"]["parts"][0]["text"], r["message"]["metadata"]["turn_type"]) == (
        "Which customers do you help most?", "follow_up")
    assert not script and calls[0]["latest"] == r["answer"] and calls[0]["question"] == "What is your name and role at Tallman?"
    t = tdb.turns.find_one({"client_msg_id": "am1"})
    assert (t["first_text"], t["answer_word_count"], t["input_mode"], t["audio_ids"], t["stt_text"]) == (
        "Inside sales.", 9, "mixed", ["aud1"], "I also run the counter on Fridays."), t
    assert [(x["id"], x["text"], x["input_mode"]) for x in t["additions"]] == [
        ("a1", "I also run the counter on Fridays.", "voice")]
    # A retry is saved once and asks the model nothing.
    script[:], calls[:] = [], []
    assert add("a1", "I also run the counter on Fridays.").json()["answer"] == r["answer"] and not calls
    # After a reload the sitting shows the whole answer and the new question.
    msgs = ada.get(f"/api/sessions/{asid}").json()["messages"]
    assert msgs[1]["parts"][0]["text"] == r["answer"] and msgs[-1]["parts"][0]["text"] == "Which customers do you help most?"
    # The model failing, or not reading it as an answer, keeps the waiting question; the words are saved either way.
    for n, step in [(2, RuntimeError("model down")), (3, said("clarify", "Sure."))]:
        script[:], calls[:] = [step], []
        assert add(f"a{n}", f"Note {n}.").json()["message"]["parts"][0]["text"] == "Which customers do you help most?"
    t = tdb.turns.find_one({"client_msg_id": "am1"})
    assert t["first_text"] == "Inside sales." and t["answer_text"].endswith("Note 2.\n\nNote 3.") and len(t["additions"]) == 3
    assert t["answer_status"] == "answered"
    assert other.post(ADD, json={"id": "x", "text": "Not mine."}).status_code == 404, "only their own sitting"
    assert add("a4", "   ").status_code == 400
    chat(ada, asid, "am2", "Skipped", action="skip")
    assert add("a5", "More.").status_code == 409, "a skip has no words to add to"

    # ── Audit log: every change, who made it, the result; never a password or key ──
    au = list(tdb.audit.find({"path": ADD}).sort("at", 1))
    assert [x["status"] for x in au] == [409, 200, 200, 200, 200, 404, 400, 409], [x["status"] for x in au]
    assert au[1]["action"] == "add_more" and au[1]["actor"] == {"type": "rep", "id": "rep_add"} and au[1]["body"] is None
    assert au[1]["detail"]["turn_id"] == t["_id"] and au[1]["detail"]["words_added"] == 7
    assert au[1]["detail"]["replaced_question"] == "What does that role involve?"
    assert tdb.audit.find_one({"action": "admin_login", "status": 401})["body"] == {"key": "(hidden)"}
    assert tdb.audit.find_one({"action": "setup", "status": 200, "actor.id": "rep_t"})["body"]["password"] == "(hidden)"
    assert "long enough" not in str(list(tdb.audit.find())) and "selftest-key" not in str(list(tdb.audit.find()))
    answered = tdb.audit.find_one({"action": "chat", "detail.session_id": asid})
    assert answered["body"] is None and answered["detail"]["question_id"] == "G1.1" and answered["detail"]["words"] == 2
    assert tdb.audit.find_one({"action": "admin_remove_category", "status": 200})["detail"]["name"]
    assert not tdb.audit.find_one({"method": "GET", "path": {"$ne": "/api/admin/export"}}), "reading changes nothing"
    assert tdb.audit.find_one({"path": "/api/admin/export"})["query"].startswith("format=")

    # ── AI usage: one record per call, failed ones too ──
    async def metered():
        async with ai._metered("ask", "m-ok") as read:
            read(httpx.Response(200, json={"id": "gen-1", "usage": {"prompt_tokens": 10, "completion_tokens": 5, "cost": 0.002}}))
        with contextlib.suppress(RuntimeError):
            async with ai._metered("voice", "m-down", chars=4) as read:
                read(httpx.Response(500, text="down"))
                raise RuntimeError("OpenRouter 500: down")

    tdb.usage.delete_many({})
    c.portal.call(metered)
    ok, bad = tdb.usage.find_one({"purpose": "ask"}), tdb.usage.find_one({"purpose": "voice"})
    assert (ok["model"], ok["tokens_in"], ok["tokens_out"], ok["cost"], ok["generation_id"], ok["status"]) == (
        "m-ok", 10, 5, 0.002, "gen-1", 200) and "error" not in ok
    assert (bad["status"], bad["chars"], bad["error"], bad["cost"]) == (500, 4, "RuntimeError: OpenRouter 500: down", None)
    a = c.get("/api/admin/activity?days=7").json()
    use = {u["purpose"]: u for u in a["usage"]}
    assert (use["ask"]["calls"], use["ask"]["cost"], use["ask"]["priced"], use["voice"]["failed"]) == (1, 0.002, 1, 1), use
    assert a["changes"] >= a["changes_failed"] > 0 and noadm.get("/api/admin/activity").status_code == 401
    # The logs a page at a time, filtered.
    lg = c.get("/api/admin/logs/ai?days=7&result=failed").json()
    assert lg["total"] == 1 and lg["items"][0]["purpose"] == "voice" and lg["items"][0]["who"] == "Not signed in"
    assert {w["id"] for w in lg["who"]} == {"anon"} and {k["id"] for k in lg["what"]} == {"ask", "voice"}
    assert c.get("/api/admin/logs/ai?days=7&result=ok").json()["items"][0]["purpose"] == "ask"
    ch = c.get("/api/admin/logs/changes?days=7&what=add_more").json()
    assert ch["total"] >= 1 and all(x["action"] == "add_more" for x in ch["items"])
    assert any(x["who"] == "Ada Adder" for x in ch["items"]) and all("actor" not in x for x in ch["items"])
    ada = next(x["who_id"] for x in ch["items"] if x["who"] == "Ada Adder")
    assert all(x["who_id"] == ada for x in c.get(f"/api/admin/logs/changes?days=7&who={ada}").json()["items"])
    allc = c.get("/api/admin/logs/changes?days=7").json()
    assert allc["total"] == a["changes"] and len(allc["items"]) == min(25, allc["total"]) and allc["size"] == 25
    last = -(-allc["total"] // 25)
    assert c.get(f"/api/admin/logs/changes?days=7&page={last + 5}").json()["page"] == last, "past the end: last page"
    bad = c.get("/api/admin/logs/changes?days=7&result=failed").json()
    assert bad["total"] == a["changes_failed"] and all(x["status"] >= 400 for x in bad["items"])
    assert c.get("/api/admin/logs/changes?days=7&q=no-such-thing.*").json()["total"] == 0, "search is plain text"
    assert c.get("/api/admin/logs/other").status_code == 422 and noadm.get("/api/admin/logs/ai").status_code == 401

    # ── Azure Foundry: once set up, text calls go there, with its deployment and the Claude request shape ──
    import httpx2
    from anthropic import AsyncAnthropicFoundry

    assert ai.foundry_model() is None, "not set up: text stays on OpenRouter"
    sent = []

    def foundry(req: httpx2.Request) -> httpx2.Response:
        body = json.loads(req.content)
        sent.append((req.url.path, req.headers.get("api-key") or req.headers.get("x-api-key"), body))
        if body["messages"][0]["content"] == "refuse":
            return httpx2.Response(200, json={"id": "msg_r", "type": "message", "role": "assistant", "model": body["model"],
                                              "content": [], "stop_reason": "refusal", "stop_sequence": None,
                                              "usage": {"input_tokens": 5, "output_tokens": 0}})
        text = (json.dumps({"kind": "answer", "say": "Got it.", "follow_up": "Which cutter? And why?", "fact": "none"})
                if "format" in body.get("output_config", {}) else "A summary.")
        return httpx2.Response(200, json={"id": "msg_1", "type": "message", "role": "assistant", "model": body["model"],
                                          "content": [{"type": "text", "text": text}], "stop_reason": "end_turn",
                                          "stop_sequence": None, "usage": {"input_tokens": 1000, "output_tokens": 100}})

    os.environ |= {"AZURE_FOUNDRY_API_KEY": "test-key", "AZURE_FOUNDRY_MODEL": "claude-haiku-5-5",
                   "AZURE_FOUNDRY_PROJECT_ENDPOINT": "https://res.services.ai.azure.com/api/projects/proj"}
    ai._foundry = None
    built = ai._foundry_client()
    assert str(built.base_url) == "https://res.services.ai.azure.com/anthropic/", built.base_url
    ai._foundry = AsyncAnthropicFoundry(api_key="test-key", base_url=str(built.base_url),
                                        http_client=httpx2.AsyncClient(transport=httpx2.MockTransport(foundry)))
    tdb.usage.delete_many({})

    async def via_foundry():
        turn = await REAL_CONVERSE("Q?", "Q?", [], "Mostly cutters.", None, False, 1, model="anthropic/x", never_say=[])
        text = await REAL_WRITE("system", "user", model="anthropic/y", purpose="summary")
        with contextlib.suppress(RuntimeError):
            await REAL_WRITE("system", "refuse", model="anthropic/y", purpose="ask")
            raise AssertionError("a refusal must not pass as text")
        return turn, text

    try:
        turn_out, text_out = c.portal.call(via_foundry)
    finally:
        for k in ("AZURE_FOUNDRY_API_KEY", "AZURE_FOUNDRY_MODEL", "AZURE_FOUNDRY_PROJECT_ENDPOINT"):
            os.environ.pop(k, None)
        ai._foundry = None
    assert turn_out == {"kind": "answer", "say": "Got it.", "follow_up": "Which cutter?", "fact": "none"}, "still checked"
    assert text_out == "A summary."
    path, key, body = sent[0]
    assert (path, key, body["model"], body["max_tokens"]) == ("/anthropic/v1/messages", "test-key", "claude-haiku-5-5", 500)
    assert "temperature" not in body and body["thinking"] == {"type": "disabled"}, "Haiku 5.5 takes neither"
    assert body["output_config"]["format"] == {"type": "json_schema", "schema": ai.CONVERSE_SCHEMA}
    assert sent[1][2]["output_config"] == {"effort": "low"} and sent[1][2]["system"] == "system"
    use = {u["purpose"]: u for u in tdb.usage.find()}
    assert (use["summary"]["model"], use["summary"]["tokens_in"], use["summary"]["tokens_out"]) == ("claude-haiku-5-5", 1000, 100)
    assert use["summary"]["cost"] == 0.00015 and use["summary"]["status"] == 200 and "error" not in use["summary"]
    assert use["ask"]["error"] == "RuntimeError: Azure Foundry stopped: refusal", use["ask"]
    assert ai.foundry_model() is None

    # A restart undoes nothing.
    assert put({"say.repeat": "Sure thing."}).json()["ok"]
    assert c.put(PR, json={"text": "Restart test."}).json()["version"] == 6
    before = (bank(), c.get(ST).json(), c.get(PR).json(), list(tdb.sections.find()), list(tdb.prompts.find()))
    c.portal.call(D._setup)
    assert (bank(), c.get(ST).json(), c.get(PR).json(), list(tdb.sections.find()), list(tdb.prompts.find())) == before
    assert c.get(PR).json()["text"] == "Restart test."

sync.drop_database("tallman_discovery_selftest")
print("all checks passed")
