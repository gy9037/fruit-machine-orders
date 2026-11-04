"""Failure-path tests: no network, model, credentials or real messages."""
import importlib.util
import json
from pathlib import Path
import subprocess
import tempfile
import threading
import time
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("coord", Path(__file__).with_name("ash_coordinator.py"))
coord = importlib.util.module_from_spec(spec)
spec.loader.exec_module(coord)


class Fake(coord.Coordinator):
    def __init__(self, path):
        super().__init__(path)
        self.events = {}
        self.model_runs = self.posts = self.sends = 0
        self.remote_comments = []
        self.fail_send = self.fail_model = False

    def snapshot(self):
        return self.events

    def comments(self, number):
        return self.remote_comments

    def gh(self, endpoint, **kwargs):
        if endpoint == "user":
            return {"login": "coordinator"}
        self.posts += 1
        item = {"id": self.posts, "html_url": "https://github.com/example/game/issues/1#issuecomment-1",
                "user": {"login": "coordinator"}, "body": kwargs["body"]["body"]}
        self.remote_comments.append(item)
        return item

    def summarize(self, pending):
        self.model_runs += 1
        pending["model"] = "running"
        if self.fail_model:
            raise RuntimeError("quota exhausted")
        pending["result"] = {"category": "test", "summary": "测试回执，尚未验收。", "needs_human": False}
        pending["model"] = "done"
        self.persist()

    def run(self, args, **kwargs):
        self.check()
        self.sends += 1
        self.last_args = args
        if self.fail_send:
            raise TimeoutError("connection lost after sending")
        return json.dumps({"ok": True, "data": {"message_id": "message-1"}})

    def notify_halt(self):
        pass


class TestCoordinator(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.home = Path(self.tmp.name)
        self.config = self.home / "config.json"
        self.cfg = {"enabled": True, "repository": "example/game", "issues": [1, 2],
                    "pulls": [3], "discovery_issues": [2], "handoff_issue": 1,
                    "chat_id": "oc_test", "ash_open_id": "ou_test",
                    "gh": "/bin/gh", "lark": "/bin/lark", "codex": "/bin/codex"}
        coord.save(self.config, self.cfg)
        self.worker = Fake(self.config)
        self.worker.initialize()
        self.event = {"key": "comment:42", "issue": 2, "kind": "comment", "value": {"body": "test"},
                      "url": "https://github.com/example/game/issues/2#issuecomment-42"}

    def update(self):
        self.worker.events = {"comment:42": self.event}

    def test_idle_has_zero_model_or_send(self):
        self.assertIn("unchanged", self.worker.tick())
        self.assertEqual((self.worker.model_runs, self.worker.posts, self.worker.sends), (0, 0, 0))

    def test_delivery_deduplicates_across_restart(self):
        self.update()
        self.worker.tick()
        self.assertEqual((self.worker.model_runs, self.worker.posts, self.worker.sends), (1, 1, 1))
        self.assertIn('<at user_id="ou_test">Ash</at>', self.worker.last_args[self.worker.last_args.index("--text") + 1])
        restarted = Fake(self.config)
        restarted.events = self.worker.events
        self.assertIn("unchanged", restarted.tick())
        self.assertEqual(restarted.model_runs + restarted.sends, 0)

    def test_stop_prevents_reads_models_and_sends(self):
        self.update()
        (self.home / "STOP").touch()
        with self.assertRaises(coord.Stopped):
            self.worker.tick()
        self.assertEqual(self.worker.model_runs + self.worker.sends, 0)

    def test_disabled_prevents_processing(self):
        self.cfg["enabled"] = False
        coord.save(self.config, self.cfg)
        with self.assertRaises(coord.Stopped):
            self.worker.tick()

    def test_scope_change_fails_closed(self):
        self.cfg["chat_id"] = "oc_other"
        coord.save(self.config, self.cfg)
        with self.assertRaisesRegex(ValueError, "scope changed"):
            Fake(self.config)

    def test_quota_failure_preserves_pending_no_repeat(self):
        self.update()
        self.worker.fail_model = True
        with self.assertRaises(RuntimeError):
            self.worker.tick()
        self.assertIsNotNone(self.worker.state["pending"])
        self.assertIn("halted", self.worker.tick())
        self.assertEqual((self.worker.model_runs, self.worker.posts, self.worker.sends), (1, 0, 0))

    def test_unknown_feishu_result_never_retries(self):
        self.update()
        self.worker.fail_send = True
        with self.assertRaises(TimeoutError):
            self.worker.tick()
        self.assertIn("halted", self.worker.tick())
        self.worker.state["halted"] = None
        with self.assertRaisesRegex(RuntimeError, "Feishu send outcome uncertain"):
            self.worker.tick()
        self.assertEqual((self.worker.posts, self.worker.sends), (1, 1))

    def test_github_interrupted_success_is_reconciled(self):
        self.update()
        self.worker.fail_send = True
        with self.assertRaises(TimeoutError):
            self.worker.tick()
        pending = self.worker.state["pending"]
        pending.pop("github_receipt")
        pending.pop("feishu_attempted")  # test fixture: this first Feishu attempt was not accepted
        self.worker.fail_send = False
        self.worker.state["halted"] = None
        self.worker.tick()
        self.assertEqual(self.worker.posts, 1)

    def test_unknown_github_result_halts_without_resend(self):
        self.update()
        self.worker.fail_send = True
        with self.assertRaises(TimeoutError):
            self.worker.tick()
        self.worker.remote_comments.clear()
        self.worker.state["pending"].pop("github_receipt")
        self.worker.state["halted"] = None
        with self.assertRaisesRegex(RuntimeError, "GitHub send outcome uncertain"):
            self.worker.tick()
        self.assertEqual(self.worker.posts, 1)

    def test_edited_comment_detected(self):
        self.update()
        self.worker.tick()
        self.event["value"]["body"] = "different"
        self.worker.tick()
        self.assertEqual(self.worker.model_runs, 2)

    def test_large_backlog_not_silently_dropped(self):
        self.worker.events = {str(n): dict(self.event, key=str(n)) for n in range(41)}
        with self.assertRaisesRegex(ValueError, "backlog"):
            self.worker.tick()
        self.assertEqual(self.worker.model_runs, 0)
        self.assertEqual(self.worker.state["seen"], {})

    def test_stop_terminates_running_child(self):
        thread = threading.Timer(0.25, lambda: (self.home / "STOP").touch())
        thread.start()
        began = time.monotonic()
        with self.assertRaises(coord.Stopped):
            coord.Coordinator.run(self.worker, ["/bin/sleep", "30"], timeout=40)
        thread.join()
        self.assertLess(time.monotonic() - began, 5)

    def test_scope_is_not_model_controlled(self):
        args = coord.model_args(self.cfg, self.home, self.home / "schema", self.home / "output")
        self.assertIn("read-only", args)
        self.assertNotIn("resume", args)
        self.assertNotIn("queue", args)
        for feature in ("shell_tool", "apps", "plugins", "hooks", "multi_agent"):
            self.assertIn(feature, args)

    def test_lock_prevents_second_worker(self):
        with (self.home / "worker.lock").open("a") as lock:
            coord.fcntl.flock(lock, coord.fcntl.LOCK_EX | coord.fcntl.LOCK_NB)
            result = subprocess.run(["python3", str(Path(coord.__file__)), "tick", "--config", str(self.config)],
                                    capture_output=True, text=True, check=True)
            self.assertIn("busy", result.stdout)

    def test_pr_discovery_and_exact_receipt_filter(self):
        """GitHub fixture includes full URLs, a different repo, and quoted own markers."""
        self.worker.cfg["pulls"] = []
        self.worker.state["pulls"] = []
        body = f"{coord.MARKER}known -->\nold summary"
        self.worker.state["receipts"] = [{"github_receipt": {"id": 10, "body_hash": coord.digest(body)}}]
        issue = {"title": "task", "state": "open", "body": "scope", "html_url": self.event["url"]}
        prs = [dict(issue, number=11, body="Closes https://github.com/example/game/issues/2"),
               dict(issue, number=12, body="Refs #1"),
               dict(issue, number=13, body="Refs https://github.com/other/game/issues/2")]
        comment = {"id": 10, "user": {"login": "coordinator"}, "body": body,
                   "html_url": self.event["url"]}
        # A new same-account comment quoting a marker must not be swallowed.
        self.worker.remote_comments = [comment, dict(comment, id=20, body=body + "\nnew progress")]

        def gh(endpoint, **kwargs):
            if "/pulls?" in endpoint:
                return prs
            if endpoint.endswith("/pulls/11"):
                return dict(prs[0], draft=True, head={"sha": "a" * 40}, base={"ref": "candidate"}, merged=False)
            if "/check-runs" in endpoint:
                return {"check_runs": [], "total_count": 0}
            if "/status?" in endpoint:
                return {"state": "pending", "statuses": []}
            if "/comments?" in endpoint or "/reviews?" in endpoint:
                return []
            if "/issues/" in endpoint:
                return issue
            raise AssertionError(endpoint)

        self.worker.gh = gh
        events = coord.Coordinator.snapshot(self.worker)
        self.assertIn("pr:11", events)
        self.assertNotIn("pr:12", events)
        self.assertNotIn("pr:13", events)
        self.assertNotIn("comment:10", events)
        self.assertIn("comment:20", events)
        comment["body"] += "edited after sending"
        self.assertIn("comment:10", coord.Coordinator.snapshot(self.worker))


if __name__ == "__main__":
    unittest.main()
