import sys, unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from trend_alerts import trend_alerts


def pt(mark, oi, carry):
    return {"jup": {"SOL": {"mark": mark, "oi": oi, "carry_long": carry}}, "fund": {}}


class TrendAlerts(unittest.TestCase):
    def test_needs_two_points(self):
        self.assertEqual(trend_alerts([pt(1, 1, 0)]), [])

    def test_quiet(self):
        self.assertEqual(trend_alerts([pt(100, 1000, 0.01), pt(100.5, 1020, 0.011)]), [])

    def test_all_three(self):
        a = trend_alerts([pt(100, 1000, 0.01), pt(103, 1200, 0.02)])
        self.assertEqual(len(a), 3)

    def test_missing_values(self):
        self.assertEqual(trend_alerts([pt(None, None, None), pt(1, 1, 1)]), [])


if __name__ == "__main__":
    unittest.main()
