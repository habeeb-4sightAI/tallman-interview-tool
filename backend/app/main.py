"""FastAPI app: interview API (TLMN-SPEC-001 §9), admin API, and the built React app."""

import asyncio
import hashlib
import hmac
import json
import logging
import os
import time
from contextlib import asynccontextmanager
from datetime import date
from pathlib import Path
from typing import Any, Literal

from bson import ObjectId
from dotenv import load_dotenv
from fastapi import Cookie, Depends, FastAPI, Form, HTTPException, Request, Response, UploadFile
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

load_dotenv(Path(__file__).resolve().parent.parent / ".env")

from . import admin, ai, auth, invites, logbook, settings  # noqa: E402
from . import db as D  # noqa: E402
from . import interview as I  # noqa: E402

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("api")
ai.on_usage = logbook.usage  # every AI call goes to the usage log


@asynccontextmanager
async def lifespan(_: FastAPI):
    await D.connect()
    yield
    await D.close()


app = FastAPI(title="Tallman Discovery", lifespan=lifespan)

CHANGES = {"POST", "PUT", "PATCH", "DELETE"}


@app.middleware("http")
async def audit_log(request: Request, call_next):
    """Every change (and every data download) goes to the audit log: who, what, the result, how long.
    Failures also go to the error log, with the traceback when something broke."""
    path = request.url.path
    if not path.startswith("/api/"):
        return await call_next(request)
    box = logbook.begin()  # also gives the AI usage records of this request their actor
    # Speaking a line changes nothing; downloads are kept because they take data out.
    audited = (request.method in CHANGES and not path.endswith("/speech")) or path == "/api/admin/export"
    body = None
    # Answers are already saved in full with their turn; other JSON bodies are kept, secrets hidden.
    if audited and "json" in request.headers.get("content-type", "") and not path.endswith(("/chat", "/add")):
        body = logbook.body_for_log(await request.body())
    t0 = time.monotonic()
    try:
        response = await call_next(request)
    except Exception:
        ms = round((time.monotonic() - t0) * 1000)
        log.exception("%s %s broke after %d ms (by %s)", request.method, path, ms, box["actor"])
        if audited:
            await logbook.audit({"action": _route_name(request), "method": request.method, "path": path,
                                 "status": 500, "ms": ms, "body": body, "error": "server error"})
        raise
    ms = round((time.monotonic() - t0) * 1000)
    if response.status_code >= 500:
        log.warning("%s %s returned %s after %d ms (by %s)", request.method, path, response.status_code, ms, box["actor"])
    if audited:
        await logbook.audit({"action": _route_name(request), "method": request.method, "path": path,
                             "query": str(request.url.query) or None, "status": response.status_code, "ms": ms,
                             "body": body})
    return response


def _route_name(request: Request) -> str | None:
    route = request.scope.get("route")
    return getattr(route, "name", None)


# ── Interviewee sign-in ──────────────────────────────────────


async def current_rep(tallman_session: str = Cookie("")) -> dict:
    rep = await auth.rep_for(tallman_session)
    if not rep:
        raise HTTPException(401, "Please sign in")
    logbook.as_actor("rep", rep["_id"])
    return rep


async def current_session(session_id: str, rep: dict = Depends(current_rep)) -> tuple[dict, dict]:
    s = await I.session_of(rep, session_id)
    if not s:
        raise HTTPException(404, "Not found")
    return rep, s


def _set_session_cookie(response: Response, request: Request, token: str) -> None:
    https = request.url.scheme == "https" or request.headers.get("x-forwarded-proto") == "https"
    response.set_cookie(auth.COOKIE, token, httponly=True, samesite="lax", secure=https,
                        max_age=60 * 60 * 24 * auth.SESSION_DAYS, path="/")


@app.get("/api/invite/{token}")
async def invite(token: str):
    """For the set-password page: who this one-time link is for, and whether it's already used."""
    rep = await I.rep_by_token(token)
    if not rep:
        raise HTTPException(404, "Unknown invite link")
    return {"name": rep["name"], "role": rep.get("role") or "", "email": rep.get("email") or "",
            "set_up": bool(rep.get("password_hash"))}


class SetupIn(BaseModel):
    email: str = Field(max_length=254)
    password: str = Field(max_length=200)
    name: str = Field(default="", max_length=120)
    role: str = Field(default="", max_length=120)


@app.post("/api/invite/{token}/setup")
async def setup(token: str, body: SetupIn, request: Request, response: Response):
    rep = await I.rep_by_token(token)
    if not rep:
        raise HTTPException(404, "Unknown invite link")
    logbook.as_actor("rep", rep["_id"])
    if rep.get("password_hash"):
        raise HTTPException(409, "This link has already been used. Sign in instead.")
    email = body.email.strip()
    if not invites.valid_email(email):
        raise HTTPException(400, "That email address doesn’t look right")
    if len(body.password) < auth.MIN_PASSWORD:
        raise HTTPException(400, f"Use at least {auth.MIN_PASSWORD} characters")
    login = email.lower()
    if await D.db.reps.find_one({"login": login, "_id": {"$ne": rep["_id"]}}):
        raise HTTPException(409, "That email is already used by another account")
    await D.db.reps.update_one({"_id": rep["_id"]}, {"$set": {
        "name": body.name.strip() or rep["name"], "role": body.role.strip() or rep.get("role"),
        "email": email, "login": login, "password_hash": auth.hash_password(body.password),
        "password_set_at": D.now(), "failed_logins": 0, "locked_until": None,
    }})
    _set_session_cookie(response, request, await auth.start_session(rep["_id"]))
    return {"ok": True}


class SignInIn(BaseModel):
    email: str = Field(max_length=254)
    password: str = Field(max_length=200)


@app.post("/api/login")
async def sign_in(body: SignInIn, request: Request, response: Response):
    rep, reason = await auth.login(body.email, body.password)
    if not rep:
        if reason == "locked":
            raise HTTPException(429, "Too many wrong tries. Wait 10 minutes and try again.")
        raise HTTPException(401, "That email and password don’t match")
    logbook.as_actor("rep", rep["_id"])
    _set_session_cookie(response, request, await auth.start_session(rep["_id"]))
    return {"ok": True}


@app.post("/api/logout")
async def sign_out(response: Response, tallman_session: str = Cookie("")):
    await auth.end_session(tallman_session)
    response.delete_cookie(auth.COOKIE, path="/")
    return {"ok": True}


# ── Interviewee (signed in) ──────────────────────────────────


@app.get("/api/me")
async def me(rep: dict = Depends(current_rep)):
    return await I.home(rep)


class StartIn(BaseModel):
    section: str
    category_id: str | None = None
    revisit: bool = False


@app.post("/api/me/sessions")
async def start_session(body: StartIn, rep: dict = Depends(current_rep)):
    if body.section != "C" and not await D.db.sections.find_one({"_id": body.section}):
        raise HTTPException(404, "Not found")
    category_id = None
    if body.section == "C":
        if not body.category_id or not await D.db.categories.find_one({"_id": body.category_id}):
            raise HTTPException(400, "Pick a category")
        category_id = body.category_id
    s = await I.open_session(rep, body.section, category_id, body.revisit)
    logbook.note(session_id=s["_id"], section=body.section, category_id=category_id, revisit=body.revisit)
    return {"session_id": s["_id"]}


@app.get("/api/sessions/{session_id}")
async def get_session(found=Depends(current_session)):
    return await I.session_view(found[1], found[0], await settings.load())


class ChatMessageIn(BaseModel):
    id: str = Field(min_length=1, max_length=100)
    text: str = Field(max_length=50_000)
    action: Literal["answer", "skip", "dont_know"]
    input_mode: Literal["typed", "voice", "mixed"] | None = None
    audio_ids: list[str] = Field(default_factory=list, max_length=50)
    stt_text: str | None = Field(default=None, max_length=100_000)


class ChatIn(BaseModel):
    message: ChatMessageIn


def _sse(chunk: dict | str) -> str:
    return f"data: {chunk if isinstance(chunk, str) else json.dumps(chunk, default=str)}\n\n"


@app.post("/api/sessions/{session_id}/chat")
async def chat(body: ChatIn, found=Depends(current_session)):
    """One answer in, the next question out, as an AI SDK UI message stream for useChat."""
    m = body.message
    if m.action == "answer" and not m.text.strip():
        raise HTTPException(400, "Empty answer")
    logbook.note(session_id=found[1]["_id"], question_id=(found[1].get("pending") or {}).get("question_id"),
                 answer=m.action, words=I.word_count(m.text) if m.action == "answer" else 0, input_mode=m.input_mode)
    cfg = await settings.load()
    s, reply = await I.answer(found[1], m.model_dump(), cfg)
    nxt = reply or await I.question_message(s, cfg)

    def stream():
        yield _sse({"type": "start", "messageId": nxt["id"], "messageMetadata": nxt["metadata"]})
        yield _sse({"type": "text-start", "id": "q"})
        yield _sse({"type": "text-delta", "id": "q", "delta": nxt["parts"][0]["text"]})
        yield _sse({"type": "text-end", "id": "q"})
        yield _sse({"type": "finish"})
        yield _sse("[DONE]")

    return StreamingResponse(
        stream(),
        media_type="text/event-stream",
        headers={"x-vercel-ai-ui-message-stream": "v1", "Cache-Control": "no-cache"},
    )


class AddIn(BaseModel):
    id: str = Field(min_length=1, max_length=100)
    text: str = Field(min_length=1, max_length=50_000)
    input_mode: Literal["typed", "voice", "mixed"] | None = None
    audio_ids: list[str] = Field(default_factory=list, max_length=50)
    stt_text: str | None = Field(default=None, max_length=100_000)


@app.post("/api/sessions/{session_id}/add")
async def add_more(body: AddIn, found=Depends(current_session)):
    """More words for their latest answer. Returns the whole answer and the question now on the table."""
    if not body.text.strip():
        raise HTTPException(400, "Nothing to add")
    s = found[1]
    logbook.note(session_id=s["_id"])
    cfg = await settings.load()
    turn = await I.add_more(s, body.model_dump(), cfg)
    if not turn:
        raise HTTPException(409, "You can only add to your latest answer, while the next question is waiting.")
    s = await D.db.sessions.find_one({"_id": s["_id"]}) or s
    return {"answer": turn["answer_text"], "message": await I.question_message(s, cfg)}


MAX_AUDIO = 20 * 1024 * 1024


@app.post("/api/sessions/{session_id}/audio")
async def upload_audio(audio: UploadFile, duration_ms: int = Form(0), found=Depends(current_session)):
    """Save the recording first, then turn it into text. If speech-to-text fails, the audio is still kept."""
    rep, s = found
    data = await audio.read()
    if not data:
        raise HTTPException(400, "No audio")
    if len(data) > MAX_AUDIO:
        raise HTTPException(413, "Recording too long")
    mime = audio.content_type or "audio/webm"
    stt = (await settings.load())["model.speech_to_text"]
    file_id = await D.audio.upload_from_stream(
        f"{s['_id']}-{int(D.now().timestamp() * 1000)}",
        data,
        metadata={
            "rep_id": rep["_id"],
            "session_id": s["_id"],
            "question_id": (s.get("pending") or {}).get("question_id"),
            "mime": mime,
            "duration_ms": duration_ms or None,
            "stt_model": stt,
            "created_at": D.now(),
        },
    )
    try:
        # Words to spell right. Short on purpose: a long list gets read back on silent audio.
        if s["category_id"]:
            cat = await D.db.categories.find_one({"_id": s["category_id"]}) or {}
            top = cat.get("parent_id") or s["category_id"]  # the category and its subcategories
            terms = ["Tallman"] + [c["name"] async for c in D.db.categories.find(
                {"$or": [{"_id": top}, {"parent_id": top}]}, {"name": 1}).sort("order", 1)][:21]
        else:
            terms = ["Tallman"] + [c["name"] async for c in D.db.categories.find({"parent_id": None}, {"name": 1})]
        text = await ai.transcribe(data, ai.audio_format(mime), terms, stt)
        return {"audio_id": str(file_id), "text": text}
    except Exception as e:  # noqa: BLE001
        log.warning("speech-to-text failed: %s", e)
        return {"audio_id": str(file_id), "text": "", "error": "transcription_failed"}


class SpeechIn(BaseModel):
    text: str = Field(min_length=1, max_length=1500)


@app.post("/api/sessions/{session_id}/speech")
async def speech(body: SpeechIn, found=Depends(current_session)):
    """Voice mode: the interviewer's line as mp3. On failure the page falls back to the browser's own voice."""
    cfg = await settings.load()
    try:
        return Response(await ai.speak(body.text, cfg["model.voice"], cfg["model.voice_name"]),
                        media_type="audio/mpeg", headers={"Cache-Control": "no-store"})
    except Exception as e:  # noqa: BLE001
        log.warning("text-to-speech failed: %s", e)
        raise HTTPException(502, "Speech unavailable") from e


@app.post("/api/sessions/{session_id}/pause")
async def pause(found=Depends(current_session)):
    await I.pause(found[1])
    logbook.note(session_id=found[1]["_id"])
    return {"ok": True}


class ConfirmIn(BaseModel):
    edit: str = Field(default="", max_length=20_000)


@app.post("/api/sessions/{session_id}/confirm")
async def confirm(body: ConfirmIn, found=Depends(current_session)):
    s = found[1]
    if s["status"] == "complete" or s.get("pending"):
        return {"ok": False}
    await I.confirm(s, body.edit)
    logbook.note(session_id=s["_id"], note_words=I.word_count(body.edit))
    return {"ok": True}


# ── Admin (cookie set by /api/admin/login; fails closed without ADMIN_KEY) ──


def _admin_cookie() -> str | None:
    key = os.environ.get("ADMIN_KEY", "")
    return hmac.new(key.encode(), b"tallman-admin", hashlib.sha256).hexdigest() if key else None


def require_admin(tallman_admin: str = Cookie("")) -> None:
    expected = _admin_cookie()
    if not expected or not hmac.compare_digest(tallman_admin, expected):
        raise HTTPException(401, "Admin only")
    logbook.as_actor("admin")


class LoginIn(BaseModel):
    key: str = Field(max_length=200)


@app.post("/api/admin/login")
async def admin_login(body: LoginIn, response: Response):
    key = os.environ.get("ADMIN_KEY", "")
    # Pasted keys often carry a space or line break at either end; no real key has one.
    if not key or not hmac.compare_digest(body.key.strip().encode(), key.strip().encode()):
        raise HTTPException(401, "Wrong key")
    logbook.as_actor("admin")
    response.set_cookie("tallman_admin", _admin_cookie(), httponly=True, samesite="strict", max_age=60 * 60 * 24 * 14)
    return {"ok": True}


@app.post("/api/admin/logout")
async def admin_logout(response: Response):
    response.delete_cookie("tallman_admin")
    return {"ok": True}


adm = [Depends(require_admin)]


async def _note_name(collection: str, q: dict, field: str) -> None:
    """Before a removal: what is being removed, by name, for the audit log."""
    doc = await D.db[collection].find_one(q, {field: 1}, sort=[("_id", -1)])
    logbook.note(name=doc.get(field) if doc else None)


@app.get("/api/admin/activity", dependencies=adm)
async def admin_activity(days: int = 30):
    """AI usage by purpose over the last `days` days, and the latest changes."""
    return await admin.activity(max(1, min(days, 365)))


@app.get("/api/admin/logs/{kind}", dependencies=adm)
async def admin_logs(kind: Literal["changes", "ai"], days: int = 30, who: str = "", what: str = "", result: str = "",
                     q: str = "", page: int = 1):
    """One page of the change log or the AI call log, filtered."""
    return await admin.logs(kind, max(1, min(days, 365)), who, what, result, q[:100], max(1, page))


@app.get("/api/admin/overview", dependencies=adm)
async def admin_overview():
    return await admin.overview()


class PersonIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    email: str = Field(default="", max_length=254)


@app.post("/api/admin/reps", dependencies=adm)
async def admin_add_person(body: PersonIn):
    email = body.email.strip()
    if email and not invites.valid_email(email):
        raise HTTPException(400, "That email address doesn’t look right")
    rep = {
        "_id": D.new_id("rep"),
        "name": body.name.strip(),
        "email": email or None,
        "role": None,
        "invite_token": D.new_token(),
        "created_at": D.now(),
        "last_active_at": None,
        "invited_at": None,
        "invited_to": None,
        "invite_method": None,
    }
    await D.db.reps.insert_one(rep)
    return {"id": rep["_id"], "invite_token": rep["invite_token"]}


class InviteIn(BaseModel):
    email: str = Field(max_length=254)
    base_url: str = Field(max_length=300)  # where the app is reached, e.g. https://discovery.example.com
    method: Literal["email", "draft"]  # draft = opened in the admin's own email app


@app.get("/api/admin/reps/{rep_id}/invite", dependencies=adm)
async def admin_invite_preview(rep_id: str, base_url: str):
    rep = await D.db.reps.find_one({"_id": rep_id})
    if not rep or not base_url.startswith(("http://", "https://")):
        raise HTTPException(404, "Not found")
    subject, body = invites.compose(rep["name"], f"{base_url.rstrip('/')}/i/{rep['invite_token']}", base_url.rstrip("/"),
                                    await settings.load())
    return {"to": rep.get("email") or "", "subject": subject, "body": body, "can_send": invites.can_send()}


@app.post("/api/admin/reps/{rep_id}/invite", dependencies=adm)
async def admin_invite(rep_id: str, body: InviteIn):
    """Send the invite by email (Graph or SMTP), or record that a draft was opened in the admin's email app."""
    rep = await D.db.reps.find_one({"_id": rep_id})
    if not rep:
        raise HTTPException(404, "Not found")
    to = body.email.strip()
    if not invites.valid_email(to):
        raise HTTPException(400, "That email address doesn’t look right")
    if not body.base_url.startswith(("http://", "https://")):
        raise HTTPException(400, "Bad link address")
    if body.method == "email":
        if not invites.can_send():
            raise HTTPException(400, "Email sending isn’t set up on the server")
        base = body.base_url.rstrip("/")
        subject, text = invites.compose(rep["name"], f"{base}/i/{rep['invite_token']}", base, await settings.load())
        try:
            await asyncio.to_thread(invites.send, to, subject, text)
        except Exception as e:  # noqa: BLE001
            log.warning("invite email to %s failed: %s", rep_id, e)
            raise HTTPException(502, "The email service refused the message. Check the mail settings on the server.") from None
    await D.db.reps.update_one(
        {"_id": rep_id},
        {"$set": {"email": to, "invited_at": D.now(), "invited_to": to, "invite_method": body.method}},
    )
    return {"ok": True}


@app.post("/api/admin/reps/{rep_id}/reset", dependencies=adm)
async def admin_reset(rep_id: str):
    """Forgotten password: clear it, sign them out everywhere, and issue a new one-time set-password link."""
    res = await D.db.reps.update_one({"_id": rep_id}, {"$set": {
        "password_hash": None, "password_set_at": None, "login": None, "invite_token": D.new_token(),
        "failed_logins": 0, "locked_until": None, "invited_at": None, "invite_method": None,
    }})
    if not res.matched_count:
        raise HTTPException(404, "Not found")
    await auth.end_all(rep_id)
    return {"ok": True}


class PersonEditIn(BaseModel):
    name: str = Field(max_length=120)
    role: str = Field(max_length=120)
    email: str = Field(max_length=254)


@app.patch("/api/admin/reps/{rep_id}", dependencies=adm)
async def admin_edit_person(rep_id: str, body: PersonEditIn):
    if err := await admin.edit_rep(rep_id, body.name, body.role, body.email):
        raise HTTPException(*err)
    return {"ok": True}


@app.delete("/api/admin/reps/{rep_id}", dependencies=adm)
async def admin_remove_person(rep_id: str):
    """Removes the person and everything of theirs (answers, sittings, recordings) and signs them out."""
    await _note_name("reps", {"_id": rep_id}, "name")
    deleted = await admin.remove_rep(rep_id)
    logbook.note(deleted=deleted)
    if deleted is None:
        raise HTTPException(404, "Not found")
    return {"ok": True, "deleted": deleted}


class CategoriesIn(BaseModel):
    names: list[str] = Field(max_length=200)


@app.post("/api/admin/categories", dependencies=adm)
async def admin_add_categories(body: CategoriesIn):
    return {"added": await admin.add_categories([n[:120] for n in body.names])}


@app.get("/api/admin/categories", dependencies=adm)
async def admin_categories():
    """Every category with its subcategories: whether each is interviewed, its key attributes and notes."""
    return await admin.category_list()


@app.post("/api/admin/categories/{category_id}/subcategories", dependencies=adm)
async def admin_add_subcategories(category_id: str, body: CategoriesIn):
    added = await admin.add_subcategories(category_id, [n[:120] for n in body.names])
    if added is None:
        raise HTTPException(404, "Not found")
    return {"added": added}


class SubcategoryIn(BaseModel):
    interview: bool
    key_attributes: str = Field(max_length=4000)
    notes: str = Field(max_length=4000)


@app.put("/api/admin/subcategories/{category_id}", dependencies=adm)
async def admin_edit_subcategory(category_id: str, body: SubcategoryIn):
    """Whether people are interviewed on this subcategory, and its key attributes and notes from the sheet."""
    if not await admin.edit_subcategory(category_id, body.interview, body.key_attributes, body.notes):
        raise HTTPException(404, "Not found")
    return {"ok": True}


class CategoryIn(BaseModel):
    name: str = Field(max_length=120)


@app.patch("/api/admin/categories/{category_id}", dependencies=adm)
async def admin_rename_category(category_id: str, body: CategoryIn):
    if err := await admin.rename_category(category_id, body.name):
        raise HTTPException(*err)
    return {"ok": True}


@app.delete("/api/admin/categories/{category_id}", dependencies=adm)
async def admin_remove_category(category_id: str):
    """Removes the category and everything every person recorded in it."""
    logbook.note(name=await I.full_name(category_id))
    deleted = await admin.remove_category(category_id)
    logbook.note(deleted=deleted)
    if deleted is None:
        raise HTTPException(404, "Not found")
    if isinstance(deleted, tuple):
        raise HTTPException(*deleted)
    return {"ok": True, "deleted": deleted}


@app.get("/api/admin/reps/{rep_id}", dependencies=adm)
async def admin_rep(rep_id: str):
    out = await admin.rep_detail(rep_id)
    if not out:
        raise HTTPException(404, "Not found")
    return out


@app.get("/api/admin/stats", dependencies=adm)
async def admin_stats(scope: str = ""):
    out = await admin.stats(scope)
    if out is None:
        raise HTTPException(404, "Not found")
    return out


@app.get("/api/admin/questions", dependencies=adm)
async def admin_questions():
    return await admin.questions()


class QuestionIn(BaseModel):
    section: str
    text: str = Field(max_length=600)
    optional: bool = False
    short_ok: bool = False
    # Categories to ask it in; none = every category. `category_id` is the older single-category form.
    category_ids: list[str] = Field(default_factory=list, max_length=500)
    category_id: str | None = None

    def cats(self) -> list[str]:
        return self.category_ids or ([self.category_id] if self.category_id else [])


class QuestionEditIn(BaseModel):
    text: str = Field(max_length=600)
    optional: bool
    short_ok: bool
    category_ids: list[str] | None = Field(default=None, max_length=500)
    category_id: str | None = None

    def cats(self) -> list[str] | None:
        """None = leave the categories as they are."""
        if self.category_ids is not None:
            return self.category_ids
        if "category_id" in self.model_fields_set:
            return [self.category_id] if self.category_id else []
        return None


@app.get("/api/admin/question-bank", dependencies=adm)
async def admin_question_bank():
    return await admin.question_bank()


@app.post("/api/admin/question-bank", dependencies=adm)
async def admin_add_question(body: QuestionIn):
    out = await admin.add_question(body.section, body.text, body.optional, body.short_ok, body.cats())
    if isinstance(out, tuple):
        raise HTTPException(*out)
    return {"ok": True, "id": out}


@app.patch("/api/admin/question-bank/{question_id}", dependencies=adm)
async def admin_edit_question(question_id: str, body: QuestionEditIn):
    out = await admin.edit_question(question_id, body.text, body.optional, body.short_ok, body.cats())
    if isinstance(out, tuple):
        raise HTTPException(*out)
    return {"ok": True, "version": out}


@app.delete("/api/admin/question-bank/{question_id}", dependencies=adm)
async def admin_remove_question(question_id: str):
    """Deletes a question nobody has been asked; one with answers is kept but no longer asked."""
    await _note_name("questions", {"question_id": question_id}, "text")
    deleted = await admin.remove_question(question_id)
    logbook.note(deleted=deleted)
    if deleted is None:
        raise HTTPException(404, "Not found")
    return {"ok": True, "deleted": deleted}


@app.post("/api/admin/question-bank/{question_id}/restore", dependencies=adm)
async def admin_restore_question(question_id: str):
    if not await admin.restore_question(question_id):
        raise HTTPException(404, "Not found")
    return {"ok": True}


class MoveIn(BaseModel):
    dir: Literal["up", "down"]
    # Questions only: move within what this category asks.
    category_id: str | None = None


@app.post("/api/admin/question-bank/{question_id}/move", dependencies=adm)
async def admin_move_question(question_id: str, body: MoveIn):
    moved = await admin.move_question(question_id, body.dir == "up", body.category_id or None)
    if moved is None:
        raise HTTPException(404, "Not found")
    return {"ok": True, "moved": moved}


class SkipIn(BaseModel):
    skip: bool


@app.put("/api/admin/categories/{category_id}/skip/{question_id}", dependencies=adm)
async def admin_skip_question(category_id: str, question_id: str, body: SkipIn):
    """Ask (skip=false) or don't ask (skip=true) a shared category question in this one category."""
    if err := await admin.set_skip(category_id, question_id, body.skip):
        raise HTTPException(*err)
    return {"ok": True}


class SectionIn(BaseModel):
    title: str = Field(max_length=80)


@app.post("/api/admin/sections", dependencies=adm)
async def admin_add_section(body: SectionIn):
    out = await admin.add_section(body.title)
    if isinstance(out, tuple):
        raise HTTPException(*out)
    return {"ok": True, "id": out}


@app.patch("/api/admin/sections/{section_id}", dependencies=adm)
async def admin_rename_section(section_id: str, body: SectionIn):
    if err := await admin.rename_section(section_id, body.title):
        raise HTTPException(*err)
    return {"ok": True}


@app.delete("/api/admin/sections/{section_id}", dependencies=adm)
async def admin_remove_section(section_id: str):
    await _note_name("sections", {"_id": section_id}, "title")
    if err := await admin.remove_section(section_id):
        raise HTTPException(*err)
    return {"ok": True}


@app.post("/api/admin/sections/{section_id}/move", dependencies=adm)
async def admin_move_section(section_id: str, body: MoveIn):
    moved = await admin.move_section(section_id, body.dir == "up")
    if moved is None:
        raise HTTPException(404, "Not found")
    return {"ok": True, "moved": moved}


@app.get("/api/admin/settings", dependencies=adm)
async def admin_settings():
    return await settings.admin_view()


class SettingsIn(BaseModel):
    values: dict[str, Any]


@app.put("/api/admin/settings", dependencies=adm)
async def admin_save_settings(body: SettingsIn):
    if err := await settings.save(body.values):
        raise HTTPException(400, err)
    return {"ok": True}


class PromptIn(BaseModel):
    text: str = Field(max_length=20_000)


PromptName = Literal["interviewer", "summary", "story", "ask"]


@app.get("/api/admin/prompt", dependencies=adm)
async def admin_prompt(name: PromptName = "interviewer"):
    return await admin.prompt(name)


@app.put("/api/admin/prompt", dependencies=adm)
async def admin_save_prompt(body: PromptIn, name: PromptName = "interviewer"):
    return {"ok": True, **await admin.save_prompt(body.text, name)}


@app.get("/api/admin/summaries/{category_id}", dependencies=adm)
async def admin_summaries(category_id: str):
    out = await admin.summaries(category_id)
    if out is None:
        raise HTTPException(404, "Not found")
    return out


class SummarizeIn(BaseModel):
    redo: bool = False  # also rewrite the ones that are up to date


@app.post("/api/admin/summaries/{category_id}", dependencies=adm)
async def admin_write_summaries(category_id: str, body: SummarizeIn):
    out = await admin.write_summaries(category_id, body.redo)
    if out is None:
        raise HTTPException(404, "Not found")
    return out


class AskIn(BaseModel):
    question: str = Field(min_length=1, max_length=2000)
    category_id: str | None = None  # none = every category's summaries


@app.post("/api/admin/ask", dependencies=adm)
async def admin_ask(body: AskIn):
    """The question answered from the summaries and from the category stories, side by side."""
    try:
        out = await admin.ask(body.question.strip(), body.category_id or None)
    except Exception as e:  # noqa: BLE001
        log.warning("ask failed: %s", e)
        raise HTTPException(502, "The AI didn’t answer. Try again.") from None
    if out is None:
        raise HTTPException(400, "No summaries or stories written yet")
    return out


class EditTextIn(BaseModel):
    text: str = Field(min_length=1, max_length=20_000)


@app.put("/api/admin/summaries/{category_id}/{rep_id}", dependencies=adm)
async def admin_edit_summary(category_id: str, rep_id: str, body: EditTextIn):
    """Correct one person's summary by hand (kept until it is written again)."""
    if not body.text.strip():
        raise HTTPException(400, "The summary can’t be empty")
    if not await admin.edit_summary(category_id, rep_id, body.text):
        raise HTTPException(404, "No summary to edit")
    return {"ok": True}


@app.put("/api/admin/stories/{category_id}", dependencies=adm)
async def admin_edit_story(category_id: str, body: EditTextIn):
    """Correct the category story by hand (kept until it is written again)."""
    if not body.text.strip():
        raise HTTPException(400, "The story can’t be empty")
    if not await admin.edit_story(category_id, body.text):
        raise HTTPException(404, "No story to edit")
    return {"ok": True}


class UseCorrectionIn(BaseModel):
    in_summary: bool


@app.put("/api/admin/confirmations/{conf_id}", dependencies=adm)
async def admin_use_correction(conf_id: str, body: UseCorrectionIn):
    """Tick a read-back correction to use it in the person's summary and the category story (next time they're written)."""
    if not await admin.use_correction(conf_id, body.in_summary):
        raise HTTPException(404, "No correction to use")
    return {"ok": True}


class ResearchIn(BaseModel):
    text: str = Field(max_length=20_000)


@app.put("/api/admin/categories/{category_id}/research", dependencies=adm)
async def admin_save_research(category_id: str, body: ResearchIn):
    """What the category's products are and do, from catalogs and product sheets: the story is written from it."""
    if not await admin.save_research(category_id, body.text):
        raise HTTPException(404, "Not found")
    return {"ok": True}


@app.post("/api/admin/stories/{category_id}", dependencies=adm)
async def admin_write_story(category_id: str):
    if err := await admin.write_story(category_id):
        raise HTTPException(*err)
    return {"ok": True}


@app.get("/api/admin/compare", dependencies=adm)
async def admin_compare(question_id: str, category_id: str | None = None):
    return await admin.compare(question_id, category_id or None)


@app.get("/api/admin/export", dependencies=adm)
async def admin_export(
    format: Literal["json", "csv", "md"] = "json",
    category_id: str | None = None,
    question_id: str | None = None,
    rep_id: str | None = None,
):
    rows = await admin.export_rows(category_id or None, question_id or None, rep_id or None)
    stamp = date.today().isoformat()
    body, media, ext = {
        "csv": lambda: (admin.to_csv(rows), "text/csv", "csv"),
        "md": lambda: (admin.to_markdown(rows, stamp), "text/markdown", "md"),
        "json": lambda: (admin.to_json(rows), "application/json", "json"),
    }[format]()
    return Response(
        body,
        media_type=f"{media}; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="tallman-discovery-{stamp}.{ext}"'},
    )


@app.get("/api/admin/audio/{audio_id}", dependencies=adm)
async def admin_audio(audio_id: str):
    if not ObjectId.is_valid(audio_id):
        raise HTTPException(404, "Not found")
    try:
        f = await D.audio.open_download_stream(ObjectId(audio_id))
    except Exception:  # noqa: BLE001
        raise HTTPException(404, "Not found") from None
    data = await f.read()
    return Response(data, media_type=(f.metadata or {}).get("mime", "audio/webm"),
                    headers={"Cache-Control": "private, max-age=3600"})


# ── The built React app (frontend/dist), with SPA fallback ───

DIST = Path(__file__).resolve().parents[2] / "frontend" / "dist"
if DIST.is_dir():
    app.mount("/assets", StaticFiles(directory=DIST / "assets"), name="assets")

    @app.get("/{path:path}", include_in_schema=False)
    async def spa(path: str):
        if path.startswith("api/"):
            raise HTTPException(404, "Not found")
        f = DIST / path
        if path and f.is_file() and DIST in f.resolve().parents:
            return FileResponse(f)
        # The page itself is never served from a stale cache, so a deploy shows at once; assets/ names change per build.
        return FileResponse(DIST / "index.html", headers={"Cache-Control": "no-cache"})
