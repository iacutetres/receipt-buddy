from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import secrets
import time
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from urllib import error, parse, request

from ..import_folder import DEFAULT_INBOX_DIR

GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"
GMAIL_API_BASE = "https://gmail.googleapis.com/gmail/v1/users/me"
GOOGLE_USERINFO_URL = "https://www.googleapis.com/oauth2/v2/userinfo"

GMAIL_SCOPE = "https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/userinfo.email"
SUPPORTED_ATTACHMENT_EXTENSIONS = {".pdf"}


class GmailConfigError(RuntimeError):
    pass


class GmailOAuthError(RuntimeError):
    pass


@dataclass(frozen=True)
class GmailOAuthConfig:
    client_id: str
    client_secret: str
    redirect_uri: str
    state_secret: str


def load_gmail_config() -> GmailOAuthConfig:
    client_id = os.getenv("GMAIL_CLIENT_ID", "").strip()
    client_secret = os.getenv("GMAIL_CLIENT_SECRET", "").strip()
    redirect_uri = os.getenv("GMAIL_REDIRECT_URI", "").strip()
    state_secret = os.getenv("GMAIL_STATE_SECRET", "").strip()

    missing = []
    if not client_id:
        missing.append("GMAIL_CLIENT_ID")
    if not client_secret:
        missing.append("GMAIL_CLIENT_SECRET")
    if not redirect_uri:
        missing.append("GMAIL_REDIRECT_URI")
    if missing:
        raise GmailConfigError(f"Faltan variables: {', '.join(missing)}")

    return GmailOAuthConfig(
        client_id=client_id,
        client_secret=client_secret,
        redirect_uri=redirect_uri,
        state_secret=state_secret or secrets.token_urlsafe(32),
    )


def build_auth_url(config: GmailOAuthConfig, state: str) -> str:
    qs = parse.urlencode(
        {
            "client_id": config.client_id,
            "redirect_uri": config.redirect_uri,
            "response_type": "code",
            "scope": GMAIL_SCOPE,
            "access_type": "offline",
            "prompt": "consent",
            "include_granted_scopes": "true",
            "state": state,
        }
    )
    return f"{GOOGLE_AUTH_URL}?{qs}"


def create_signed_state(config: GmailOAuthConfig) -> str:
    payload = {"ts": int(time.time()), "nonce": secrets.token_urlsafe(12)}
    raw = json.dumps(payload, separators=(",", ":")).encode("utf-8")
    encoded = _b64url_encode(raw)
    signature = hmac.new(config.state_secret.encode("utf-8"), encoded.encode("ascii"), hashlib.sha256).hexdigest()
    return f"{encoded}.{signature}"


def verify_signed_state(config: GmailOAuthConfig, state: str, max_age_seconds: int = 900) -> bool:
    try:
        encoded, signature = state.split(".", 1)
    except ValueError:
        return False

    expected = hmac.new(config.state_secret.encode("utf-8"), encoded.encode("ascii"), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected, signature):
        return False

    try:
        payload = json.loads(_b64url_decode_to_bytes(encoded).decode("utf-8"))
        ts = int(payload.get("ts", 0))
    except Exception:
        return False

    return int(time.time()) - ts <= max_age_seconds


def exchange_code_for_tokens(config: GmailOAuthConfig, code: str) -> dict[str, Any]:
    payload = {
        "client_id": config.client_id,
        "client_secret": config.client_secret,
        "redirect_uri": config.redirect_uri,
        "grant_type": "authorization_code",
        "code": code,
    }
    return _post_form_json(GOOGLE_TOKEN_URL, payload)


def refresh_access_token(config: GmailOAuthConfig, refresh_token: str) -> dict[str, Any]:
    payload = {
        "client_id": config.client_id,
        "client_secret": config.client_secret,
        "grant_type": "refresh_token",
        "refresh_token": refresh_token,
    }
    return _post_form_json(GOOGLE_TOKEN_URL, payload)


def fetch_user_email(access_token: str) -> str | None:
    res = _get_json(
        GOOGLE_USERINFO_URL,
        access_token=access_token,
    )
    email = res.get("email")
    return str(email).strip() if isinstance(email, str) and email.strip() else None


def list_message_ids(access_token: str, max_results: int = 50, query: str | None = None) -> list[str]:
    params = {"maxResults": str(max(1, min(max_results, 500)))}
    if query:
        params["q"] = query
    res = _get_json(f"{GMAIL_API_BASE}/messages", access_token=access_token, params=params)
    messages = res.get("messages") or []
    ids = []
    for msg in messages:
        msg_id = msg.get("id")
        if isinstance(msg_id, str) and msg_id:
            ids.append(msg_id)
    return ids


def get_message(access_token: str, message_id: str) -> dict[str, Any]:
    return _get_json(
        f"{GMAIL_API_BASE}/messages/{parse.quote(message_id)}",
        access_token=access_token,
        params={"format": "full"},
    )


def get_attachment_data(access_token: str, message_id: str, attachment_id: str) -> bytes:
    res = _get_json(
        f"{GMAIL_API_BASE}/messages/{parse.quote(message_id)}/attachments/{parse.quote(attachment_id)}",
        access_token=access_token,
    )
    data = res.get("data")
    if not isinstance(data, str) or not data:
        raise GmailOAuthError("Adjunto sin datos")
    return _b64url_decode_to_bytes(data)


def extract_supported_attachments(access_token: str, message: dict[str, Any]) -> list[tuple[str, bytes]]:
    payload = message.get("payload")
    message_id = message.get("id", "")
    if not isinstance(payload, dict):
        return []

    attachments: list[tuple[str, bytes]] = []
    for part in _walk_parts(payload):
        filename = part.get("filename")
        if not isinstance(filename, str) or not filename.strip():
            continue
        safe_name = Path(filename.strip()).name
        if Path(safe_name).suffix.lower() not in SUPPORTED_ATTACHMENT_EXTENSIONS:
            continue

        body = part.get("body") if isinstance(part.get("body"), dict) else {}
        raw_data = body.get("data")
        attachment_id = body.get("attachmentId")

        try:
            if isinstance(raw_data, str) and raw_data:
                data = _b64url_decode_to_bytes(raw_data)
            elif isinstance(attachment_id, str) and attachment_id:
                data = get_attachment_data(access_token, str(message_id), attachment_id)
            else:
                continue
        except Exception:
            continue

        attachments.append((safe_name, data))

    return attachments


def download_recent_attachments_to_inbox(
    access_token: str,
    *,
    inbox_dir: Path = DEFAULT_INBOX_DIR,
    max_messages: int = 80,
    query: str | None = None,
) -> dict[str, Any]:
    inbox_dir.mkdir(parents=True, exist_ok=True)
    search_query = query or "has:attachment filename:pdf"
    message_ids = list_message_ids(access_token, max_results=max_messages, query=search_query)

    scanned = 0
    downloaded = 0
    errors = 0
    saved_files: list[str] = []

    for message_id in message_ids:
        scanned += 1
        try:
            message = get_message(access_token, message_id)
            attachments = extract_supported_attachments(access_token, message)
            for filename, data in attachments:
                target = _resolve_unique_target(inbox_dir, filename)
                target.write_bytes(data)
                downloaded += 1
                saved_files.append(target.name)
        except Exception:
            errors += 1

    return {
        "query": search_query,
        "messages_scanned": scanned,
        "downloaded_files": downloaded,
        "errors": errors,
        "files": saved_files,
    }


def token_expiry_from_response(token_response: dict[str, Any]) -> datetime | None:
    expires_in = token_response.get("expires_in")
    if expires_in is None:
        return None
    try:
        seconds = int(expires_in)
    except (ValueError, TypeError):
        return None
    return datetime.utcnow() + timedelta(seconds=max(0, seconds - 30))


def _walk_parts(part: dict[str, Any]):
    yield part
    children = part.get("parts")
    if isinstance(children, list):
        for child in children:
            if isinstance(child, dict):
                yield from _walk_parts(child)


def _resolve_unique_target(folder: Path, filename: str) -> Path:
    target = folder / filename
    if not target.exists():
        return target

    stem = target.stem
    suffix = target.suffix
    idx = 1
    while True:
        candidate = folder / f"{stem}_{idx}{suffix}"
        if not candidate.exists():
            return candidate
        idx += 1


def _post_form_json(url: str, payload: dict[str, str]) -> dict[str, Any]:
    encoded = parse.urlencode(payload).encode("utf-8")
    req = request.Request(url, data=encoded, method="POST")
    req.add_header("Content-Type", "application/x-www-form-urlencoded")
    return _open_json(req)


def _get_json(url: str, *, access_token: str, params: dict[str, str] | None = None) -> dict[str, Any]:
    qs = f"?{parse.urlencode(params)}" if params else ""
    req = request.Request(f"{url}{qs}", method="GET")
    req.add_header("Authorization", f"Bearer {access_token}")
    return _open_json(req)


def _open_json(req: request.Request) -> dict[str, Any]:
    try:
        with request.urlopen(req, timeout=20) as response:
            body = response.read().decode("utf-8")
            return json.loads(body) if body else {}
    except error.HTTPError as exc:
        raw = exc.read().decode("utf-8", errors="ignore")
        detail = raw.strip() or str(exc)
        raise GmailOAuthError(detail) from exc
    except error.URLError as exc:
        raise GmailOAuthError(f"No se pudo conectar con Google: {exc.reason}") from exc
    except json.JSONDecodeError as exc:
        raise GmailOAuthError("Respuesta inválida de Google") from exc


def _b64url_encode(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")


def _b64url_decode_to_bytes(value: str) -> bytes:
    padding = "=" * (-len(value) % 4)
    return base64.urlsafe_b64decode(f"{value}{padding}")
