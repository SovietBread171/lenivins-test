import os
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "bot"))
with patch.dict(os.environ, TELEGRAM_BOT_TOKEN="test", SPREADSHEET_ID="test"), patch("gsheets.SheetsClient"):
    import bot


class BotTests(unittest.TestCase):
    def setUp(self):
        bot._RECENT.clear()
        bot.sheets.reset_mock()
        bot.sheets.append_row.return_value = 2
        bot.sheets.append_row.side_effect = None
        self.send = self.enterContext(patch.object(bot, "send"))

    def message(self, text, kind="private"):
        bot.handle_update({"message": {"chat": {"type": kind, "id": 123},
                                      "from": {"username": "private"}, "text": text}})

    def test_only_three_columns(self):
        self.message("=1+1 Demo+tag@example.com demo+tag@example.com")
        row, = bot.sheets.append_row.call_args.args
        self.assertEqual(len(row), 3)
        self.assertEqual(row[0], "=ROW()-1")
        self.assertTrue(row[1].startswith("'"))
        self.assertEqual(row[2], "'Demo+tag@example.com")
        bot.sheets.append_row.assert_called_once()

    def test_invalid(self):
        for text in ["hello", "user@invalid", "a..b@example.com", "x@-abc.com"]:
            self.message(text)
        bot.sheets.append_row.assert_not_called()

    def test_private(self):
        self.message("demo@example.com", "group")
        bot.sheets.append_row.assert_not_called()

    def test_multiple(self):
        self.message("one@example.org, two@example.org.")
        self.assertEqual(bot.sheets.append_row.call_count, 2)

    def test_limit(self):
        self.message(" ".join(f"test{i}@example.org" for i in range(6)))
        bot.sheets.append_row.assert_not_called()
        for i in range(15):
            self.message("test@example.org")
        self.assertEqual(bot.sheets.append_row.call_count, 11)

    def test_stats_private(self):
        bot.sheets.get_values.return_value = [[1, "date", "secret@example.com"]]
        self.message("/stats")
        self.assertNotIn("secret", str(self.send.call_args))

    def test_error_private(self):
        bot.sheets.append_row.side_effect = RuntimeError("secret")
        self.message("test@example.org")
        self.assertNotIn("secret", str(self.send.call_args))
