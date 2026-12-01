"""Notify the shop's Telegram chat about new inbox mail without marking it read."""

import imaplib
import json
import os
import re
import ssl
import sys
import time
import unicodedata
from email import policy
from email.parser import BytesHeaderParser
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

MAILBOX = "zakaz@mv-teplo.ru"
WEBMAIL = "https://mail.x-mail.ru/"
STATE_FOLDER = "Teplo-Telegram-State"
STATE_TAG = "X-Teplo-Checkpoint"
BATCH_SIZE = 30


class SetupError(Exception):
    """Contains only messages safe for the public Actions log."""


def checked(result, operation):
    status, data = result
    if status != "OK":
        raise SetupError(f"IMAP operation failed: {operation}.")
    return data


def uids(result):
    data = checked(result, "search")
    return sorted(map(int, (data[0] or b"").split()))


def fetch_headers(mail, uid, fields):
    response = mail.uid("FETCH", str(uid), f"(BODY.PEEK[HEADER.FIELDS ({fields})])")
    data = checked(response, "read headers")
    for item in data:
        if isinstance(item, tuple):
            return BytesHeaderParser(policy=policy.default).parsebytes(item[1])
    return None  # The message may have been moved since SEARCH.


def read_checkpoint(mail):
    folders = checked(mail.list('""', STATE_FOLDER), "find checkpoint folder")
    if not any(folders):
        checked(mail.create(STATE_FOLDER), "create checkpoint folder")
    checked(mail.select(STATE_FOLDER), "open checkpoint folder")
    ids = uids(mail.uid("SEARCH", None, "HEADER", STATE_TAG, '"v1"'))
    if not ids:
        return None
    headers = fetch_headers(mail, ids[-1], "X-Teplo-Position")
    value = str(headers.get("X-Teplo-Position", "")) if headers else ""
    if not re.fullmatch(r"[1-9]\d* \d+", value):
        raise SetupError("Invalid checkpoint in the mailbox.")
    if len(ids) > 1 and b"UIDPLUS" in b" ".join(checked(mail.capability(), "read capabilities")).upper().split():
        # Expunge only our obsolete checkpoints, never messages in the inbox.
        old = ",".join(str(uid) for uid in ids[:-1])
        checked(mail.uid("STORE", old, "+FLAGS.SILENT", r"(\Deleted)"), "retire checkpoints")
        checked(mail.uid("EXPUNGE", old), "remove retired checkpoints")
    return tuple(map(int, value.split()))


def save_checkpoint(mail, validity, uid):
    message = (
        "From: Teplo <zakaz@mv-teplo.ru>\r\n"
        "Subject: Telegram notification checkpoint\r\n"
        f"{STATE_TAG}: v1\r\nX-Teplo-Position: {validity} {uid}\r\n\r\n"
        "Internal notification state.\r\n"
    )
    checked(mail.append(STATE_FOLDER, r"(\Seen)", None, message.encode("ascii")), "save checkpoint")


def mailbox_number(mail, field):
    _, data = mail.response(field)
    if not data or not data[0] or not data[0].isdigit():
        raise SetupError(f"Mail server did not return {field}.")
    return int(data[0])


def display_header(value, default):
    value = str(value or "")
    text = "".join(ch for ch in value if unicodedata.category(ch) != "Cf")
    return " ".join(text.split())[:300] or default


def poll(mail, notify):
    checkpoint = read_checkpoint(mail)
    checked(mail.select("INBOX", readonly=True), "open inbox")
    validity = mailbox_number(mail, "UIDVALIDITY")
    last_at_open = mailbox_number(mail, "UIDNEXT") - 1
    if checkpoint is None or checkpoint[0] != validity:
        notice = (
            "Уведомления Teplo подключены."
            if checkpoint is None else "Почтовый сервер обновил нумерацию входящих."
        )
        notify(f"{notice}\nНовые письма на {MAILBOX} будут приходить в этот чат.")
        save_checkpoint(mail, validity, last_at_open)
        return
    last_sent = checkpoint[1]
    if last_at_open <= last_sent:
        return
    new_ids = uids(mail.uid("SEARCH", None, "UID", f"{last_sent + 1}:{last_at_open}"))
    for uid in new_ids[:BATCH_SIZE]:
        headers = fetch_headers(mail, uid, "FROM SUBJECT")
        if headers is not None:
            sender = display_header(headers.get("From"), "не указан")
            subject = display_header(headers.get("Subject"), "без темы")
            notify(f"✉️ Новое письмо на {MAILBOX}\nОт: {sender}\nТема: {subject}")
        save_checkpoint(mail, validity, uid)
    if not new_ids:
        save_checkpoint(mail, validity, last_at_open)


def telegram(token, chat_id):
    def call(method, payload, retry_rate_limit=True):
        request = Request(
            f"https://api.telegram.org/bot{token}/{method}",
            data=json.dumps(payload).encode(),
            headers={"Content-Type": "application/json"},
        )
        try:
            with urlopen(request, timeout=20) as response:
                result = json.load(response)
        except HTTPError as exc:
            if exc.code == 429 and retry_rate_limit:
                delay = json.load(exc).get("parameters", {}).get("retry_after")
                if isinstance(delay, int) and 0 < delay <= 30:
                    time.sleep(delay)
                    return call(method, payload, retry_rate_limit=False)
            raise SetupError(f"Telegram {method} returned HTTP {exc.code}.") from None
        except (URLError, TimeoutError, ValueError):
            raise SetupError(f"Telegram {method} could not be confirmed.") from None
        if not result.get("ok"):
            raise SetupError(f"Telegram rejected {method}.")
        return result["result"]

    if call("getMe", {}).get("username", "").lower() != "mv_teplo_bot":
        raise SetupError("TELEGRAM_BOT_TOKEN must belong to @mv_teplo_bot.")

    def notify(message):
        call("sendMessage", {
            "chat_id": chat_id,
            "text": message,
            "link_preview_options": {"is_disabled": True},
            "reply_markup": {"inline_keyboard": [[{"text": "Открыть почту", "url": WEBMAIL}]]},
        })
    return notify


def main():
    required = ("TEPLO_MAIL_PASSWORD", "TELEGRAM_BOT_TOKEN", "TELEGRAM_CHAT_ID")
    missing = [key for key in required if not os.environ.get(key)]
    if missing:
        detail = "Missing GitHub Actions secrets: " + ", ".join(missing)
        if os.environ.get("GITHUB_EVENT_NAME") in ("schedule", "push"):
            print(f"::notice::{detail}")
            return
        raise SetupError(detail)
    notify = telegram(os.environ["TELEGRAM_BOT_TOKEN"], os.environ["TELEGRAM_CHAT_ID"])
    with imaplib.IMAP4_SSL("imap.x-mail.ru", 993, ssl_context=ssl.create_default_context(), timeout=25) as mail:
        password = os.environ["TEPLO_MAIL_PASSWORD"]
        if b"AUTH=PLAIN" in mail.capabilities:
            credentials = b"\0" + MAILBOX.encode() + b"\0" + password.encode()
            checked(mail.authenticate("PLAIN", lambda _: credentials), "login")
        else:
            checked(mail.login(MAILBOX, password), "login")
        poll(mail, notify)
    print("Mailbox check completed.")


if __name__ == "__main__":
    try:
        main()
    except SetupError as exc:
        sys.exit(str(exc))
    except Exception as exc:
        # HTTP exceptions can contain the bot token; mail exceptions can include headers.
        sys.exit(f"Mailbox check failed ({type(exc).__name__}).")
