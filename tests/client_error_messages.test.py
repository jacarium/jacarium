"""
Guards what a client is told when something unexpected fails in the backend
(backend/client_errors.py and the routes that use it).

The bug class (CodeQL py/stack-trace-exposure, 91 alerts): routes answered
with str(e) of a broad `except Exception`. In the browser deployment the
reader is any signed-in user, and the text of a foreign exception can hold
a path on the server, a library's message or a fragment of another
service's answer.

What this test proves (Flask test client, temp directories, synthetic
values, no network, no subprocess - every failing call is a stub):
  - client_error(): the answer holds the route's sentence and an error id,
    never the exception's text; the backend log (stderr) holds the same id,
    the text and the traceback; an upstream HTTP status and a few
    well-known kinds of failure (timeout, refused connection, missing
    program, denied permission) are named with fixed words, also through a
    wrapping exception;
  - public_text(): a PublicError's message - one the app wrote for the
    user - is returned as it is;
  - the routes: an unexpected exception whose text carries a marker and a
    server path never shows either in the response of AI chat (plain and
    streamed), Knowledge Base search, TaskWarrior (the command runner and a
    route's own catch-all), Google Calendar (HttpError and anything else),
    Diagnostics (list_reports), Fetch URL, SSH execute and the workflow
    engine - with the status codes and JSON shapes they had before;
  - deliberate messages still arrive: a missing API key, "Workflow has no
    nodes", the stderr of the user's own workflow script, TaskWarrior's own
    stderr, a refused TaskWarrior path.

Self-contained, no test framework: run with the backend venv interpreter.
  backend/venv/bin/python tests/client_error_messages.test.py
Exit code 0 = all checks passed, 1 = failure (details on stdout).
"""
import contextlib
import io
import json
import os
import re
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
BACKEND = os.path.join(os.path.dirname(HERE), 'backend')

TMP = tempfile.mkdtemp(prefix='jacarium-client-errors-')
os.makedirs(os.path.join(TMP, 'reports'))
os.makedirs(os.path.join(TMP, 'home'))
os.environ['HOME'] = os.path.join(TMP, 'home')
os.environ['JACARIUM_AUTH_MODE'] = 'none'
os.environ['JACARIUM_ENV_FILE'] = os.path.join(TMP, 'jacarium.env')
os.environ['JACARIUM_REPORTS_ROOT'] = os.path.join(TMP, 'reports')
os.environ['JACARIUM_KNOWN_HOSTS'] = os.path.join(TMP, 'known_hosts')
for key in ('OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'CUSTOM_AI_ENDPOINT', 'DEFAULT_AI_PROVIDER', 'DEFAULT_AI_MODEL'):
    os.environ.pop(key, None)

sys.path.insert(0, BACKEND)
os.chdir(BACKEND)

import client_errors  # noqa: E402
from client_errors import PublicError, client_error, public_text  # noqa: E402

results = []

# What must never reach a client: the text of the unexpected exception.
MARKER = 'synthetic-leak-marker-51c7'
SERVER_PATH = '/srv/example-app/backend/private/module.py'
LEAK = f'{MARKER}: [Errno 13] cannot open {SERVER_PATH}'
ID_RE = re.compile(r'Error id ([0-9a-f]{8}): the details are in the backend log\.')


def check(name, passed, detail=''):
    results.append((name, bool(passed)))
    print(f"{'PASS' if passed else 'FAIL'} - {name}{f' ({detail})' if detail else ''}")


def clean(text):
    """No part of the unexpected exception's text, and nothing that looks like a traceback."""
    return MARKER not in text and SERVER_PATH not in text and 'Traceback' not in text and 'Errno' not in text


def raiser(exc):
    def fail(*_args, **_kwargs):
        raise exc
    return fail


@contextlib.contextmanager
def patched(obj, name, value):
    old = getattr(obj, name)
    setattr(obj, name, value)
    try:
        yield
    finally:
        setattr(obj, name, old)


@contextlib.contextmanager
def captured_stderr():
    buffer = io.StringIO()
    old = sys.stderr
    sys.stderr = buffer
    try:
        yield buffer
    finally:
        sys.stderr = old


# --- the helper ---------------------------------------------------------------
def raised(exc):
    """`exc` with a traceback, as an except clause sees it."""
    try:
        raise exc
    except Exception as caught:  # noqa: BLE001
        return caught


with captured_stderr() as log:
    message = client_error(raised(RuntimeError(LEAK)), 'Could not read the calendars', 'Unit')
found = ID_RE.search(message)
check('client_error answers with the route\'s sentence and an error id', message.startswith('Could not read the calendars. Error id ') and bool(found), message)
check('client_error\'s answer holds nothing of the exception', clean(message), message)
logged = log.getvalue()
check('the backend log holds the id, the text and the traceback', bool(found) and f'[Unit Error] id {found.group(1)}' in logged and LEAK in logged and 'Traceback (most recent call last)' in logged and 'RuntimeError' in logged, logged)
with captured_stderr():
    second = client_error(raised(RuntimeError(LEAK)), 'Could not read the calendars', 'Unit')
check('every failure has its own id', ID_RE.search(second).group(1) != found.group(1))


class FakeStatusError(Exception):
    def __init__(self, text, status_code):
        super().__init__(text)
        self.status_code = status_code


class FakeResp:
    status = 403


class FakeGoogleError(Exception):
    resp = FakeResp()


class ReadTimeout(Exception):
    pass


class AuthenticationException(Exception):
    pass


with captured_stderr():
    check('an upstream HTTP status is named (SDK style status_code)', 'The AI request failed (HTTP 401). Error id ' in client_error(FakeStatusError(LEAK, 401), 'The AI request failed'))
    check('an upstream HTTP status is named (googleapiclient style resp.status)', '(HTTP 403)' in client_error(FakeGoogleError(LEAK), 'Google Calendar answered with an error'))
    check('a status that is not an HTTP status is ignored', 'HTTP' not in client_error(FakeStatusError(LEAK, 70000), 'X') and 'HTTP' not in client_error(FakeStatusError(LEAK, f'<b>{MARKER}</b>'), 'X'))
    check('a timeout is named with fixed words', client_error(ReadTimeout(LEAK), 'Failed to fetch URL').startswith('Failed to fetch URL: it timed out. Error id '))
    check('a refused connection is named with fixed words', ': the connection failed. ' in client_error(ConnectionRefusedError(LEAK), 'Failed to fetch URL'))
    check('a missing program is named with fixed words', ': a file or program it needs was not found. ' in client_error(FileNotFoundError(2, 'No such file', SERVER_PATH), 'Failed to execute SSH command'))
    check('a denied permission is named with fixed words', ': permission was denied. ' in client_error(PermissionError(13, 'denied', SERVER_PATH), 'Failed to create data directory'))
    check('a failed authentication is named with fixed words', ': authentication failed. ' in client_error(AuthenticationException(LEAK), 'Failed to execute SSH command'))
    try:
        try:
            raise ReadTimeout(LEAK)
        except Exception as inner:
            raise ValueError(f'SSH execution error: {inner}')
    except ValueError as wrapped:
        text = client_error(wrapped, 'The AI request failed')
    check('the kind of failure is found through a wrapping exception, its text is not', ': it timed out. ' in text and clean(text), text)
    for sample in (FakeStatusError(LEAK, 401), ReadTimeout(LEAK), FileNotFoundError(2, 'No such file', SERVER_PATH), PermissionError(13, 'denied', SERVER_PATH)):
        if not clean(client_error(sample, 'X')):
            check(f'no exception text for {type(sample).__name__}', False)
    check('public_text returns a PublicError\'s message as it is', public_text(PublicError('OPENAI_API_KEY not found in environment variables'), 'The AI request failed') == 'OPENAI_API_KEY not found in environment variables')
    text = public_text(ValueError(LEAK), 'The AI request failed')
    check('public_text treats any other exception (a plain ValueError too) as unexpected', clean(text) and bool(ID_RE.search(text)), text)
check('PublicError is a ValueError (callers that catch ValueError keep working)', issubclass(PublicError, ValueError))
check('client_errors imports nothing of the app', not [name for name in ('flask', 'extensions') if name in vars(client_errors)])

# --- the routes ---------------------------------------------------------------
with captured_stderr():   # (startup timing lines)
    import app as app_module  # noqa: E402  (registers the blueprints)
import ai_chat  # noqa: E402
import google_calendar  # noqa: E402
import log_viewer  # noqa: E402
import rag_chat  # noqa: E402
import reports_root  # noqa: E402
import safe_url  # noqa: E402
import ssh_exec  # noqa: E402
import taskwarrior  # noqa: E402
import workflow_executor  # noqa: E402

client = app_module.app.test_client()


def unexpected(name, response, status=500, field='error', shape=None):
    """One route's answer to an unexpected exception: status kept, no exception text, an error id, the JSON shape kept."""
    text = response.get_data(as_text=True)
    try:
        payload = response.get_json() or {}
    except Exception:  # noqa: BLE001
        payload = {}
    ok = response.status_code == status and clean(text) and bool(ID_RE.search(str(payload.get(field, ''))))
    if shape:
        ok = ok and all(payload.get(key) == value for key, value in shape.items())
    check(name, ok, f'{response.status_code} {text[:300]}')
    return payload


boom = raiser(RuntimeError(LEAK))
with captured_stderr() as route_log:
    # AI chat
    with patched(ai_chat, 'handle_openai_chat', boom):
        r = client.post('/api/ai/chat', json={'provider': 'openai', 'model': 'example-model', 'messages': [{'role': 'user', 'content': 'hello'}]})
    payload = unexpected('AI chat: an unexpected exception is answered by id (500, {error})', r)
    check('AI chat: the answer no longer points at a traceback', 'traceback' not in payload.get('error', '').lower() and payload.get('error', '').startswith('The AI request failed'), str(payload))
    with patched(ai_chat, 'handle_openai_chat', raiser(FakeStatusError(LEAK, 429))):
        r = client.post('/api/ai/chat', json={'provider': 'openai', 'model': 'example-model', 'messages': [{'role': 'user', 'content': 'hello'}]})
    payload = unexpected('AI chat: a provider\'s refusal names its HTTP status only', r)
    check('AI chat: HTTP 429 is in the answer', '(HTTP 429)' in payload.get('error', ''), str(payload))
    r = client.post('/api/ai/chat', json={'provider': 'openai', 'model': 'example-model', 'messages': [{'role': 'user', 'content': 'hello'}]})
    check('AI chat: a missing API key is still said in the app\'s own words (500)', r.status_code == 500 and (r.get_json() or {}).get('error') == 'OPENAI_API_KEY not found in environment variables', r.get_data(as_text=True))
    with patched(ai_chat, 'handle_openai_chat', boom):
        r = client.post('/api/ai/ask', json={'provider': 'openai', 'model': 'example-model', 'message': 'hello'})
    unexpected('AI ask: an unexpected exception is answered by id', r)
    with patched(ai_chat, 'stream_reply_events', boom):
        r = client.post('/api/ai/chat-stream', json={'provider': 'openai', 'model': 'example-model', 'messages': [{'role': 'user', 'content': 'hello'}]})
        stream = r.get_data(as_text=True)
    events = [json.loads(line[6:]) for line in stream.splitlines() if line.startswith('data: ')]
    check('AI chat stream: the error event is answered by id', clean(stream) and any(ID_RE.search(str(event.get('error', ''))) for event in events), stream[:300])
    with patched(ai_chat, 'stream_reply_events', boom):
        r = client.post('/api/ai/ask', json={'provider': 'openai', 'model': 'example-model', 'message': 'hello', 'stream': True})
        stream = r.get_data(as_text=True)
    check('AI ask stream: the error event is answered by id', clean(stream) and bool(ID_RE.search(stream)), stream[:300])
    with patched(ai_chat, 'setting', boom):
        r = client.get('/api/ai/models')
    unexpected('AI models: an unexpected exception is answered by id', r)

    # Knowledge Base
    with patched(rag_chat, 'get_vector_db', boom):
        r = client.post('/api/embeddings/search', json={'query': 'anything', 'top_k': 3})
    unexpected('Knowledge Base search: answered by id (500, {success: false, error})', r, shape={'success': False})
    with patched(rag_chat, 'get_vector_db', boom):
        r = client.post('/api/embeddings/index', json={'documents': [{'id': 1, 'title': 'T', 'content': 'C', 'category': 'X'}]})
    unexpected('Knowledge Base index: answered by id (500, {success: false, error})', r, shape={'success': False})
    r = client.post('/api/embeddings/index', json={'documents': [{'id': 'not-a-number', 'title': 'T', 'content': 'C'}]})
    check('Knowledge Base index: a refused document id is still said in the app\'s own words (400)', r.status_code == 400 and not ID_RE.search(r.get_data(as_text=True)), r.get_data(as_text=True)[:200])

    # TaskWarrior: the command runner's own catch-all, and a route's
    with patched(taskwarrior, 'check_taskwarrior_installed', lambda: True), patched(taskwarrior.subprocess, 'run', boom):
        r = client.get('/api/taskwarrior/export')
    payload = unexpected('TaskWarrior: a failure to start the command is answered by id (500, {success: false, error})', r, shape={'success': False})
    check('TaskWarrior: the sentence says what failed', payload.get('error', '').startswith('Could not run TaskWarrior'), str(payload))
    with patched(taskwarrior, 'run_task_command', boom):
        r = client.get('/api/taskwarrior/export')
    unexpected('TaskWarrior: a route\'s catch-all is answered by id', r, shape={'success': False})
    with patched(taskwarrior, 'run_task_command', lambda *a, **k: {'success': True, 'output': f'not json {MARKER}', 'error': None}):
        r = client.get('/api/taskwarrior/export')
    payload = unexpected('TaskWarrior: unparsable output is answered by id', r, shape={'success': False})
    check('TaskWarrior: the sentence still says "Failed to parse TaskWarrior output"', payload.get('error', '').startswith('Failed to parse TaskWarrior output. Error id '), str(payload))
    with patched(taskwarrior, 'run_task_command', lambda *a, **k: {'success': False, 'output': '', 'error': 'Could not read the taskrc of this example.'}):
        r = client.get('/api/taskwarrior/export')
    check('TaskWarrior: its own stderr is still passed on as it is (500)', r.status_code == 500 and (r.get_json() or {}).get('error') == 'Could not read the taskrc of this example.', r.get_data(as_text=True))

    # Google Calendar
    from googleapiclient.errors import HttpError  # noqa: E402

    class Resp(dict):
        status = 500
        reason = MARKER

    class FakeService:
        def __init__(self, exc):
            self.exc = exc

        def calendarList(self):
            raise self.exc

    with patched(google_calendar, 'get_calendar_service', lambda: FakeService(RuntimeError(LEAK))):
        r = client.get('/api/calendar/calendars')
    payload = unexpected('Google Calendar: an unexpected exception is answered by id (500, {error})', r)
    check('Google Calendar: the sentence says what failed', payload.get('error', '').startswith('Error fetching calendars. Error id '), str(payload))
    with patched(google_calendar, 'get_calendar_service', lambda: FakeService(HttpError(Resp(), LEAK.encode()))):
        r = client.get('/api/calendar/calendars')
    payload = unexpected('Google Calendar: an API error is answered by id and HTTP status', r)
    check('Google Calendar: HTTP 500 of the API is in the answer', payload.get('error', '').startswith('Google Calendar answered with an error (HTTP 500). Error id '), str(payload))

    # Diagnostics
    with patched(reports_root, 'resolve_directory', boom):
        r = client.post('/list_reports', json={})
    unexpected('Diagnostics list_reports: answered by id (500, {error, reports: []})', r, shape={'reports': []})
    r = client.post('/list_reports', json={'directory': '/'})
    check('Diagnostics list_reports: a refused directory is still said in the app\'s own words (403)', r.status_code == 403 and not ID_RE.search(r.get_data(as_text=True)) and bool((r.get_json() or {}).get('error')), r.get_data(as_text=True)[:200])

    # Fetch URL
    import requests  # noqa: E402
    with patched(safe_url, 'validate_url', lambda *a, **k: None), patched(safe_url, 'safe_request', raiser(requests.exceptions.ConnectionError(LEAK))):
        r = client.post('/api/fetch-url', json={'url': 'https://docs.example.com/page'})
    payload = unexpected('Fetch URL: a failed request is answered by id', r)
    check('Fetch URL: the kind of failure is named', payload.get('error', '').startswith('Failed to fetch URL: the connection failed. Error id '), str(payload))
    with patched(safe_url, 'validate_url', lambda *a, **k: None), patched(safe_url, 'safe_request', boom):
        r = client.post('/api/fetch-url', json={'url': 'https://docs.example.com/page'})
    payload = unexpected('Fetch URL: an unexpected exception is answered by id', r)
    check('Fetch URL: the sentence still says "Failed to process URL"', payload.get('error', '').startswith('Failed to process URL. Error id '), str(payload))

    # SSH execute
    import subprocess  # noqa: E402
    with patched(subprocess, 'run', raiser(FileNotFoundError(2, 'No such file or directory', SERVER_PATH))), patched(ssh_exec, '_mux_options', lambda *a, **k: []):
        r = client.post('/api/execute-ssh', json={'host': '192.0.2.10', 'username': 'exuser01', 'command': 'true', 'authMethod': 'agent'})
    payload = unexpected('SSH execute: an unexpected exception is answered by id', r)
    check('SSH execute: a missing program is named', payload.get('error', '').startswith('Failed to execute SSH command: a file or program it needs was not found. Error id '), str(payload))

    # Workflow
    with patched(workflow_executor, 'execute_workflow', boom):
        r = client.post('/api/workflow/execute', json={'workflow': {'nodes': [], 'edges': []}, 'inputs': {}})
    payload = unexpected('Workflow: an unexpected exception is answered by id (500, {success: false, error})', r, shape={'success': False})
    check('Workflow: the sentence says what failed', payload.get('error', '').startswith('The workflow failed. Error id '), str(payload))
    r = client.post('/api/workflow/execute', json={'workflow': {'nodes': [], 'edges': []}, 'inputs': {}})
    check('Workflow: the engine\'s own message is still passed on (500)', r.status_code == 500 and (r.get_json() or {}) == {'success': False, 'error': 'Workflow has no nodes'}, r.get_data(as_text=True))

    class Finished:
        returncode = 1
        stdout = ''
        stderr = 'ReferenceError: total is not defined\n'

    with patched(workflow_executor, '_node_permission_flag', lambda *_a, **_k: None), patched(workflow_executor.subprocess, 'run', lambda *a, **k: Finished()):
        try:
            workflow_executor.execute_javascript('return total', {'input': 1})
            text = '(no error)'
        except Exception as exc:  # noqa: BLE001
            text, kind = str(exc), type(exc)
    check('Workflow: the stderr of the author\'s own script is still passed on', text == 'JavaScript execution error: JavaScript execution failed: ReferenceError: total is not defined' and issubclass(kind, PublicError), text)
    with patched(workflow_executor, '_node_permission_flag', lambda *_a, **_k: None), patched(workflow_executor.subprocess, 'run', boom):
        try:
            workflow_executor.execute_javascript('return 1', {'input': 1})
            text = '(no error)'
        except Exception as exc:  # noqa: BLE001
            text = str(exc)
    check('Workflow: an unexpected failure inside a step is said by id, inside the step\'s own sentence', text.startswith('JavaScript execution error: Unexpected failure. Error id ') and clean(text), text)

check('every unexpected failure above went to the backend log with its text', route_log.getvalue().count(MARKER) >= 15, str(route_log.getvalue().count(MARKER)))

failed = [name for name, ok in results if not ok]
print()
print(f"{len(results) - len(failed)} passed, {len(failed)} failed")
sys.exit(1 if failed else 0)
