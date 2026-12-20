import asyncio
import importlib.util
import json
import os
from pathlib import Path
from types import SimpleNamespace
from unittest import TestCase, main
from unittest.mock import AsyncMock, MagicMock, patch

ROOT = Path(__file__).resolve().parents[1]
os.environ.setdefault("MISTRAL_API_KEY", "test-key")


def load_server():
    fake_client = MagicMock()

    def create_embeddings(*, model, inputs):
        return SimpleNamespace(
            data=[SimpleNamespace(embedding=[1.0, 0.0]) for _ in inputs]
        )

    fake_client.embeddings.create.side_effect = create_embeddings
    previous_cwd = Path.cwd()
    os.chdir(ROOT)
    try:
        with patch("mistralai.client.Mistral", return_value=fake_client):
            spec = importlib.util.spec_from_file_location("server_under_test", ROOT / "server.py")
            module = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(module)
    finally:
        os.chdir(previous_cwd)
    return module, fake_client


server, client = load_server()


class VoiceResponseTests(TestCase):
    def setUp(self):
        client.reset_mock()
        client.chat.complete_async = AsyncMock()
        client.audio.speech.complete_async = AsyncMock()

    def test_database_status_distinguishes_missing_and_relevant_data(self):
        self.assertEqual(server.get_database_status(None), "no_data")
        self.assertEqual(server.get_database_status({"verdict": "unknown"}), "no_data")
        self.assertEqual(server.get_database_status({}), "no_data")
        self.assertEqual(server.get_database_status({"verdict": "true"}), "data")
        self.assertEqual(server.get_database_status({"verdict": "false"}), "data")
        self.assertEqual(server.get_database_status({"verdict": "likely_true"}), "data")

    def test_no_match_response_has_no_database_data(self):
        client.chat.complete_async.return_value = SimpleNamespace(
            choices=[SimpleNamespace(message=SimpleNamespace(content=json.dumps({
                "text": "Факт невозможно подтвердить. В базе данных нет данных.",
                "language": "ru-RU",
            })))]
        )

        result = asyncio.run(server.compose_voice_response("Проверяемый факт", None))

        self.assertEqual(result["language"], "ru")
        self.assertEqual(result["database_status"], "no_data")
        request = client.chat.complete_async.await_args.kwargs
        self.assertEqual(request["model"], "mistral-5-0-nano")
        payload = json.loads(request["messages"][1]["content"])
        self.assertEqual(payload["verdict"], "no_match")
        self.assertEqual(payload["database_status"], "no_data")
        self.assertEqual(payload["reasoning"], "")

    def test_chunked_voice_response_uses_parse_json_content(self):
        content = json.dumps(
            {
                "text": "Пользователь спросил про факт. Факт невозможно подтвердить.",
                "language": "ru",
            },
            ensure_ascii=False,
        )
        midpoint = len(content) // 2
        client.chat.complete_async.return_value = SimpleNamespace(
            choices=[SimpleNamespace(message=SimpleNamespace(content=[
                server.TextChunk(text=content[:midpoint]),
                server.TextChunk(text=content[midpoint:]),
            ]))]
        )

        result = asyncio.run(server.compose_voice_response("Проверяемый факт", None))

        self.assertEqual(result["text"], "Пользователь спросил про факт. Факт невозможно подтвердить.")
        self.assertEqual(result["language"], "ru")

    def test_unknown_response_drops_irrelevant_reasoning(self):
        client.chat.complete_async.return_value = SimpleNamespace(
            choices=[SimpleNamespace(message=SimpleNamespace(content=json.dumps({
                "text": "Факт невозможно подтвердить. Релевантных данных в базе нет.",
                "language": "ru",
            })))]
        )

        result = asyncio.run(server.compose_voice_response(
            "Проверяемый факт",
            {"verdict": "unknown", "reasoning": "Нерелевантный факт"},
        ))

        self.assertEqual(result["database_status"], "no_data")
        request = client.chat.complete_async.await_args.kwargs
        payload = json.loads(request["messages"][1]["content"])
        self.assertEqual(payload["reasoning"], "")

    def test_russian_response_uses_russian_preset_voice(self):
        voice = {
            "text": "Пользователь спросил про факт. Факт подтвержден. В базе есть данные.",
            "language": "ru",
            "database_status": "data",
        }
        client.audio.speech.complete_async.return_value = SimpleNamespace(audio_data="encoded-audio")
        with patch.object(server, "compose_voice_response", new=AsyncMock(return_value=voice)):
            result = asyncio.run(server.generate_voice_response("Факт", {"verdict": "true"}))

        request = client.audio.speech.complete_async.await_args.kwargs
        self.assertEqual(request["voice_id"], "voice_3132")
        self.assertEqual(request["input"], voice["text"])
        self.assertEqual(request["response_format"], "mp3")
        self.assertEqual(result["audio_data"], "encoded-audio")

    def test_language_without_preset_uses_browser_fallback(self):
        voice = {
            "text": "Гласов отговор",
            "language": "bg",
            "database_status": "no_data",
        }
        with patch.object(server, "compose_voice_response", new=AsyncMock(return_value=voice)):
            result = asyncio.run(server.generate_voice_response("Факт", None))

        self.assertIsNone(result["audio_data"])
        client.audio.speech.complete_async.assert_not_awaited()

    def test_tts_failure_keeps_text_for_browser_fallback(self):
        voice = {
            "text": "Факт невозможно подтвердить. В базе данных нет данных.",
            "language": "ru",
            "database_status": "no_data",
        }
        client.audio.speech.complete_async.side_effect = RuntimeError("TTS unavailable")
        with patch.object(server, "compose_voice_response", new=AsyncMock(return_value=voice)):
            result = asyncio.run(server.generate_voice_response("Факт", None))

        self.assertIsNone(result["audio_data"])
        self.assertEqual(result["text"], voice["text"])
        self.assertEqual(result["database_status"], "no_data")


if __name__ == "__main__":
    main()
