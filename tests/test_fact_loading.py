import importlib.util
import json
import os
from pathlib import Path
from types import SimpleNamespace
from unittest import TestCase, main
from unittest.mock import MagicMock, patch

ROOT = Path(__file__).resolve().parents[1]
os.environ.setdefault("MISTRAL_API_KEY", "test-key")


class FactLoadingTests(TestCase):
    def test_startup_loads_facts_from_json_file(self):
        expected_facts = json.loads((ROOT / "facts.json").read_text(encoding="utf-8"))
        fake_client = MagicMock()
        fake_client.embeddings.create.side_effect = lambda *, model, inputs: SimpleNamespace(
            data=[SimpleNamespace(embedding=[1.0, 0.0]) for _ in inputs]
        )
        previous_cwd = Path.cwd()
        os.chdir(ROOT)
        try:
            with patch("mistralai.client.Mistral", return_value=fake_client):
                spec = importlib.util.spec_from_file_location(
                    "server_facts_under_test", ROOT / "server.py"
                )
                module = importlib.util.module_from_spec(spec)
                spec.loader.exec_module(module)
        finally:
            os.chdir(previous_cwd)

        self.assertEqual(module.FACTS, expected_facts)
        fake_client.embeddings.create.assert_called_once_with(
            model=module.EMBEDDING_MODEL,
            inputs=expected_facts,
        )


if __name__ == "__main__":
    main()
