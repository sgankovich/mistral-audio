import asyncio
import importlib.util
import json
import os
import tempfile
from pathlib import Path
from types import SimpleNamespace
from unittest import TestCase, main
from unittest.mock import AsyncMock, MagicMock, patch

import numpy as np
from fastapi import HTTPException
from fastapi.testclient import TestClient
from pydantic import ValidationError

ROOT = Path(__file__).resolve().parents[1]
os.environ.setdefault("MISTRAL_API_KEY", "test-key")


def load_server():
    fake_client = MagicMock()
    fake_client.embeddings.create.side_effect = lambda *, model, inputs: SimpleNamespace(
        data=[SimpleNamespace(embedding=[1.0, 0.0]) for _ in inputs]
    )
    previous_cwd = Path.cwd()
    os.chdir(ROOT)
    try:
        with patch("mistralai.client.Mistral", return_value=fake_client):
            spec = importlib.util.spec_from_file_location(
                "server_updates_under_test", ROOT / "server.py"
            )
            module = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(module)
    finally:
        os.chdir(previous_cwd)
    return module, fake_client


class FactUpdateTests(TestCase):
    def setUp(self):
        self.server, self.client = load_server()
        self.client.embeddings.create_async = AsyncMock()
        self.temp_dir = tempfile.TemporaryDirectory()
        self.server.FACTS_PATH = Path(self.temp_dir.name) / "facts.json"
        self.server.FACTS = ["Original fact"]
        self.server.FACT_EMBEDDINGS = np.array([[1.0, 0.0]])
        self.server.FACTS_PATH.write_text(
            json.dumps(self.server.FACTS),
            encoding="utf-8",
        )

    def tearDown(self):
        self.temp_dir.cleanup()

    def test_get_facts_returns_current_facts(self):
        result = asyncio.run(self.server.get_facts())

        self.assertEqual(result, {"facts": ["Original fact"]})

    def test_http_api_validates_and_updates_facts(self):
        self.client.embeddings.create_async.return_value = SimpleNamespace(
            data=[SimpleNamespace(embedding=[0.2, 0.8])]
        )

        with TestClient(self.server.app) as http:
            response = http.get("/api/facts")
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.json(), {"facts": ["Original fact"]})

            response = http.put("/api/facts", json={"facts": ["   "]})
            self.assertEqual(response.status_code, 422)

            response = http.put("/api/facts", json={"facts": ["  HTTP fact  "]})
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.json(), {"facts": ["HTTP fact"]})
            self.assertEqual(http.get("/api/facts").json(), {"facts": ["HTTP fact"]})

    def test_update_persists_facts_and_replaces_embeddings(self):
        self.client.embeddings.create_async.return_value = SimpleNamespace(
            data=[
                SimpleNamespace(embedding=[0.1, 0.2]),
                SimpleNamespace(embedding=[0.3, 0.4]),
            ]
        )
        payload = self.server.FactsUpdate(
            facts=["  New fact  ", "Другі факт\n"]
        )
        expected_facts = ["New fact", "Другі факт"]

        result = asyncio.run(self.server.update_facts(payload))

        self.assertEqual(result, {"facts": expected_facts})
        self.assertEqual(self.server.FACTS, expected_facts)
        self.assertEqual(
            json.loads(self.server.FACTS_PATH.read_text(encoding="utf-8")),
            expected_facts,
        )
        self.assertEqual(
            self.server.FACT_EMBEDDINGS.tolist(),
            [[0.1, 0.2], [0.3, 0.4]],
        )
        self.client.embeddings.create_async.assert_awaited_once_with(
            model=self.server.EMBEDDING_MODEL,
            inputs=expected_facts,
        )
        self.assertFalse(
            self.server.FACTS_PATH.with_name("facts.json.tmp").exists()
        )

    def test_invalid_facts_are_rejected(self):
        for facts in ([], [""], ["Valid fact", "   "]):
            with self.subTest(facts=facts):
                with self.assertRaises(ValidationError):
                    self.server.FactsUpdate(facts=facts)

    def test_embedding_failure_leaves_existing_data_unchanged(self):
        original_file = self.server.FACTS_PATH.read_text(encoding="utf-8")
        self.client.embeddings.create_async.side_effect = RuntimeError("unavailable")

        with self.assertRaises(HTTPException) as context:
            asyncio.run(
                self.server.update_facts(
                    self.server.FactsUpdate(facts=["Replacement fact"])
                )
            )

        self.assertEqual(context.exception.status_code, 502)
        self.assertEqual(self.server.FACTS, ["Original fact"])
        self.assertEqual(self.server.FACT_EMBEDDINGS.tolist(), [[1.0, 0.0]])
        self.assertEqual(
            self.server.FACTS_PATH.read_text(encoding="utf-8"),
            original_file,
        )

    def test_save_failure_leaves_active_data_unchanged(self):
        original_file = self.server.FACTS_PATH.read_text(encoding="utf-8")
        self.client.embeddings.create_async.return_value = SimpleNamespace(
            data=[SimpleNamespace(embedding=[0.5, 0.5])]
        )

        with patch.object(self.server, "write_facts", side_effect=OSError("disk full")):
            with self.assertRaises(HTTPException) as context:
                asyncio.run(
                    self.server.update_facts(
                        self.server.FactsUpdate(facts=["Replacement fact"])
                    )
                )

        self.assertEqual(context.exception.status_code, 500)
        self.assertEqual(self.server.FACTS, ["Original fact"])
        self.assertEqual(self.server.FACT_EMBEDDINGS.tolist(), [[1.0, 0.0]])
        self.assertEqual(
            self.server.FACTS_PATH.read_text(encoding="utf-8"),
            original_file,
        )


if __name__ == "__main__":
    main()
