"""Regression tests for the semantics of official transaction notes.

The cases below are based on ``region-check-1130/after/合成措辭回歸.json``.
They intentionally exercise the two decisions made from a note separately:

* ``relationship_phrase``/``note_flag`` are the *relationship label* shown in
  the ledger; and
* ``note_reason``/``apply_note`` decide whether the row may be used in a price
  sample.

Negative wording must not become an affirmative relationship or an exclusion.
An affirmative relationship, and unrelated explicit price conditions such as
water damage with a discount, must retain their existing exclusions.
"""

import importlib.util
import re
import sys
import unittest
from pathlib import Path


SCRIPTS = Path(__file__).resolve().parent


def load_script(name, filename):
    """Load a hyphenated production script without changing its file name."""
    spec = importlib.util.spec_from_file_location(name, SCRIPTS / filename)
    module = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    spec.loader.exec_module(module)
    return module


# Keep imports independent of the directory from which unittest is launched.
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))
import map_transaction_notes as NOTES  # noqa: E402

LEDGER = load_script("_map_market_ledger_for_note_tests", "build-map-market-ledger.py")


# Source cases from the supplied synthetic regression file.  The expected
# meaning is recorded here so this test remains runnable with a clean checkout
# and does not depend on a dated evidence directory outside the repository.
NEGATIVE_CASES = (
    ("非親屬間買賣。", "無車位"),
    ("本案不涉及親屬間買賣。", "無車位"),
    ("原申報項目誤勾親屬間買賣，實際無親屬關係。", "無車位"),
    ("非二親等以內關係人間交易。", "無車位"),
    ("二親等以外買賣", "無車位"),
    ("車位價格:0元。", "無車位"),
    ("車位總價中無法拆分個別車位價格。", "車位價與面積均扣除"),
    ("契約書無拆分車位個別價格", "車位價與面積均扣除"),
    # The legacy catalog keywords need the same negative treatment as the
    # complete relationship phrases.
    ("本案非親友間交易。", "無車位"),
    ("本案非員工關係間交易。", "無車位"),
    ("本案非共有人間交易。", "無車位"),
    ("本案非特殊關係交易。", "無車位"),
    ("若為親屬間買賣，應據實登錄。", "無車位"),
    ("親屬間買賣；該項誤勾，實際無親屬關係。", "無車位"),
    ("是否親屬間買賣仍待確認。", "無車位"),
    ("親友間交易，該欄係誤勾", "無車位"),
)


AFFIRMATIVE_RELATION_CASES = (
    "二等親間實際買賣，有支付價款",
    "二親等間買賣，誤勾車位欄",
    "本買賣案件係屬三親等間特殊交易，其交易價格可能異於市場正常交易價格。",
    "親友間交易",
    "員工間交易",
    "共有人間買賣",
    "特殊關係交易",
    # An out-of-degree qualifier must not erase a separate affirmative
    # relationship mention in the same clause.
    "二親等以外之親友交易買賣",
    "親友、員工、共有人或其他特殊關係間之交易；",
    "親屬間買賣誤勾，實際為共有人間交易。",
    "非關係人間交易；另有二親等間買賣。",
    "共有人間交易，非親屬間買賣。",
)


# These are explicit price/rights conditions, but are deliberately not
# relationship labels.  They must still be excluded from the price sample.
OTHER_SPECIAL_CASES = (
    "本案有漏水折讓。",
    "基地承租土地使用。",
    "本案含未保存建物。",
)


LEGACY_RELATION_PATTERN = re.compile(r"親友|員工|共有人|特殊關係")


def transaction(note, parking_mode="無車位"):
    """Return the smallest normal residential transaction accepted by apply_note."""
    return {
        "notes": note,
        "parkingMode": parking_mode,
        "saleTarget": "房地(土地+建物)",
        "saleParts": "土地1建物1",
        "exclusionReason": "",
        "eligible": True,
        "unitWan": 25.0,
    }


class NegativeWordingTests(unittest.TestCase):
    def test_negative_and_non_special_notes_have_no_relationship_label(self):
        """Negative/zero-car wording is not evidence of a special relationship."""
        for note, parking_mode in NEGATIVE_CASES:
            with self.subTest(note=note):
                self.assertEqual(NOTES.relationship_phrase(note), "")
                self.assertEqual(NOTES.note_reason(note, parking_mode), "")
                self.assertNotIn("特殊關係", LEDGER.note_flag(note, parking_mode == "無車位"))

    def test_negative_and_non_special_notes_remain_eligible(self):
        """apply_note must not turn a negative statement into an exclusion."""
        for note, parking_mode in NEGATIVE_CASES:
            with self.subTest(note=note):
                row = transaction(note, parking_mode)
                self.assertEqual(NOTES.apply_note(row), [])
                self.assertTrue(row["eligible"])
                self.assertEqual(row["unitWan"], 25.0)
                self.assertEqual(row["exclusionReason"], "")

    def test_legacy_catalog_keywords_skip_disclaimed_mentions(self):
        """The old keyword pre-filter must use the same relation context."""
        for note, token in (
            ("本案非親友間交易。", "親友"),
            ("本案非員工關係間交易。", "員工"),
            ("本案非共有人間交易。", "共有人"),
            ("本案非特殊關係交易。", "特殊關係"),
        ):
            with self.subTest(note=note):
                self.assertIsNone(NOTES.catalog_special_match(LEGACY_RELATION_PATTERN, note))
                self.assertNotIn("特殊關係", LEDGER.note_flag(note, True))

        for note, token in (
            ("親友間交易", "親友"),
            ("員工間交易", "員工"),
            ("共有人間買賣", "共有人"),
            ("特殊關係交易", "特殊關係"),
        ):
            with self.subTest(note=note):
                match = NOTES.catalog_special_match(LEGACY_RELATION_PATTERN, note)
                self.assertIsNotNone(match)
                self.assertEqual(match[0], token)


class AffirmativeAndConditionTests(unittest.TestCase):
    def test_affirmative_relationship_is_labeled_and_excluded(self):
        """An affirmative relationship remains both visibly tagged and ineligible."""
        for note in AFFIRMATIVE_RELATION_CASES:
            with self.subTest(note=note):
                phrase = NOTES.relationship_phrase(note)
                self.assertTrue(phrase)
                reason = NOTES.note_reason(note, "無車位")
                self.assertIn("原備註明載特殊關係交易：", reason)
                self.assertIn(phrase, reason)
                self.assertIn("特殊關係", LEDGER.note_flag(note, True))

                row = transaction(note)
                reasons = NOTES.apply_note(row)
                self.assertIn(reason, reasons)
                self.assertFalse(row["eligible"])
                self.assertIsNone(row["unitWan"])
                self.assertIn(reason, row["exclusionReason"])

    def test_other_explicit_special_conditions_exclude_without_relationship_tag(self):
        """Price/rights anomalies stay excluded without being mislabeled as relationships."""
        for note in OTHER_SPECIAL_CASES:
            with self.subTest(note=note):
                self.assertEqual(NOTES.relationship_phrase(note), "")
                reason = NOTES.note_reason(note, "無車位")
                self.assertTrue(reason)
                self.assertNotIn("特殊關係", LEDGER.note_flag(note, True))

                row = transaction(note)
                reasons = NOTES.apply_note(row)
                self.assertIn(reason, reasons)
                self.assertFalse(row["eligible"])
                self.assertIsNone(row["unitWan"])


class StoredRelationshipTests(unittest.TestCase):
    def test_stale_relationship_exclusions_require_rebuilding_original_rows(self):
        """Old affirmative labels on negative notes must not survive a replay."""
        for note, exclusion in (
            ("非親友交易。", "特殊交易註記：親友"),
            ("二親等以外買賣", "原備註明載特殊關係交易：二親等以外買賣"),
        ):
            with self.subTest(note=note):
                row = {
                    "transactionId": "regression-stale-1",
                    "notes": note,
                    "exclusionReason": exclusion,
                }
                with self.assertRaisesRegex(ValueError, "Superseded relationship exclusion"):
                    NOTES.check_stored_relationship(row)

    def test_other_price_reason_remains_excluded_when_relationship_is_negative(self):
        """A stale relation is rejected, but a valid independent reason still excludes."""
        stale = {
            "transactionId": "regression-stale-2",
            "notes": "非親友交易；漏水折讓",
            "exclusionReason": "特殊交易註記：親友；原備註明載漏水與價款折讓",
        }
        with self.assertRaisesRegex(ValueError, "Superseded relationship exclusion"):
            NOTES.check_stored_relationship(stale)

        row = transaction(stale["notes"])
        reasons = NOTES.apply_note(row)
        self.assertEqual(reasons, ["原備註明載漏水與價款折讓"])
        self.assertFalse(row["eligible"])
        self.assertIsNone(row["unitWan"])

    def test_affirmative_relationship_does_not_drop_an_existing_other_reason(self):
        row = transaction("親友間交易；漏水折讓")
        row["exclusionReason"] = "原備註明載漏水與價款折讓"
        NOTES.check_stored_relationship({
            "transactionId": "regression-live-1",
            "notes": row["notes"],
            "exclusionReason": "原備註明載特殊關係交易：親友；" + row["exclusionReason"],
        })
        NOTES.apply_note(row)
        self.assertFalse(row["eligible"])
        self.assertIsNone(row["unitWan"])
        self.assertIn("原備註明載特殊關係交易：親友間交易", row["exclusionReason"])
        self.assertIn("原備註明載漏水與價款折讓", row["exclusionReason"])


if __name__ == "__main__":
    unittest.main()
