"""Минимальный клиент Google Sheets API на сервис-аккаунте.

Работает на одной стандартной библиотеке: JWT (RS256) подписывается либо
модулем cryptography (если он установлен), либо утилитой openssl.
"""
from __future__ import annotations

import atexit
import base64
import json
import os
import subprocess
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request

try:  # быстрый путь
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import padding
    _HAS_CRYPTO = True
except Exception:  # noqa: BLE001 — на сервере cryptography нет, это нормально
    _HAS_CRYPTO = False

TOKEN_URL = "https://oauth2.googleapis.com/token"
SHEETS_API = "https://sheets.googleapis.com/v4/spreadsheets"
SCOPE = "https://www.googleapis.com/auth/spreadsheets"


def _b64url(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


class SheetsClient:
    def __init__(self, service_account_path: str, spreadsheet_id: str, sheet_name: str):
        self.spreadsheet_id = spreadsheet_id
        self.sheet_name = sheet_name
        with open(service_account_path, encoding="utf-8") as fh:
            self._sa = json.load(fh)

        self._key = None
        self._key_path = None
        if _HAS_CRYPTO:
            self._key = serialization.load_pem_private_key(self._sa["private_key"].encode(), password=None)
        else:
            # openssl умеет подписывать только файлом — кладём ключ во временный файл 0600
            fd, path = tempfile.mkstemp(prefix="sa-key-", suffix=".pem")
            os.fchmod(fd, 0o600)
            with os.fdopen(fd, "w", encoding="utf-8") as fh:
                fh.write(self._sa["private_key"])
            self._key_path = path
            atexit.register(lambda p=path: os.path.exists(p) and os.unlink(p))

        self._token = None
        self._token_expires = 0.0

    # ---------- подпись ----------
    def _sign(self, data: bytes) -> bytes:
        if self._key is not None:
            return self._key.sign(data, padding.PKCS1v15(), hashes.SHA256())
        proc = subprocess.run(
            ["openssl", "dgst", "-sha256", "-sign", self._key_path],
            input=data, capture_output=True, timeout=30,
        )
        if proc.returncode != 0 or not proc.stdout:
            raise RuntimeError("openssl не смог подписать JWT: " + proc.stderr.decode(errors="replace")[:200])
        return proc.stdout

    # ---------- авторизация ----------
    def _access_token(self) -> str:
        if self._token and time.time() < self._token_expires - 60:
            return self._token

        now = int(time.time())
        header = _b64url(json.dumps({"alg": "RS256", "typ": "JWT"}, separators=(",", ":")).encode())
        claims = {
            "iss": self._sa["client_email"],
            "scope": SCOPE,
            "aud": TOKEN_URL,
            "iat": now,
            "exp": now + 3600,
        }
        payload = _b64url(json.dumps(claims, separators=(",", ":")).encode())
        signing_input = f"{header}.{payload}".encode()
        assertion = f"{header}.{payload}.{_b64url(self._sign(signing_input))}"

        body = urllib.parse.urlencode(
            {"grant_type": "urn:ietf:params:oauth:grant-type:jwt-bearer", "assertion": assertion}
        ).encode()
        req = urllib.request.Request(TOKEN_URL, data=body, method="POST")
        with urllib.request.urlopen(req, timeout=30) as resp:
            data = json.load(resp)
        self._token = data["access_token"]
        self._token_expires = time.time() + int(data.get("expires_in", 3600))
        return self._token

    # ---------- запросы ----------
    def _request(self, method: str, url: str, payload=None):
        data = json.dumps(payload).encode() if payload is not None else None
        req = urllib.request.Request(url, data=data, method=method)
        req.add_header("Authorization", "Bearer " + self._access_token())
        if data:
            req.add_header("Content-Type", "application/json")
        with urllib.request.urlopen(req, timeout=45) as resp:
            body = resp.read().decode()
        return json.loads(body) if body else {}

    def _range(self, cells: str) -> str:
        return urllib.parse.quote(f"'{self.sheet_name}'!{cells}", safe="")

    # ---------- операции ----------
    def append_row(self, values: list) -> int:
        """Дописывает строку в конец листа. Возвращает номер добавленной строки (с 1)."""
        url = (
            f"{SHEETS_API}/{self.spreadsheet_id}/values/{self._range('A1')}:append"
            "?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS"
        )
        result = self._request("POST", url, {"values": [values]})
        updated = result.get("updates", {}).get("updatedRange", "")
        tail = updated.rsplit("!", 1)[-1]
        digits = "".join(ch for ch in tail.split(":")[0] if ch.isdigit())
        return int(digits) if digits else 0

    def get_values(self, cells: str) -> list:
        url = f"{SHEETS_API}/{self.spreadsheet_id}/values/{self._range(cells)}"
        return self._request("GET", url).get("values", [])
