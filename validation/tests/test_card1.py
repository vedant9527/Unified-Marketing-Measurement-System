"""Reproduces the story's card 1 numbers from the exported data."""
import json
from pathlib import Path

import numpy as np

FIXTURES = Path(__file__).resolve().parents[1] / "fixtures"


def test_card1_claimed_and_answer_key(results):
    key = json.loads((FIXTURES / "brand-harvest-answer-key.json").read_text())
    digital = [i for i, k in enumerate(key["kinds"]) if k == "digital"]
    claimed = sum(key["platformReported"][i] for i in digital)
    truth = sum(key["contribution"][i] for i in digital)
    card = results["story"]["card1"]
    np.testing.assert_allclose(card["claimed"], claimed, rtol=1e-3)
    np.testing.assert_allclose(card["truth"], truth, rtol=1e-3)
    assert claimed > truth, "platforms over-claim in Brand Harvest"
    m = card["model"]
    assert m["p05"] <= m["p50"] <= m["p95"]


def test_story_seed_matches_fixture(results):
    key = json.loads((FIXTURES / "brand-harvest-answer-key.json").read_text())
    story = next(s for s in results["scenarios"] if s["id"] == results["story"]["scenario"])
    assert story["seed"] == key["seed"]
