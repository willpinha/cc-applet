import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).parent.parent / "plugin/hooks/record_state.py"


class RecordStateTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.runtime = Path(temporary.name)
        self.path = self.runtime / "cc-applet/abc-123.json"

    def run_hook(self, payload):
        return subprocess.run(
            [sys.executable, SCRIPT],
            input=payload,
            env={**os.environ, "XDG_RUNTIME_DIR": str(self.runtime)},
            capture_output=True,
            text=True,
        )

    def send(self, event, **fields):
        payload = {"session_id": "abc-123", "hook_event_name": event, "cwd": "/code/hub", **fields}
        result = self.run_hook(json.dumps(payload))
        self.assertEqual((result.returncode, result.stdout, result.stderr), (0, "", ""))
        return json.loads(self.path.read_text()) if self.path.exists() else None

    def test_events(self):
        expected = {
            "UserPromptSubmit": "prompt",
            "PermissionRequest": "attention",
            "Notification": "attention",
            "Stop": "done",
            "StopFailure": "error",
            "Interrupt": "interrupted",
        }
        for event, name in expected.items():
            with self.subTest(event):
                self.assertEqual(self.send(event)["event"], name)

    def test_every_registered_event_is_handled(self):
        hooks = json.loads((SCRIPT.parent / "hooks.json").read_text())["hooks"]
        for event in hooks:
            with self.subTest(event):
                self.send(event)

    def test_start_of_the_turn_is_kept_until_the_next_prompt(self):
        first = self.send("UserPromptSubmit")
        self.assertEqual(first["startedAt"], first["at"])
        self.assertEqual(self.send("PermissionRequest")["startedAt"], first["at"])
        self.assertEqual(self.send("Stop")["startedAt"], first["at"])
        second = self.send("UserPromptSubmit")
        self.assertGreater(second["startedAt"], first["startedAt"])

    def test_only_finite_background_tasks_count(self):
        self.assertFalse(self.send("Stop")["background"])
        self.assertFalse(self.send("Stop", background_tasks=[{"type": "shell"}, {"type": "monitor"}])["background"])
        self.assertTrue(self.send("Stop", background_tasks=[{"type": "shell"}, {"type": "subagent"}])["background"])

    def test_folder_does_not_follow_cd(self):
        self.send("UserPromptSubmit")
        self.assertEqual(self.send("Stop", cwd="/code/hub/src")["cwd"], "/code/hub")

    def test_pid_is_the_process_that_ran_the_hook(self):
        self.assertEqual(self.send("Stop")["pid"], os.getpid())

    def test_prompts_and_responses_are_not_stored(self):
        self.send("UserPromptSubmit", prompt="secret")
        self.send("Stop", last_assistant_message="secret")
        self.assertNotIn("secret", self.path.read_text())

    def test_session_end_removes_the_record(self):
        self.send("UserPromptSubmit")
        self.assertIsNone(self.send("SessionEnd"))
        self.assertIsNone(self.send("SessionEnd"))

    def test_invalid_input_does_not_fail_the_hook(self):
        result = self.run_hook("not json")
        self.assertEqual((result.returncode, result.stdout), (0, ""))


if __name__ == "__main__":
    unittest.main()
