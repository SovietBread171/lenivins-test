#!/usr/bin/env python3
"""Приём тестовых email через Telegram и запись в Google Sheets."""
from __future__ import annotations

import http.client
import json
import logging
import os
import re
import signal
import socket
import ssl
import sys
import time
from datetime import datetime
from zoneinfo import ZoneInfo

from gsheets import SheetsClient

BASE_DIR = os.path.dirname(os.path.abspath(__file__))


def _load_env_file() -> None:
    """При ручном запуске на сервере (без systemd) подхватываем bot.env рядом со скриптом."""
    if os.environ.get("TELEGRAM_BOT_TOKEN"):
        return
    try:
        with open(os.path.join(BASE_DIR, "bot.env"), encoding="utf-8") as fh:
            for line in fh:
                line = line.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                key, value = line.split("=", 1)
                os.environ.setdefault(key.strip(), value.strip())
    except OSError:
        pass


_load_env_file()
TOKEN = os.environ["TELEGRAM_BOT_TOKEN"]
SPREADSHEET_ID = os.environ["SPREADSHEET_ID"]
SHEET_NAME = os.environ.get("SHEET_NAME", "Задача 2")
SA_PATH = os.environ.get("SERVICE_ACCOUNT_PATH", os.path.join(BASE_DIR, "service-account.json"))
OFFSET_FILE = os.path.join(BASE_DIR, "state.json")

TG_HOST = "api.telegram.org"
# Сначала пробуем рабочие адреса, в конце — обычный DNS.
TG_IPS = ["149.154.167.220", "149.154.167.191", "149.154.167.197", "149.154.175.50", "149.154.167.50"]
GOOD_IP: str | None = None

EMAIL_RE = re.compile(
    r"(?<![\w.%+@-])[A-Za-z0-9_%+-]+(?:\.[A-Za-z0-9_%+-]+)*@"
    r"(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+"
    r"[A-Za-z]{2,63}(?![\w@-]|\.\w)"
)
_RECENT: dict[int, list[float]] = {}


def allow_message(chat_id: int) -> bool:
    now = time.monotonic()
    if len(_RECENT) >= 2048:
        for key in list(_RECENT):
            if _RECENT[key][-1] <= now - 60:
                del _RECENT[key]
        if chat_id not in _RECENT and len(_RECENT) >= 2048:
            return False
    times = [t for t in _RECENT.get(chat_id, []) if t > now - 60]
    if len(times) >= 12:
        return False
    _RECENT[chat_id] = times + [now]
    return True


MSK = ZoneInfo("Europe/Moscow")

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(message)s",
    datefmt="%Y-%m-%d %H:%M:%S",
    stream=sys.stdout,
)
log = logging.getLogger("lenivins-bot")

sheets = SheetsClient(SA_PATH, SPREADSHEET_ID, SHEET_NAME)
_running = True


# --------------------------------------------------------------------------- Telegram

class PinnedHTTPSConnection(http.client.HTTPSConnection):
    """HTTPS-соединение с конкретным IP, но с правильным SNI/проверкой имени."""

    def __init__(self, host: str, ip: str, timeout: float = 30.0):
        super().__init__(host, timeout=timeout, context=ssl.create_default_context())
        self._pinned_ip = ip

    def connect(self) -> None:  # type: ignore[override]
        sock = socket.create_connection((self._pinned_ip, self.port), self.timeout)
        self.sock = self._context.wrap_socket(sock, server_hostname=self.host)


def _tg_request(method: str, params: dict, ip: str | None, timeout: float) -> dict:
    path = f"/bot{TOKEN}/{method}"
    body = json.dumps(params).encode()
    headers = {"Content-Type": "application/json", "Content-Length": str(len(body))}
    if ip:
        conn: http.client.HTTPSConnection = PinnedHTTPSConnection(TG_HOST, ip, timeout=timeout)
    else:
        conn = http.client.HTTPSConnection(TG_HOST, timeout=timeout, context=ssl.create_default_context())
    try:
        conn.request("POST", path, body=body, headers=headers)
        resp = conn.getresponse()
        raw = resp.read().decode(errors="replace")
    finally:
        conn.close()
    try:
        data = json.loads(raw)
    except json.JSONDecodeError:
        raise RuntimeError(f"не-JSON ответ Telegram (HTTP {resp.status}): {raw[:120]}")
    if not data.get("ok"):
        raise RuntimeError(f"Telegram error: {data.get('description') or raw[:120]}")
    return data


def tg_call(method: str, params: dict | None = None, timeout: float = 30.0) -> dict:
    """Вызов метода Bot API с перебором доступных IP."""
    global GOOD_IP
    params = params or {}
    candidates: list[str | None] = []
    if GOOD_IP:
        candidates.append(GOOD_IP)
    candidates += [ip for ip in TG_IPS if ip != GOOD_IP]
    candidates.append(None)  # обычный DNS — на случай, если блокировку снимут

    last_error: Exception | None = None
    for ip in candidates:
        try:
            result = _tg_request(method, params, ip, timeout)
            if ip and ip != GOOD_IP:
                GOOD_IP = ip
                log.info("Telegram API доступен через IP %s", ip)
            return result
        except Exception as exc:  # noqa: BLE001 — пробуем следующий адрес
            last_error = exc
    raise RuntimeError(f"Telegram недоступен ни по одному адресу: {last_error}")


def send(chat_id: int, text: str, reply_to: int | None = None) -> None:
    """Отправляет ответ. Если Telegram не принял HTML-разметку — повторяет простым текстом."""
    base = {"chat_id": chat_id, "disable_web_page_preview": True}
    if reply_to:
        base["reply_to_message_id"] = reply_to
        base["allow_sending_without_reply"] = True

    try:
        tg_call("sendMessage", dict(base, text=text, parse_mode="HTML"))
        return
    except Exception as exc:  # noqa: BLE001
        log.warning("HTML-ответ не отправлен (%s), пробую простым текстом", exc)

    plain = re.sub(r"<[^>]+>", "", text)
    try:
        tg_call("sendMessage", dict(base, text=plain))
    except Exception as exc:  # noqa: BLE001
        log.error("Ошибка отправки (%s)", type(exc).__name__)


# --------------------------------------------------------------------------- состояние

def load_offset() -> int:
    try:
        with open(OFFSET_FILE, encoding="utf-8") as fh:
            return int(json.load(fh).get("offset", 0))
    except (OSError, ValueError, json.JSONDecodeError):
        return 0


def save_offset(offset: int) -> None:
    tmp = OFFSET_FILE + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump({"offset": offset}, fh)
    os.replace(tmp, OFFSET_FILE)


# --------------------------------------------------------------------------- логика

def append_email(email: str, when: str) -> int:
    # Только фиксированная формула. Обе строки передаём в Sheets как текст.
    return sheets.append_row(["=ROW()-1", "'" + when, "'" + email])


WELCOME = (
    "👋 <b>Привет!</b> Это бот-накопитель e-mail для тестового задания.\n\n"
    "Таблица публичная. Пришлите только тестовый e-mail, например demo@example.com — он появится в Google Таблице на листе «Задача 2».\n"
    "Можно прислать и текст с несколькими адресами: до 5 адресов за раз.\n\n"
    "Команды: /stats — сколько адресов уже в таблице, /whoami — ваш chat id."
)


def handle_update(update: dict) -> None:
    message = update.get("message")
    if not message:
        return

    chat = message.get("chat") or {}
    chat_id = chat.get("id")
    if chat_id is None:
        return

    text = message.get("text") or message.get("caption") or ""
    if chat.get("type") != "private" or not allow_message(chat_id):
        return

    if not text:
        send(chat_id, "Пришлите, пожалуйста, e-mail текстом — например <code>client@example.com</code>.")
        return

    if text.startswith("/start") or text.startswith("/help"):
        send(chat_id, WELCOME)
        return

    if text.startswith("/stats"):
        try:
            rows = [r for r in sheets.get_values("A2:C") if len(r) > 2 and r[2]]
            if rows:
                send(chat_id, f"📊 Адресов в таблице: {len(rows)}")
            else:
                send(chat_id, "📊 В таблице пока нет ни одного адреса. Пришлите первый 🙂")
        except Exception as exc:  # noqa: BLE001
            log.warning("Не удалось прочитать таблицу для /stats: %s", exc)
            send(chat_id, "Не смог прочитать таблицу, попробуйте позже.")
        return

    if text.startswith("/whoami"):
        send(chat_id, f"Ваш chat id: <code>{chat_id}</code>")
        return

    emails: list[str] = []
    seen_emails: set[str] = set()
    for match in EMAIL_RE.findall(text):
        cleaned = match.strip(".,;:()")          # сохраняем регистр так, как его прислали
        key = cleaned.lower()
        if cleaned and key not in seen_emails:   # дубли внутри сообщения отсекаем без учёта регистра
            seen_emails.add(key)
            emails.append(cleaned)

    if not emails:
        log.info("E-mail в сообщении не найден, отвечаю подсказкой")
        send(
            chat_id,
            "Не нашёл в сообщении e-mail. Пришлите адрес вида <code>client@example.com</code>.",
            reply_to=message.get("message_id"),
        )
        return

    if len(emails) > 5 or any(len(e) > 254 or len(e.split("@")[0]) > 64 for e in emails):
        send(chat_id, "Проверьте длину адресов и отправьте до пяти за один раз.")
        return

    now = datetime.now(MSK).strftime("%d.%m.%Y %H:%M:%S")
    saved: list[str] = []
    last_row = 0
    for email in emails:
        try:
            last_row = append_email(email, now)
            saved.append(email)
        except Exception as exc:
            log.error("Ошибка записи в Sheets (%s)", type(exc).__name__)
            send(chat_id, "Не удалось подтвердить запись. Проверьте таблицу перед повторной отправкой.")

    if not saved:
        return

    if len(saved) == 1:
        reply = f"✅ Записал: <code>{saved[0]}</code>"
    else:
        reply = "✅ Записал:\n" + "\n".join(f"• <code>{e}</code>" for e in saved)
    if last_row:
        reply += f"\n\nВсего строк в таблице: {max(last_row - 1, 1)}"
    send(chat_id, reply, reply_to=message.get("message_id"))


PROFILE = {
    "name": "iloyou",
    "short_description": "Принимает e-mail и пишет его в Google Таблицу",
    "description": (
        "Бот для тестового задания LENIVINS.AI (Задача №2).\n\n"
        "Пришлите тестовый e-mail, например demo@example.com. "
        "Он появится на общедоступном листе «Задача 2» вместе с номером и временем. "
        "Не отправляйте реальные персональные данные."
    ),
    "commands": [
        {"command": "start", "description": "Что делает этот бот"},
        {"command": "stats", "description": "Сколько адресов уже в таблице"},
        {"command": "whoami", "description": "Показать мой chat id"},
    ],
}


def setup_profile() -> int:
    """Оформляет профиль бота: имя, описания и меню команд."""
    code = 0
    for method, payload in [
        ("setMyName", {"name": PROFILE["name"]}),
        ("setMyShortDescription", {"short_description": PROFILE["short_description"]}),
        ("setMyDescription", {"description": PROFILE["description"]}),
        ("setMyCommands", {"commands": PROFILE["commands"]}),
    ]:
        try:
            tg_call(method, payload)
            log.info("%s — ок", method)
        except Exception as exc:  # noqa: BLE001
            code = 1
            log.error("%s — ошибка: %s", method, exc)
    # контрольное чтение
    for method in ("getMyName", "getMyShortDescription", "getMyDescription", "getMyCommands"):
        try:
            log.info("%s → %s", method, tg_call(method))
        except Exception as exc:  # noqa: BLE001
            code = 1
            log.error("%s — ошибка чтения: %s", method, exc)
    return code


def _stop(signum, _frame):
    global _running
    log.info("Получен сигнал %s, завершаю работу", signum)
    _running = False


def main() -> None:
    if "--setup-profile" in sys.argv[1:]:
        raise SystemExit(setup_profile())

    signal.signal(signal.SIGTERM, _stop)
    signal.signal(signal.SIGINT, _stop)

    me = tg_call("getMe")["result"]
    log.info("Старт: @%s (id %s), таблица %s, лист «%s»", me.get("username"), me.get("id"), SPREADSHEET_ID, SHEET_NAME)

    # самопроверка доступа к таблице ещё до первого сообщения
    try:
        header = sheets.get_values("A1:C1")
        if header and header[0]:
            log.info("Доступ к листу «%s» есть, шапка: %s", SHEET_NAME, " | ".join(header[0])[:140])
        else:
            log.warning("Лист «%s» пуст или недоступен — проверьте права сервис-аккаунта", SHEET_NAME)
    except Exception as exc:  # noqa: BLE001
        log.error("Нет доступа к таблице на старте: %s", exc)

    offset = load_offset()
    if offset:
        log.info("Продолжаю с offset=%s", offset)

    while _running:
        try:
            data = tg_call(
                "getUpdates",
                {"offset": offset, "timeout": 30, "allowed_updates": ["message"]},
                timeout=45,
            )
            for update in data.get("result", []):
                offset = int(update["update_id"]) + 1
                try:
                    handle_update(update)
                except Exception:  # noqa: BLE001 — одно сообщение не должно ронять бота
                    log.exception("Ошибка обработки update %s", update.get("update_id"))
                save_offset(offset)
        except Exception as exc:  # noqa: BLE001
            log.warning("Ошибка polling: %s", exc)
            time.sleep(5)

    log.info("Бот остановлен")


if __name__ == "__main__":
    main()
