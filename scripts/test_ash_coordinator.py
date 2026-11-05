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
        pending["model_attempts"] = pending.get("model_attempts", 0) + 1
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
        self.assertIn("model deferred", self.worker.tick())
        self.assertIsNotNone(self.worker.state["pending"])
        self.assertIn("cooling down", self.worker.tick())
        self.assertEqual((self.worker.model_runs, self.worker.posts, self.worker.sends), (1, 0, 0))

    def test_unknown_feishu_result_never_retries(self):
        self.update()
        self.worker.fail_send = True
        self.assertIn("uncertain", self.worker.tick())
        self.assertIn("uncertain", self.worker.tick())
        self.worker.state["halted"] = None
        self.assertIn("uncertain", self.worker.tick())
        self.assertEqual((self.worker.posts, self.worker.sends), (1, 1))

    def test_github_interrupted_success_is_reconciled(self):
        self.update()
        self.worker.fail_send = True
        self.assertIn("uncertain", self.worker.tick())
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
        self.assertIn("uncertain", self.worker.tick())
        self.worker.remote_comments.clear()
        self.worker.state["pending"].pop("github_receipt")
        self.worker.state["halted"] = None
        self.assertIn("uncertain", self.worker.tick())
        self.assertEqual(self.worker.posts, 1)

    def test_edited_comment_detected(self):
        self.update()
        self.worker.tick()
        self.event["value"]["body"] = "different"
        self.worker.tick()
        self.assertEqual(self.worker.model_runs, 2)

    def test_large_backlog_not_silently_dropped(self):
        self.worker.events = {str(n): dict(self.event, key=str(n)) for n in range(41)}
        self.worker.tick()
        self.assertEqual(self.worker.model_runs, 1)
        self.assertEqual(len(self.worker.state["seen"]), 40)
        self.assertEqual(len(self.worker.state["inbox"]), 1)
        self.worker.tick()
        self.assertEqual(len(self.worker.state["seen"]), 41)
        self.assertFalse(self.worker.state["inbox"])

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

    def test_read_timeout_does_not_permanently_stop_next_tick(self):
        with patch.object(self.worker, "snapshot", side_effect=TimeoutError("child timeout")):
            self.assertIn("deferred", self.worker.tick())
        self.assertIsNone(self.worker.state["halted"])
        self.assertEqual(self.worker.state["read_failures"], 1)
        self.assertIn("unchanged", self.worker.tick())
        self.assertEqual(self.worker.state["read_failures"], 0)
        records = [json.loads(line) for p in self.home.glob("events-*.jsonl") for line in p.read_text().splitlines()]
        self.assertTrue(any(r["event"] == "reads_recovered" for r in records))

    def test_get_retries_and_write_does_not_retry(self):
        with patch.object(self.worker, "run", side_effect=[TimeoutError(), TimeoutError(), '[1]']) as run, \
                patch.object(self.worker, "delay") as wait:
            self.assertEqual(coord.Coordinator.gh(self.worker, "repos/example/game/issues"), [1])
            self.assertEqual(run.call_count, 3)
            self.assertEqual(wait.call_count, 2)
        with patch.object(self.worker, "run", side_effect=TimeoutError()) as run, patch.object(self.worker, "delay"):
            with self.assertRaises(coord.ReadUnavailable):
                coord.Coordinator.gh(self.worker, "repos/example/game/issues")
            self.assertEqual(run.call_count, 3)
        with patch.object(self.worker, "run", side_effect=TimeoutError()) as run:
            with self.assertRaises(TimeoutError):
                coord.Coordinator.gh(self.worker, "repos/example/game/issues/1/comments", body={"body": "test"})
            self.assertEqual(run.call_count, 1)

    def test_auth_read_not_retried_in_same_tick(self):
        with patch.object(self.worker, "run", side_effect=coord.CommandFailed("gh", 1, "HTTP 403")) as run:
            with self.assertRaises(coord.ReadUnavailable):
                coord.Coordinator.gh(self.worker, "repos/example/game/issues")
            self.assertEqual(run.call_count, 1)

    def test_stop_during_backoff_is_not_swallowed(self):
        with patch.object(self.worker, "run", side_effect=TimeoutError()), \
                patch.object(self.worker, "delay", side_effect=coord.Stopped()):
            with self.assertRaises(coord.Stopped):
                coord.Coordinator.gh(self.worker, "repos/example/game/issues")

    def test_one_issue_failure_does_not_block_healthy_issue(self):
        self.worker.cfg.update(pulls=[], discovery_issues=[])
        self.worker.state["pulls"] = []
        def gh(endpoint, **kwargs):
            if endpoint.endswith("/issues/1"):
                raise coord.ReadUnavailable(endpoint)
            if endpoint.endswith("/issues/2"):
                return {"title": "healthy", "state": "open", "body": "progress", "html_url": self.event["url"]}
            if "/pulls?" in endpoint:
                return []
            raise AssertionError(endpoint)
        self.worker.gh = gh
        result = coord.Coordinator.snapshot(self.worker)
        self.assertIn("issue:2", result)
        self.assertNotIn("issue:1", result)
        self.assertEqual(self.worker.read_errors[0]["resource"], "issue:1")

    def test_model_failure_keeps_collecting_and_caps_attempts(self):
        self.update()
        self.worker.fail_model = True
        for n in range(3):
            if self.worker.state.get("pending"):
                self.worker.state["pending"]["retry_after"] = 0
            self.worker.events[str(n)] = dict(self.event, key=str(n))
            self.worker.tick()
        self.assertEqual(self.worker.model_runs, 3)
        self.worker.events["new"] = dict(self.event, key="new")
        self.worker.tick()
        self.assertIn("new", self.worker.state["inbox"])
        self.assertEqual(self.worker.model_runs, 3)
        self.assertEqual(self.worker.state["pending"]["model"], "held")
        self.assertIsNone(self.worker.state["halted"])

    def test_outbox_unknown_keeps_collecting_without_new_write(self):
        self.update()
        self.worker.fail_send = True
        self.worker.tick()
        self.worker.events["new"] = dict(self.event, key="new")
        self.worker.tick()
        self.assertIn("new", self.worker.state["inbox"])
        self.assertEqual((self.worker.posts, self.worker.sends), (1, 1))

    def test_new_edit_survives_delivery_of_older_pending_snapshot(self):
        self.update()
        self.worker.fail_send = True
        self.worker.tick()
        self.worker.events = {"comment:42": dict(self.event, value={"body": "later edit"})}
        self.worker.state["pending"]["feishu_receipt"] = {"message_id": "confirmed-outside"}
        self.worker.fail_send = False
        self.worker.tick()
        self.assertEqual(self.worker.state["inbox"]["comment:42"]["value"]["body"], "later edit")
        self.worker.tick()
        self.assertEqual(self.worker.model_runs, 2)

    def install_fake_notifier(self):
        script = self.home / "notify"
        script.write_text('#!/usr/bin/env python3\nfrom pathlib import Path\nimport json,sys\np=Path(__file__).with_suffix(".calls")\nwith p.open("a") as f:f.write(json.dumps(sys.argv)+"\\n")\nprint(json.dumps({"ok":True,"data":{"message_id":"fake"}}))\n')
        script.chmod(0o700)
        self.cfg.update(lark=str(script), owner_open_id="ou_owner")
        coord.save(self.config, self.cfg)
        return script.with_suffix(".calls")

    def test_health_independent_of_worker_lock_alerts_once_and_recovers(self):
        calls = self.install_fake_notifier()
        self.worker.state["last_tick_started_at"] = "2000-01-01T00:00:00+00:00"
        self.worker.persist()
        with (self.home / "worker.lock").open("a") as lock:
            coord.fcntl.flock(lock, coord.fcntl.LOCK_EX)
            self.assertIn("degraded", coord.health(self.config))
        coord.health(self.config)
        self.assertEqual(len(calls.read_text().splitlines()), 1)
        self.assertIn("ou_owner", calls.read_text())
        self.worker.state["last_tick_started_at"] = coord.now()
        self.worker.persist()
        self.assertEqual(coord.health(self.config), "healthy")
        self.assertEqual(len(calls.read_text().splitlines()), 2)
        coord.health(self.config)
        self.assertEqual(len(calls.read_text().splitlines()), 2)

    def test_health_stop_suppresses_notification_and_broken_state_alerts(self):
        calls = self.install_fake_notifier()
        (self.home / "state.json").write_text('broken')
        (self.home / "STOP").touch()
        self.assertIn("stopped", coord.health(self.config))
        self.assertFalse(calls.exists())
        (self.home / "STOP").unlink()
        self.assertIn("state_unreadable", coord.health(self.config))
        self.assertTrue(calls.exists())

    def test_health_notification_unknown_is_not_repeated(self):
        calls = self.install_fake_notifier()
        script = Path(self.cfg["lark"])
        script.write_text(script.read_text().replace('print(json.dumps({"ok":True,"data":{"message_id":"fake"}}))', 'print("invalid json")'))
        self.worker.state["halted"] = {"reason": "unknown"}
        self.worker.persist()
        coord.health(self.config)
        coord.health(self.config)
        self.assertEqual(len(calls.read_text().splitlines()), 1)

    def test_pending_github_receipt_never_reenters_inbox(self):
        self.update()
        self.worker.fail_send = True
        self.worker.tick()
        receipt = self.worker.state["pending"]["github_receipt"]
        echo = {"key": f"comment:{receipt['id']}", "issue": 1, "kind": "comment",
                "value": {"body_hash": receipt["body_hash"], "author": "coordinator", "body": "echo"},
                "url": receipt["html_url"]}
        self.worker.events[echo["key"]] = echo
        self.worker.tick()
        self.assertNotIn(echo["key"], self.worker.state["inbox"])
        self.worker.state["pending"]["feishu_receipt"] = {"message_id": "confirmed"}
        self.worker.tick()
        self.worker.tick()
        self.assertEqual(self.worker.model_runs, 1)
        self.assertEqual(self.worker.posts, 1)

    def test_receipt_lookup_failure_becomes_health_alert(self):
        self.update()
        with patch.object(self.worker, "comments", side_effect=coord.ReadUnavailable("comments", "authorization")):
            self.worker.tick()
            self.worker.tick()
        self.assertEqual(self.worker.state["outbox_lookup_failures"], 2)
        self.assertIn("receipt_lookup_failing", coord.health(self.config))
        self.worker.tick()
        self.assertEqual(self.worker.state["outbox_lookup_failures"], 0)

    def test_scan_budget_rotates_to_unvisited_resources(self):
        self.worker.cfg.update(pulls=[], discovery_issues=[])
        self.worker.state["pulls"] = []
        visited = []
        def gh(endpoint, **kwargs):
            visited.append(endpoint)
            self.worker.cycle_deadline = time.monotonic() - 1
            if "/pulls?" in endpoint:
                return []
            return {"title": "task", "state": "open", "body": "", "html_url": self.event["url"]}
        self.worker.gh = gh
        for _ in range(3):
            self.worker.cycle_deadline = time.monotonic() + 1
            coord.Coordinator.snapshot(self.worker)
        self.assertTrue(any(p.endswith("issues/1") for p in visited))
        self.assertTrue(any(p.endswith("issues/2") for p in visited))

    def test_health_new_failure_escalates_within_same_incident(self):
        calls = self.install_fake_notifier()
        self.worker.state.update(last_tick_started_at=coord.now(), read_failures=2)
        self.worker.persist()
        coord.health(self.config)
        self.worker.state.update(read_failures=0, halted={"kind": "outbox"})
        self.worker.persist()
        coord.health(self.config)
        coord.health(self.config)
        self.assertEqual(len(calls.read_text().splitlines()), 2)

    def test_health_nonobject_state_and_heartbeat_are_reported(self):
        self.install_fake_notifier()
        for value in [None, []]:
            coord.save(self.home / "state.json", value)
            self.assertIn("state_unreadable", coord.health(self.config))
        self.worker.persist()
        coord.save(self.home / "heartbeat.json", None)
        self.assertIn("state_unreadable", coord.health(self.config))

    def test_health_corrupt_journal_preserved_and_alert_deduplicated(self):
        calls = self.install_fake_notifier()
        path = self.home / "health-state.json"
        path.write_text("null")
        self.assertIn("health_journal_unreadable", coord.health(self.config))
        coord.health(self.config)
        self.assertEqual(path.read_text(), "null")
        self.assertEqual(len(calls.read_text().splitlines()), 1)

    def test_health_nested_invalid_structures_preserve_journal(self):
        self.worker.state["inbox"] = None
        self.worker.persist()
        self.assertIn("state_unreadable", coord.health(self.config))
        self.worker.state["inbox"] = {}
        self.worker.persist()
        for invalid in [
            {"incident": {"id": "x", "announced_reasons": None}},
            {"incident": {"id": "x", "announced_reasons": [{}]}},
            {"incident": {"id": "x", "alert_attempted": None}},
            {"incident": {"id": None}},
            {"incident": None, "history": None},
        ]:
            path = self.home / "health-state.json"
            coord.save(path, invalid)
            self.assertIn("health_journal_unreadable", coord.health(self.config))
            self.assertEqual(json.loads(path.read_text()), invalid)

    def test_partial_resource_gets_fresh_budget_next_time(self):
        self.worker.cfg.update(pulls=[], discovery_issues=[])
        self.worker.state.update(pulls=[], scan_next="issue:1")
        def gh(endpoint, **kwargs):
            self.worker.cycle_deadline = time.monotonic() - 1
            raise coord.ReadUnavailable(endpoint, "cycle_budget")
        self.worker.gh = gh
        self.worker.cycle_deadline = time.monotonic() + 1
        coord.Coordinator.snapshot(self.worker)
        self.assertEqual(self.worker.state["scan_next"], "issue:1")
        self.worker.cycle_deadline = time.monotonic() + 1
        coord.Coordinator.snapshot(self.worker)
        self.assertEqual(self.worker.state["scan_next"], "issue:2")


if __name__ == "__main__":
    unittest.main()
