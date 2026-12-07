"""Invite emails: the text, and sending it over SMTP (stdlib, any provider).

The subject, body and signature are settings (admin Settings screen). Without SMTP settings
the admin page opens a pre-filled draft in the admin's own email app instead, with the same text.
"""

import os
import re
import smtplib
from email.message import EmailMessage
from email.utils import formataddr

from .settings import fill

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def valid_email(s: str) -> bool:
    return bool(EMAIL_RE.fullmatch(s)) and len(s) <= 254


def smtp_ready() -> bool:
    return all(os.environ.get(k) for k in ("SMTP_HOST", "SMTP_FROM"))


def compose(name: str, setup_link: str, app_url: str, cfg: dict) -> tuple[str, str]:
    """Subject and body from the saved invite settings."""
    first = name.split()[0] if name.strip() else "there"
    body = fill(cfg["invite.body"], first_name=first, setup_link=setup_link, app_url=app_url,
                signature=cfg["invite.signature"])
    return cfg["invite.subject"], body


def send(to: str, subject: str, body: str) -> None:
    """Blocking SMTP send. Port 465 uses SSL; anything else uses STARTTLS."""
    host = os.environ["SMTP_HOST"]
    port = int(os.environ.get("SMTP_PORT") or 587)
    user, password = os.environ.get("SMTP_USER"), os.environ.get("SMTP_PASSWORD")
    msg = EmailMessage()
    msg["From"] = formataddr((os.environ.get("SMTP_FROM_NAME") or "Tallman Discovery", os.environ["SMTP_FROM"]))
    msg["To"] = to
    msg["Subject"] = subject
    msg.set_content(body)
    if port == 465:
        with smtplib.SMTP_SSL(host, port, timeout=20) as s:
            if user:
                s.login(user, password or "")
            s.send_message(msg)
    else:
        with smtplib.SMTP(host, port, timeout=20) as s:
            s.starttls()
            if user:
                s.login(user, password or "")
            s.send_message(msg)
