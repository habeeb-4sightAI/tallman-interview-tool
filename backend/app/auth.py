"""Interviewee sign-in: scrypt password hashes, server-side sign-in sessions, lockout after repeated failures.

Sign-in sessions live in MongoDB (only a SHA-256 of the cookie value is stored), so signing out,
resetting a password, or deleting the row ends them. MongoDB's TTL index removes expired ones.
"""

import hashlib
import hmac
import secrets
from datetime import timedelta

from . import db as D

COOKIE = "tallman_session"
SESSION_DAYS = 30
MIN_PASSWORD = 8
MAX_FAILS = 5
LOCK = timedelta(minutes=10)

_N, _R, _P = 2**14, 8, 1  # scrypt cost: ~16 MB, ~50 ms per check


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    h = hashlib.scrypt(password.encode(), salt=salt, n=_N, r=_R, p=_P, dklen=32)
    return f"scrypt${_N}${_R}${_P}${salt.hex()}${h.hex()}"


def check_password(password: str, stored: str | None) -> bool:
    if not stored:
        # Same work as a real check, so a wrong email takes as long as a wrong password.
        hashlib.scrypt(password.encode(), salt=b"\0" * 16, n=_N, r=_R, p=_P, dklen=32)
        return False
    _, n, r, p, salt, want = stored.split("$")
    got = hashlib.scrypt(password.encode(), salt=bytes.fromhex(salt), n=int(n), r=int(r), p=int(p), dklen=32)
    return hmac.compare_digest(got.hex(), want)


def _key(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


async def start_session(rep_id: str) -> str:
    token = secrets.token_urlsafe(32)
    now = D.now()
    await D.db.auth_sessions.insert_one(
        {"_id": _key(token), "rep_id": rep_id, "created_at": now, "expires_at": now + timedelta(days=SESSION_DAYS)}
    )
    return token


async def rep_for(token: str) -> dict | None:
    if not token:
        return None
    s = await D.db.auth_sessions.find_one({"_id": _key(token), "expires_at": {"$gt": D.now()}})
    return await D.db.reps.find_one({"_id": s["rep_id"]}) if s else None


async def end_session(token: str) -> None:
    if token:
        await D.db.auth_sessions.delete_one({"_id": _key(token)})


async def end_all(rep_id: str) -> None:
    await D.db.auth_sessions.delete_many({"rep_id": rep_id})


async def login(email: str, password: str) -> tuple[dict | None, str]:
    """Returns (rep, "") on success, or (None, reason) with reason "wrong" or "locked"."""
    rep = await D.db.reps.find_one({"login": email.strip().lower()})
    now = D.now()
    if rep and rep.get("locked_until") and rep["locked_until"] > now:
        return None, "locked"
    if not check_password(password, rep.get("password_hash") if rep else None):
        if rep:
            fails = rep.get("failed_logins", 0) + 1
            update = {"failed_logins": 0, "locked_until": now + LOCK} if fails >= MAX_FAILS else {"failed_logins": fails}
            await D.db.reps.update_one({"_id": rep["_id"]}, {"$set": update})
        return None, "wrong"
    await D.db.reps.update_one({"_id": rep["_id"]}, {"$set": {"failed_logins": 0, "locked_until": None}})
    return rep, ""


if __name__ == "__main__":
    h = hash_password("correct horse")
    assert check_password("correct horse", h) and not check_password("wrong horse", h)
    assert not check_password("anything", None)
    assert h != hash_password("correct horse"), "salted"
    print("password hashing ok")
