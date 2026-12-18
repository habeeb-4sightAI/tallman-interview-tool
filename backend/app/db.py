"""MongoDB connection, ids, and startup setup (indexes + seeding sections, questions and the prompt once)."""

import os
import secrets
from datetime import UTC, datetime

from gridfs import AsyncGridFSBucket
from pymongo import AsyncMongoClient
from pymongo.asynchronous.database import AsyncDatabase

from .ai import PROMPTS
from .questions import QUESTIONS, SECTIONS

_client: AsyncMongoClient | None = None
db: AsyncDatabase = None  # type: ignore[assignment]  # set in connect()
audio: AsyncGridFSBucket = None  # type: ignore[assignment]


def now() -> datetime:
    return datetime.now(UTC)


def new_id(prefix: str) -> str:
    return f"{prefix}_{secrets.token_hex(8)}"


def new_token() -> str:
    return secrets.token_urlsafe(18)


async def connect() -> None:
    global _client, db, audio
    _client = AsyncMongoClient(os.environ.get("MONGODB_URI", "mongodb://127.0.0.1:27017"), tz_aware=True)
    db = _client[os.environ.get("MONGODB_DB", "tallman_discovery")]
    audio = AsyncGridFSBucket(db, bucket_name="audio")
    await _setup()


async def close() -> None:
    if _client:
        await _client.close()


async def _setup() -> None:
    await db.turns.create_index([("rep_id", 1), ("question_id", 1)])
    await db.turns.create_index([("category_id", 1), ("question_id", 1)])
    await db.turns.create_index([("session_id", 1), ("asked_at", 1)])
    await db.turns.create_index("client_msg_id", unique=True)
    await db.reps.create_index("invite_token", unique=True)
    # Sign-in name (lowercased email); only people who have set a password have one.
    await db.reps.create_index("login", unique=True, partialFilterExpression={"login": {"$type": "string"}})
    await db.auth_sessions.create_index("expires_at", expireAfterSeconds=0)
    await db.auth_sessions.create_index("rep_id")
    await db.confirmations.create_index([("rep_id", 1), ("section", 1), ("category_id", 1)])
    await db.summaries.create_index("category_id")
    # ponytail: kept forever; add a TTL index on "at" if the shared cluster runs short of space.
    await db.audit.create_index([("at", -1)])
    await db.usage.create_index([("at", -1)])

    # The database is the master: the starting sets go in once, then the admin Questions and Prompt screens manage them.
    for name, text in PROMPTS.items():
        if not await db.prompts.find_one({"name": name}, {"_id": 1}):
            await db.prompts.insert_one({"_id": f"{name}@v1", "name": name, "version": 1, "text": text,
                                         "active": True, "created_at": now()})
    if not await db.sections.find_one({}, {"_id": 1}):
        await db.sections.insert_many([{"_id": s["id"], "title": s["title"], "order": i}
                                       for i, s in enumerate(SECTIONS, 1)])
    if not await db.questions.find_one({}, {"_id": 1}):
        await db.questions.insert_many([
            {
                "_id": f"{q['id']}@v{q['version']}",
                "question_id": q["id"],
                "part": "B" if q["section"] == "C" else "A",
                "section": q["section"],
                "text": q["text"],
                "order": q["order"],
                "version": q["version"],
                "short_ok": q["short_ok"],
                "optional": q["optional"],
                "category_ids": [],
                "active": True,
            }
            for q in QUESTIONS
        ])
