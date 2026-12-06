#!/usr/bin/env python3
"""Answer one backend JSON route through the Flask test client, for the
frame tests that fake localhost:8080 with playwright routes (the Audit
Events search needs the real search over the synthetic must-gather, not
a canned answer):
  backend/venv/bin/python tests/helpers/diagnostics-api.py --path /audit_events_search --body-file req.json
prints {"status": <http status>, "json": <the answer>} (a streamed route:
{"status", "text": the whole event stream}); the body file holds the
request JSON (its "directory" is used as sent).

  backend/venv/bin/python tests/helpers/diagnostics-api.py --serve
keeps the same app up on a loopback port the system picks, for a page that
asks often and expects an answer at once (System > Open Files sorts and
pages through POST /sosreport_open_files): prints {"port": N} on its first
line and serves until its stdin closes (the test that started it is gone).
"""
import argparse
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, "..", ".."))
BACKEND = os.path.join(REPO, "backend")


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--path")
    ap.add_argument("--body-file")
    ap.add_argument("--serve", action="store_true", help="serve the routes on 127.0.0.1 (a free port, printed first) until stdin closes")
    args = ap.parse_args(argv)
    if not args.serve and not (args.path and args.body_file):
        ap.error("--path and --body-file are required without --serve")
    sys.path.insert(0, BACKEND)
    from flask import Flask  # noqa: E402
    import log_viewer  # noqa: E402
    app = Flask(__name__, template_folder=os.path.join(BACKEND, "templates"))
    app.register_blueprint(log_viewer.log_viewer)
    app.secret_key = "diagnostics-api-helper"
    import contextlib
    if args.serve:
        import threading
        from werkzeug.serving import make_server
        server = make_server("127.0.0.1", 0, app, threaded=True)
        sys.stdout.write(json.dumps({"port": server.server_port}) + "\n")
        sys.stdout.flush()
        threading.Thread(target=lambda: (sys.stdin.read(), server.shutdown()), daemon=True).start()
        with contextlib.redirect_stdout(sys.stderr):
            server.serve_forever()
        return 0
    with open(args.body_file, encoding="utf-8") as f:
        body = json.load(f)
    # the parsers print progress lines; stdout carries the one JSON answer, so they go to stderr
    with contextlib.redirect_stdout(sys.stderr):
        res = app.test_client().post(args.path, json=body)
        data = res.get_data(as_text=True)   # a streamed answer runs (and prints) here
    if res.mimetype == "text/event-stream":
        # a streamed route (the Histogram's /log_histogram_stream): the whole stream as text, for the page to replay
        sys.stdout.write(json.dumps({"status": res.status_code, "text": data}, ensure_ascii=False))
        return 0
    sys.stdout.write(json.dumps({"status": res.status_code, "json": res.get_json()}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
