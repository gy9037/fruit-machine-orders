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
                    "gh": "/bin/gh", "lark": "/bin/lark", "model": "test-model"}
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

    # ---- #239 OpenAI API backend: offline, fake transport only ----
    def api_response(self, text=None, status="completed"):
        text = text or json.dumps({"category": "test", "summary": "作者称已测试，待核验。", "needs_human": False},
                                  ensure_ascii=False)
        return {"id": "resp_1", "model": "test-model-2026", "status": status,
                "output": [{"type": "reasoning"}, {"type": "message", "content": [{"type": "output_text", "text": text}]}],
                "usage": {"input_tokens": 10, "output_tokens": 5, "total_tokens": 15}}

    class Opener:
        def __init__(self, outcome):
            self.outcome, self.requests = outcome, []
        def open(self, request, timeout):
            self.requests.append((request, timeout))
            if isinstance(self.outcome, BaseException):
                raise self.outcome
            class Resp:
                def __init__(s, body): s.body = body
                def read(s): return json.dumps(s.body).encode()
                def __enter__(s): return s
                def __exit__(s, *a): return False
            return Resp(self.outcome)

    def http_error(self, code, kind, err_code, message="Incorrect API key provided: sk-abcd1234efgh"):
        import io, urllib.error
        body = json.dumps({"error": {"message": message, "type": kind, "code": err_code}}).encode()
        return urllib.error.HTTPError("https://api.openai.com/v1/responses", code, "x", {}, io.BytesIO(body))

    def real_model(self):
        return patch.object(self.worker, "summarize", lambda pending: coord.Coordinator.summarize(self.worker, pending))

    def test_api_request_fields_and_structured_output(self):
        body = coord.api_request(dict(self.cfg, reasoning_effort="low"), "SYS", "DATA")
        self.assertEqual(body["model"], "test-model")
        self.assertIs(body["store"], False)
        fmt = body["text"]["format"]
        self.assertEqual((fmt["type"], fmt["strict"]), ("json_schema", True))
        self.assertEqual(fmt["schema"], coord.SCHEMA)
        self.assertEqual(body["reasoning"], {"effort": "low"})
        self.assertNotIn("tools", body)
        opener = self.Opener(self.api_response())
        with patch.dict(coord.os.environ, {"OPENAI_API_KEY": "sk-test-secret"}):
            response = coord.api_call(self.cfg, body, timeout=7, opener=opener)
        request, timeout = opener.requests[0]
        self.assertEqual(request.full_url, "https://api.openai.com/v1/responses")
        self.assertEqual(request.get_header("Authorization"), "Bearer sk-test-secret")
        self.assertEqual(timeout, 7)
        self.assertEqual(json.loads(coord.api_text(response))["category"], "test")

    def test_api_incomplete_refusal_and_multi_output_are_held(self):
        for response in (self.api_response(status="incomplete"),
                         {"status": "completed", "output": [{"type": "message", "content": [{"type": "refusal", "refusal": "no"}]}]},
                         {"status": "completed", "output": []}):
            with self.assertRaises(coord.ModelRequestRejected):
                coord.api_text(response)

    def test_api_auth_failure_is_redacted_and_not_counted(self):
        self.update()
        with patch.dict(coord.os.environ, {"OPENAI_API_KEY": "sk-abcd1234efgh"}), \
             patch.object(coord, "api_call", side_effect=lambda *a, **k: (_ for _ in ()).throw(
                 coord.ModelApiError("authorization", 401, "invalid_request_error", "invalid_api_key"))), \
             self.real_model():
            for _ in range(5):
                if self.worker.state.get("pending"):
                    self.worker.state["pending"]["retry_after"] = 0
                coord.Coordinator.tick(self.worker)
        pending = self.worker.state["pending"]
        self.assertEqual(pending["model"], "waiting")      # never held: fixed key resumes same batch
        self.assertEqual(pending["model_attempts"], 0)
        self.assertEqual(pending["model_error"]["reason"], "authorization")
        self.assertEqual(self.worker.sends, 0)            # no fake summary, no Feishu/GitHub post
        self.assertEqual(self.worker.posts, 0)
        for name in ("model-last-run.json", "state.json"):
            self.assertNotIn("sk-abcd", (self.home / name).read_text())
        for log in self.home.glob("events-*.jsonl"):
            self.assertNotIn("sk-abcd", log.read_text())
        log = json.loads((self.home / "model-last-run.json").read_text())
        self.assertEqual((log["status"], log["code"]), (401, "invalid_api_key"))

    def test_api_http_error_mapping_keeps_no_message(self):
        cases = [(401, "invalid_request_error", "invalid_api_key", "authorization", coord.ModelApiError),
                 (429, "insufficient_quota", "insufficient_quota", "quota", coord.ModelApiError),
                 (429, "requests", "rate_limit_exceeded", "rate_limited", coord.ModelApiError),
                 (400, "invalid_request_error", "model_not_found", "request_rejected", coord.ModelRequestRejected),
                 (503, "server_error", None, "transient", coord.ModelApiError)]
        for status, kind, code, reason, cls in cases:
            with patch.dict(coord.os.environ, {"OPENAI_API_KEY": "sk-abcd1234efgh"}):
                with self.assertRaises(cls) as ctx:
                    coord.api_call(self.cfg, {"model": "m"}, timeout=1, opener=self.Opener(self.http_error(status, kind, code)))
            self.assertEqual(ctx.exception.reason, reason)
            self.assertNotIn("sk-", repr(vars(ctx.exception)) + str(ctx.exception))

    def test_api_timeout_and_network_errors(self):
        import socket, urllib.error
        with patch.dict(coord.os.environ, {"OPENAI_API_KEY": "k"}):
            with self.assertRaises(TimeoutError):
                coord.api_call(self.cfg, {}, timeout=1, opener=self.Opener(socket.timeout("timed out")))
            with self.assertRaises(coord.ModelApiError) as ctx:
                coord.api_call(self.cfg, {}, timeout=1, opener=self.Opener(urllib.error.URLError("refused")))
            self.assertEqual(ctx.exception.reason, "transient")

    def test_api_end_to_end_success_logs_model_and_usage(self):
        self.update()
        with patch.object(coord, "api_call", return_value=self.api_response()), self.real_model():
            coord.Coordinator.tick(self.worker)
        log = json.loads((self.home / "model-last-run.json").read_text())
        self.assertEqual((log["backend"], log["model"], log["usage"]["total_tokens"]), ("openai_api", "test-model-2026", 15))
        self.assertEqual(self.worker.sends, 1)
        self.assertIsNone(self.worker.state["pending"])

    def test_api_stop_abandons_inflight_request(self):
        self.update()
        def slow(*a, **k):
            time.sleep(30)
        threading.Timer(0.3, lambda: (self.home / "STOP").touch()).start()
        began = time.monotonic()
        with patch.object(coord, "api_call", side_effect=slow), self.real_model(), \
             self.assertRaises(coord.Stopped):
            coord.Coordinator.tick(self.worker)
        self.assertLess(time.monotonic() - began, 5)

    def test_no_codex_fallback_and_gateway_guard(self):
        for bad in ({"codex": "/opt/homebrew/bin/codex"}, {"model_backend": "codex"}, {"model": ""},
                    {"api_base": "https://gateway.example/v1"}, {"api_base": "http://api.openai.com/v1"}):
            with self.assertRaises(ValueError):
                coord.validate(dict(self.cfg, **bad))
        coord.validate(dict(self.cfg, api_base="https://gateway.example/v1", api_gateway_approved="user 2026-11-06"))
        self.assertFalse(hasattr(coord, "model_args"))
        with patch.object(coord.subprocess, "Popen", side_effect=AssertionError("no CLI")), \
             patch.object(coord, "api_call", return_value=self.api_response()):
            pending = {"id": "b1", "events": [self.event], "model": "waiting"}
            coord.Coordinator.summarize(self.worker, pending)
            self.assertEqual(pending["model"], "done")

    def test_api_key_file_permissions_and_format(self):
        key = self.home / "openai.env"
        key.write_text("# local only\nOPENAI_API_KEY=sk-from-file\n")
        key.chmod(0o600)
        cfg = dict(self.cfg, api_key_file=str(key))
        with patch.dict(coord.os.environ, {}, clear=True):
            self.assertEqual(coord.api_key(cfg), "sk-from-file")
            key.chmod(0o644)
            with self.assertRaises(coord.ModelApiError):
                coord.api_key(cfg)
            with self.assertRaises(coord.ModelApiError) as ctx:
                coord.api_key(self.cfg)
            self.assertEqual(ctx.exception.kind, "credential_missing")

    def test_health_reports_model_auth(self):
        self.update()
        self.worker.state["pending"] = {"id": "b", "events": [], "model": "waiting",
                                        "model_error": {"at": coord.now(), "reason": "authorization"}}
        self.worker.state["last_tick_started_at"] = coord.now()
        self.worker.persist()
        cfg = dict(self.cfg, owner_open_id="ou_owner")
        coord.save(self.config, cfg)
        with patch.object(coord.subprocess, "Popen") as popen:
            popen.return_value.wait.return_value = 0
            popen.return_value.returncode = 0
            result = coord.health(self.config)
        self.assertIn("model_auth", result)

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
