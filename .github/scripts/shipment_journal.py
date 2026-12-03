"""Signed dispatch checkpoints in the existing private shop mailbox."""
import base64
import hashlib
import hmac
import imaplib
import json
import os
import ssl
import sys
from mail_to_telegram import MAILBOX, checked, uids

FOLDER = "Teplo-Shipping-State"


def signed(payload):
    key = os.environ["TELEGRAM_BOT_TOKEN"].encode()
    return hmac.new(key, b"shipping-journal/v1:" + payload, hashlib.sha256).hexdigest().encode()


def run():
    cmd = json.load(sys.stdin)
    with imaplib.IMAP4_SSL("imap.x-mail.ru", ssl_context=ssl.create_default_context(), timeout=20) as mail:
        password = os.environ["TEPLO_MAIL_PASSWORD"]
        if b"AUTH=PLAIN" in mail.capabilities:
            checked(mail.authenticate("PLAIN", lambda _: b"\0"+MAILBOX.encode()+b"\0"+password.encode()), "login")
        else:
            checked(mail.login(MAILBOX, password), "login")
        if not any(checked(mail.list('""', FOLDER), "folders")):
            checked(mail.create(FOLDER), "create journal")
        checked(mail.select(FOLDER), "select journal")
        ids = uids(mail.uid("SEARCH", None, "ALL"))
        if cmd["action"] == "read":
            if not ids:
                print("{}")
                return
            data = checked(mail.uid("FETCH", str(ids[-1]), "(BODY.PEEK[TEXT])"), "read journal")
            record = next(part[1] for part in data if isinstance(part, tuple)).strip()
            signature, encoded = record.split(b" ", 1)
            payload = base64.b64decode(b"".join(encoded.split()), validate=True)
            if not hmac.compare_digest(signed(payload), signature):
                raise ValueError("Invalid journal")
            print(payload.decode("ascii"))
            return
        if cmd["action"] != "save":
            raise ValueError("Unknown command")
        payload = json.dumps(cmd["state"], ensure_ascii=True, separators=(",", ":")).encode("ascii")
        encoded = base64.encodebytes(payload).replace(b"\n", b"\r\n")
        msg = b"Subject: Teplo dispatch checkpoint\r\n\r\n" + signed(payload) + b" " + encoded
        checked(mail.append(FOLDER, r"(\Seen)", None, msg), "save journal")
        if len(ids) > 2 and b"UIDPLUS" in mail.capabilities:
            obsolete = ",".join(str(uid) for uid in ids[:-2])
            checked(mail.uid("STORE", obsolete, "+FLAGS.SILENT", r"(\Deleted)"), "retire old journal")
            checked(mail.uid("EXPUNGE", obsolete), "compact journal")


if __name__ == "__main__":
    try:
        run()
    except Exception as exc:
        sys.exit("Shipping journal unavailable (" + type(exc).__name__ + ").")
