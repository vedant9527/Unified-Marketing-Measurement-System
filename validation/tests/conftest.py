import json
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
FIXTURES = ROOT / "validation" / "fixtures"
RESULTS = ROOT / "apps" / "web" / "public" / "data" / "results.json"


@pytest.fixture(scope="session")
def oracle():
    return json.loads((FIXTURES / "oracle.json").read_text())


@pytest.fixture(scope="session")
def results():
    return json.loads(RESULTS.read_text())
