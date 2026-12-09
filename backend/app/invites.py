"""Invite emails: the text, and sending it through Microsoft Graph or over SMTP.

The subject, body and signature are settings (admin Settings screen). Sending needs either Microsoft
Graph (an app registration allowed to send as MAIL_FROM: works where Microsoft 365 blocks password
sign-in for SMTP) or SMTP settings. With neither, the admin page opens a pre-filled draft in the
admin's own email app instead, with the same text.
"""

import os
import re
import smtplib
from email.message import EmailMessage
from email.utils import formataddr
from urllib.parse import quote

import httpx

from .settings import fill

GRAPH_KEYS = ("MS_TENANT_ID", "MS_CLIENT_ID", "MS_CLIENT_SECRET")
_http = httpx.Client  # swapped in the self-test

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def valid_email(s: str) -> bool:
    return bool(EMAIL_RE.fullmatch(s)) and len(s) <= 254


def _sender() -> str:
    return os.environ.get("MAIL_FROM") or os.environ.get("SMTP_FROM") or ""


def graph_ready() -> bool:
    return all(os.environ.get(k) for k in GRAPH_KEYS) and bool(_sender())


def can_send() -> bool:
    """Whether the server can send invites itself (Graph or SMTP)."""
    return graph_ready() or all(os.environ.get(k) for k in ("SMTP_HOST", "SMTP_FROM"))


def compose(name: str, setup_link: str, app_url: str, cfg: dict) -> tuple[str, str]:
    """Subject and body from the saved invite settings."""
    first = name.split()[0] if name.strip() else "there"
    body = fill(cfg["invite.body"], first_name=first, setup_link=setup_link, app_url=app_url,
                signature=cfg["invite.signature"])
    return cfg["invite.subject"], body


def send(to: str, subject: str, body: str) -> None:
    """Blocking send: Graph when it is set up, else SMTP (port 465 uses SSL; anything else STARTTLS)."""
    if graph_ready():
        return _send_graph(to, subject, body)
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


def _send_graph(to: str, subject: str, body: str) -> None:
    """App-only Microsoft Graph sendMail from MAIL_FROM's mailbox, saved to its Sent Items."""
    with _http(timeout=20) as c:
        tok = c.post(f"https://login.microsoftonline.com/{quote(os.environ['MS_TENANT_ID'])}/oauth2/v2.0/token", data={
            "client_id": os.environ["MS_CLIENT_ID"], "client_secret": os.environ["MS_CLIENT_SECRET"],
            "scope": "https://graph.microsoft.com/.default", "grant_type": "client_credentials",
        })
        if tok.is_error:
            raise RuntimeError(f"Microsoft sign-in {tok.status_code}: {tok.text[:300]}")
        r = c.post(f"https://graph.microsoft.com/v1.0/users/{quote(_sender())}/sendMail",
                   headers={"Authorization": f"Bearer {tok.json()['access_token']}"},
                   json={"message": {"subject": subject, "body": {"contentType": "Text", "content": body},
                                     "toRecipients": [{"emailAddress": {"address": to}}]},
                         "saveToSentItems": True})
        if r.status_code != 202:
            raise RuntimeError(f"Graph sendMail {r.status_code}: {r.text[:300]}")
