#!/usr/bin/env python3
"""
The AI provider SDKs on the wire: backend/ai_chat.py's handlers run with the REAL installed SDKs
against a server on the loopback interface that answers with synthetic replies - no key, no
provider, no network beyond 127.0.0.1.

tests/anthropic_sdk_params.test.py and tests/ai_chat_gemini.test.py swap the SDK clients for fakes
and so pin down what the handlers hand to an SDK. This test pins down the other half, which a major
version of an SDK can change without a signature changing: what the SDK sends (the path, the API
version, the header the key travels in, the body), that the handlers read what the SDK makes of a
reply (text, thinking, the finish reason, a stream's events, a model list), what an error from the
provider becomes, and how many times a failing request is sent.

It also pins down the proxy rule the server relies on. backend/ai_chat.py passes no proxy to any
SDK: the process environment decides (HTTP_PROXY / HTTPS_PROXY / ALL_PROXY, and NO_PROXY for the
hosts that must be reached directly; backend/settings_store.py keeps the four out of the settings a
user can write). For each SDK: with a proxy in the environment the request goes to the proxy; with
the host in NO_PROXY as well it goes straight to the host and the proxy sees nothing - in the
upper-case and the lower-case spelling of the variables. The "proxy" is a listener on the loopback
interface that records the request line and answers 502.

The SDKs are pointed at the loopback server through the variables they read themselves
(OPENAI_BASE_URL, ANTHROPIC_BASE_URL, GOOGLE_GEMINI_BASE_URL); the Vertex AI and Bedrock paths need
cloud credentials and are covered by the two tests named above.

Run: backend/venv/bin/python tests/ai_sdk_wire.test.py
Exit code 0 = all checks passed, 1 = failure.
"""
import contextlib
import json
import os
import socket
import sys
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)
sys.path.insert(0, os.path.join(REPO, 'backend'))

# Nothing of the machine the test runs on: an empty HOME (no ~/.jacarium.env, no SDK profile or
# cloud credential file), no key, no base URL and no proxy from the caller's environment.
WORKDIR = tempfile.mkdtemp(prefix='ai-sdk-wire-test-')
os.environ['HOME'] = WORKDIR
os.environ['APP_AUTH_TOKEN'] = 'test-token'
PROXY_VARS = ('HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY')
for key in list(os.environ):
    if key.upper() in PROXY_VARS or key.upper().startswith(('OPENAI_', 'ANTHROPIC_', 'GEMINI_', 'GOOGLE_', 'CUSTOM_AI_', 'AWS_')):
        del os.environ[key]

FAKE_KEY = 'test-key-not-a-real-one'
failures = 0


def check(name, ok, detail=''):
    global failures
    print(f"{'PASS' if ok else 'FAIL'}: {name}" + (f' | {detail}' if detail and not ok else ''))
    if not ok:
        failures += 1


# ---------------------------------------------------------------------------
# The loopback "provider": every request is recorded; a section registers its routes
# ---------------------------------------------------------------------------
seen = []      # {'method', 'path', 'headers' (lower-case names), 'body'}
ROUTES = []    # (method, predicate(path), handler(request) -> (status, payload[, content type[, headers]]))


def route(method, predicate):
    def register(handler):
        ROUTES.append((method, predicate, handler))
        return handler
    return register


class Provider(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'

    def log_message(self, *args):
        pass

    def _handle(self, method):
        length = int(self.headers.get('Content-Length') or 0)
        raw = self.rfile.read(length) if length else b''
        try:
            body = json.loads(raw) if raw else None
        except ValueError:
            body = raw.decode('utf-8', 'replace')
        request = {'method': method, 'path': self.path, 'headers': {k.lower(): v for k, v in self.headers.items()}, 'body': body}
        seen.append(request)
        answer = (404, {'error': {'message': f'no route for {method} {self.path}'}})
        for route_method, predicate, handler in ROUTES:
            if route_method == method and predicate(self.path):
                answer = handler(request)
                break
        status, payload = answer[0], answer[1]
        content_type = answer[2] if len(answer) > 2 else 'application/json'
        data = payload if isinstance(payload, bytes) else json.dumps(payload).encode()
        self.send_response(status)
        self.send_header('Content-Type', content_type)
        self.send_header('Content-Length', str(len(data)))
        for name, value in (answer[3] if len(answer) > 3 else {}).items():
            self.send_header(name, value)
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        self._handle('GET')

    def do_POST(self):
        self._handle('POST')


provider = ThreadingHTTPServer(('127.0.0.1', 0), Provider)
provider.handle_error = lambda request, client_address: None  # a client dropping a kept-alive connection is not news
threading.Thread(target=provider.serve_forever, daemon=True).start()
BASE = f'http://127.0.0.1:{provider.server_address[1]}'

# The "proxy": records the request line of whatever connects, answers 502.
proxy_hits = []
_proxy_socket = socket.socket()
_proxy_socket.bind(('127.0.0.1', 0))
_proxy_socket.listen(16)
PROXY = f'http://127.0.0.1:{_proxy_socket.getsockname()[1]}'


def _proxy_loop():
    while True:
        try:
            connection, _ = _proxy_socket.accept()
        except OSError:
            return
        try:
            proxy_hits.append(connection.recv(8192).split(b'\r\n')[0].decode('latin-1'))
            connection.sendall(b'HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\nConnection: close\r\n\r\n')
        finally:
            connection.close()


threading.Thread(target=_proxy_loop, daemon=True).start()


@contextlib.contextmanager
def environment(**values):
    """os.environ with these variables for the duration (None removes one)."""
    before = {name: os.environ.get(name) for name in values}
    try:
        for name, value in values.items():
            if value is None:
                os.environ.pop(name, None)
            else:
                os.environ[name] = value
        yield
    finally:
        for name, value in before.items():
            if value is None:
                os.environ.pop(name, None)
            else:
                os.environ[name] = value


def proxy_checks(label, call):
    """The environment decides the proxy, and NO_PROXY keeps a host off it. `call` makes one
    request through a handler of backend/ai_chat.py and returns its reply."""
    for spelling in ('upper', 'lower'):
        def names(**values):
            return {(k if spelling == 'upper' else k.lower()): v for k, v in values.items()}

        # 1. a proxy and no NO_PROXY: the request is the proxy's, the provider sees nothing
        seen.clear()
        proxy_hits.clear()
        with environment(**names(HTTP_PROXY=PROXY, HTTPS_PROXY=PROXY, ALL_PROXY=PROXY)):
            try:
                call()
                went_through = False
            except Exception:  # noqa: BLE001 - the 502 of the "proxy", as whatever the SDK raises for it
                went_through = True
        check(f'{label}: with {"HTTP_PROXY" if spelling == "upper" else "http_proxy"} set the request goes to the proxy',
              went_through and proxy_hits and not seen, f'proxy={proxy_hits!r} provider={len(seen)}')

        # 2. the same proxy, and the host in NO_PROXY: straight to the host, nothing at the proxy
        seen.clear()
        proxy_hits.clear()
        with environment(**names(HTTP_PROXY=PROXY, HTTPS_PROXY=PROXY, ALL_PROXY=PROXY, NO_PROXY='127.0.0.1')):
            try:
                reply = call()
                error = None
            except Exception as e:  # noqa: BLE001
                reply, error = None, f'{type(e).__name__}: {e}'
        check(f'{label}: with the host in {"NO_PROXY" if spelling == "upper" else "no_proxy"} as well it is reached directly, the proxy sees nothing',
              error is None and reply is not None and seen and not proxy_hits, f'error={error!r} proxy={proxy_hits!r} provider={len(seen)}')
    seen.clear()
    proxy_hits.clear()


import extensions  # noqa: E402
import ai_chat  # noqa: E402

settings = {}
ai_chat.setting = lambda key, default=None: settings.get(key, default)

app = extensions.app
app.register_blueprint(ai_chat.ai_chat_bp)
http = app.test_client()
APP_HEADERS = {'X-App-Token': 'test-token'}

MESSAGES = [{'role': 'system', 'content': 'be brief'}, {'role': 'user', 'content': 'hi'}]

# ---------------------------------------------------------------------------
# OpenAI
# ---------------------------------------------------------------------------
import openai  # noqa: E402

print(f'--- openai {openai.__version__}')
openai_state = {'status': 200, 'finish_reason': 'stop'}


@route('POST', lambda path: path == '/v1/chat/completions')
def openai_chat(request):
    if openai_state['status'] != 200:
        return (openai_state['status'], {'error': {'message': 'synthetic provider error', 'type': 'invalid_request_error', 'code': None}},
                'application/json', {'retry-after': '0'})
    return (200, {'id': 'chatcmpl-synthetic', 'object': 'chat.completion', 'created': 1, 'model': request['body'].get('model'),
                  'choices': [{'index': 0, 'message': {'role': 'assistant', 'content': 'synthetic openai reply'},
                               'finish_reason': openai_state['finish_reason']}],
                  'usage': {'prompt_tokens': 1, 'completion_tokens': 1, 'total_tokens': 2}})


@route('GET', lambda path: path.split('?')[0] == '/v1/models')
def openai_models(request):
    return (200, {'object': 'list', 'data': [
        {'id': 'gpt-4o', 'object': 'model', 'created': 1, 'owned_by': 'synthetic'},
        {'id': 'gpt-4o-mini', 'object': 'model', 'created': 1, 'owned_by': 'synthetic'},
        {'id': 'text-embedding-synthetic', 'object': 'model', 'created': 1, 'owned_by': 'synthetic'},
    ]})


settings.clear()
settings.update({'OPENAI_API_KEY': FAKE_KEY})
with environment(OPENAI_BASE_URL=f'{BASE}/v1'):
    seen.clear()
    reply = ai_chat.handle_openai_chat(MESSAGES, 'gpt-4o-mini', 0.3, 64)
    sent = seen[-1] if seen else {'headers': {}, 'body': {}}
    check('OpenAI: a chat is one POST to /v1/chat/completions, the key as a bearer token',
          len(seen) == 1 and sent['path'] == '/v1/chat/completions' and sent['headers'].get('authorization') == f'Bearer {FAKE_KEY}', repr(seen))
    check('OpenAI: the body carries the model, both messages, max_tokens and the temperature, and nothing else',
          sent['body'] == {'model': 'gpt-4o-mini', 'messages': MESSAGES, 'max_tokens': 64, 'temperature': 0.3}, repr(sent['body']))
    check('OpenAI: the reply is the message content, with its finish reason',
          str(reply) == 'synthetic openai reply' and reply.finish_reason == 'stop', f'{reply!r} {getattr(reply, "finish_reason", None)!r}')

    seen.clear()
    ai_chat.handle_openai_chat(MESSAGES, 'o3', 0.3, 64)
    check('OpenAI: a reasoning model is sent no temperature', seen and 'temperature' not in seen[-1]['body'], repr(seen))

    openai_state['finish_reason'] = 'length'
    reply = ai_chat.handle_openai_chat(MESSAGES, 'gpt-4o-mini', 0.3, 64)
    check('OpenAI: a reply cut off by the limit says so (finish reason "length")',
          reply.finish_reason == 'length' and ai_chat.is_truncated(reply.finish_reason), repr(reply.finish_reason))
    openai_state['finish_reason'] = 'stop'

    # errors: what the provider answers becomes the SDK's typed error; the key is not in its text
    for status, error_name, attempts in ((401, 'AuthenticationError', 1), (400, 'BadRequestError', 1), (429, 'RateLimitError', 3), (500, 'InternalServerError', 3)):
        openai_state['status'] = status
        seen.clear()
        try:
            ai_chat.handle_openai_chat(MESSAGES, 'gpt-4o-mini', 0.3, 64)
            raised = None
        except Exception as e:  # noqa: BLE001
            raised = e
        check(f'OpenAI: a {status} is raised as openai.{error_name} after {attempts} request(s), without the key in its text',
              type(raised).__name__ == error_name and isinstance(raised, getattr(openai, error_name)) and len(seen) == attempts
              and 'synthetic provider error' in str(raised) and FAKE_KEY not in str(raised), f'{type(raised).__name__}: {raised} ({len(seen)} requests)')
    openai_state['status'] = 200

    # the model list of GET /api/ai/models (the module-level client)
    seen.clear()
    listed = http.get('/api/ai/models', headers=APP_HEADERS)
    models = (listed.get_json() or {}).get('models', listed.get_json() or {})
    check('OpenAI: GET /api/ai/models asks /v1/models with the key and lists the known chat models it finds',
          listed.status_code == 200 and [r['path'].split('?')[0] for r in seen] == ['/v1/models']
          and seen[0]['headers'].get('authorization') == f'Bearer {FAKE_KEY}' and models.get('openai') == ['gpt-4o', 'gpt-4o-mini'],
          f'{listed.status_code} {listed.get_data(as_text=True)[:300]} {[r["path"] for r in seen]}')

    proxy_checks('OpenAI', lambda: ai_chat.handle_openai_chat(MESSAGES, 'gpt-4o-mini', 0.3, 64))

# ---------------------------------------------------------------------------
# Anthropic
# ---------------------------------------------------------------------------
import anthropic  # noqa: E402

print(f'--- anthropic {anthropic.__version__}')
anthropic_state = {'status': 200, 'stop_reason': 'end_turn'}


def _sse(events):
    return ''.join(f'event: {event["type"]}\ndata: {json.dumps(event)}\n\n' for event in events).encode()


@route('POST', lambda path: path.split('?')[0] == '/v1/messages')
def anthropic_messages(request):
    body = request['body'] or {}
    if anthropic_state['status'] != 200:
        kind = {401: 'authentication_error', 400: 'invalid_request_error', 429: 'rate_limit_error'}.get(anthropic_state['status'], 'api_error')
        return (anthropic_state['status'], {'type': 'error', 'error': {'type': kind, 'message': 'synthetic provider error'}},
                'application/json', {'retry-after': '0'})
    usage = {'input_tokens': 1, 'output_tokens': 1}
    message = {'id': 'msg_synthetic', 'type': 'message', 'role': 'assistant', 'model': body.get('model'),
               'stop_reason': anthropic_state['stop_reason'], 'stop_sequence': None, 'usage': usage}
    if not body.get('stream'):
        return (200, dict(message, content=[
            {'type': 'thinking', 'thinking': 'synthetic thought', 'signature': 'synthetic'},
            {'type': 'text', 'text': 'synthetic '}, {'type': 'text', 'text': 'anthropic reply'}]))
    return (200, _sse([
        {'type': 'message_start', 'message': dict(message, content=[], stop_reason=None)},
        {'type': 'content_block_start', 'index': 0, 'content_block': {'type': 'thinking', 'thinking': '', 'signature': ''}},
        {'type': 'content_block_delta', 'index': 0, 'delta': {'type': 'thinking_delta', 'thinking': 'let me see'}},
        {'type': 'content_block_delta', 'index': 0, 'delta': {'type': 'signature_delta', 'signature': 'synthetic'}},
        {'type': 'content_block_stop', 'index': 0},
        {'type': 'content_block_start', 'index': 1, 'content_block': {'type': 'text', 'text': ''}},
        {'type': 'content_block_delta', 'index': 1, 'delta': {'type': 'text_delta', 'text': 'Hello'}},
        {'type': 'content_block_delta', 'index': 1, 'delta': {'type': 'text_delta', 'text': ' there'}},
        {'type': 'content_block_stop', 'index': 1},
        {'type': 'message_delta', 'delta': {'stop_reason': anthropic_state['stop_reason'], 'stop_sequence': None}, 'usage': {'output_tokens': 4}},
        {'type': 'message_stop'},
    ]), 'text/event-stream')


settings.clear()
settings.update({'ANTHROPIC_API_KEY': FAKE_KEY})
with environment(ANTHROPIC_BASE_URL=BASE):
    seen.clear()
    reply = ai_chat.handle_anthropic_chat(MESSAGES, 'claude-synthetic', 0.3, 64)
    sent = seen[-1] if seen else {'headers': {}, 'body': {}}
    check('Anthropic: a chat is one POST to /v1/messages with the API version the SDK was released for',
          len(seen) == 1 and sent['path'].split('?')[0] == '/v1/messages' and sent['headers'].get('anthropic-version') == '2026-10-21', repr(seen))
    # anthropic 2 sends the key as a bearer token (1.x: the x-api-key header). A gateway in front of
    # the API that reads x-api-key has to read Authorization instead - docs/security/urgent-updates.md.
    check('Anthropic: the key travels once, as "Authorization: Bearer" (anthropic 1.x sent it as x-api-key)',
          sent['headers'].get('authorization') == f'Bearer {FAKE_KEY}' and 'x-api-key' not in sent['headers'],
          repr({k: v for k, v in sent['headers'].items() if k in ('authorization', 'x-api-key')}))
    check('Anthropic: the body carries the model, max_tokens, the system prompt and the user message - and no sampling parameter (a 400 on this API version)',
          sent['body'] == {'model': 'claude-synthetic', 'max_tokens': 64, 'system': 'be brief', 'messages': [{'role': 'user', 'content': 'hi'}]}, repr(sent['body']))
    check('Anthropic: the reply is the text blocks joined, the thinking block left out, with the stop reason',
          str(reply) == 'synthetic anthropic reply' and reply.finish_reason == 'end_turn', f'{reply!r} {getattr(reply, "finish_reason", None)!r}')

    anthropic_state['stop_reason'] = 'max_tokens'
    reply = ai_chat.handle_anthropic_chat(MESSAGES, 'claude-synthetic', 0.3, 64)
    check('Anthropic: a reply cut off by the limit says so (stop reason "max_tokens")',
          reply.finish_reason == 'max_tokens' and ai_chat.is_truncated(reply.finish_reason), repr(reply.finish_reason))
    anthropic_state['stop_reason'] = 'end_turn'

    # the stream: the SDK's events (its own "thinking" / "text" / "signature" helper events among
    # them) become thinking_start, thinking, thinking_end, the text deltas, and the finish reason
    seen.clear()
    events = list(ai_chat.handle_anthropic_chat_stream(MESSAGES, 'claude-synthetic', 0.3, 64))
    sent = seen[-1] if seen else {'headers': {}, 'body': {}}
    check('Anthropic: a streamed chat asks for a stream, the system prompt as a text block, no sampling parameter',
          len(seen) == 1 and sent['body'] == {'model': 'claude-synthetic', 'max_tokens': 64, 'stream': True,
                                              'system': [{'type': 'text', 'text': 'be brief'}], 'messages': [{'role': 'user', 'content': 'hi'}]}, repr(sent['body']))
    check('Anthropic: the stream yields thinking_start, thinking, thinking_end, the text deltas, then the finish reason', events == [
        {'type': 'thinking_start'}, {'type': 'thinking', 'content': 'let me see'}, {'type': 'thinking_end'},
        {'type': 'content', 'content': 'Hello'}, {'type': 'content', 'content': ' there'},
        {'type': 'finish', 'reason': 'end_turn'},
    ], repr(events))

    for status, error_name, attempts in ((401, 'AuthenticationError', 1), (400, 'BadRequestError', 1), (429, 'RateLimitError', 3), (500, 'InternalServerError', 3)):
        anthropic_state['status'] = status
        seen.clear()
        try:
            ai_chat.handle_anthropic_chat(MESSAGES, 'claude-synthetic', 0.3, 64)
            raised = None
        except Exception as e:  # noqa: BLE001
            raised = e
        check(f'Anthropic: a {status} is raised as anthropic.{error_name} after {attempts} request(s), without the key in its text',
              type(raised).__name__ == error_name and isinstance(raised, getattr(anthropic, error_name)) and len(seen) == attempts
              and 'synthetic provider error' in str(raised) and FAKE_KEY not in str(raised), f'{type(raised).__name__}: {raised} ({len(seen)} requests)')
        seen.clear()
        try:
            list(ai_chat.handle_anthropic_chat_stream(MESSAGES, 'claude-synthetic', 0.3, 64))
            raised = None
        except Exception as e:  # noqa: BLE001
            raised = e
        check(f'Anthropic: ...and the same for a streamed chat ({status})',
              isinstance(raised, getattr(anthropic, error_name)) and len(seen) == attempts and FAKE_KEY not in str(raised),
              f'{type(raised).__name__}: {raised} ({len(seen)} requests)')
    anthropic_state['status'] = 200

    proxy_checks('Anthropic', lambda: ai_chat.handle_anthropic_chat(MESSAGES, 'claude-synthetic', 0.3, 64))
    proxy_checks('Anthropic (streamed)', lambda: list(ai_chat.handle_anthropic_chat_stream(MESSAGES, 'claude-synthetic', 0.3, 64)))

# The model list of GET /api/ai/models is a plain HTTP request of the backend's own (no SDK): the
# Models endpoint answers the same on both API versions and takes the key as x-api-key.
import requests  # noqa: E402

model_requests = []


class _ModelsAnswer:
    status_code = 200

    @staticmethod
    def json():
        return {'data': [{'id': 'claude-synthetic', 'display_name': 'Claude Synthetic'}], 'has_more': False}


def _fake_get(url, headers=None, params=None, timeout=None, **kwargs):
    model_requests.append((url, headers or {}, params, timeout))
    return _ModelsAnswer()


_real_get = requests.get
requests.get = _fake_get
try:
    listed = http.get('/api/ai/models', headers=APP_HEADERS)
finally:
    requests.get = _real_get
models = listed.get_json() or {}
check('Anthropic: GET /api/ai/models asks api.anthropic.com/v1/models once, with the key and the API version, and lists the model with its name',
      len(model_requests) == 1 and model_requests[0][0] == 'https://api.anthropic.com/v1/models'
      and model_requests[0][1].get('x-api-key') == FAKE_KEY and model_requests[0][1].get('anthropic-version') == '2026-10-21'
      and models.get('anthropic') == [{'id': 'claude-synthetic', 'label': 'Claude Synthetic'}], f'{model_requests!r} {models.get("anthropic")!r}')

# ---------------------------------------------------------------------------
# Gemini (google-genai), the API-key path
# ---------------------------------------------------------------------------
from google import genai  # noqa: E402

print(f'--- google-genai {genai.__version__}')
gemini_state = {'status': 200, 'finish_reason': 'STOP'}


@route('POST', lambda path: ':generateContent' in path)
def gemini_generate(request):
    if gemini_state['status'] != 200:
        return (gemini_state['status'], {'error': {'code': gemini_state['status'], 'message': 'synthetic provider error', 'status': 'SYNTHETIC'}})
    return (200, {'candidates': [{'content': {'role': 'model', 'parts': [{'text': 'synthetic gemini reply'}]},
                                  'finishReason': gemini_state['finish_reason'], 'index': 0}],
                  'usageMetadata': {'promptTokenCount': 1, 'candidatesTokenCount': 1, 'totalTokenCount': 2}})


@route('GET', lambda path: path.split('?')[0].endswith('/models'))
def gemini_models(request):
    return (200, {'models': [
        {'name': 'models/gemini-synthetic-chat', 'supportedGenerationMethods': ['generateContent', 'countTokens']},
        {'name': 'models/embedding-synthetic', 'supportedGenerationMethods': ['embedContent']},
        {'name': 'models/gemini-synthetic-flash', 'supportedGenerationMethods': ['generateContent']},
    ]})


settings.clear()
settings.update({'GEMINI_API_KEY': FAKE_KEY})
with environment(GOOGLE_GEMINI_BASE_URL=BASE):
    seen.clear()
    reply = ai_chat.handle_gemini_chat(MESSAGES, 'gemini-synthetic-chat', 0.3, 64)
    sent = seen[-1] if seen else {'headers': {}, 'body': {}, 'path': ''}
    # google-genai 3 moved the Gemini Developer API default from v1beta to v1, where the "-latest"
    # aliases and the preview models do not exist; backend/ai_chat.py names v1beta itself
    # (GEMINI_API_VERSION), so the models a user has chosen keep working.
    check('Gemini: a chat is one POST to /v1beta/models/<model>:generateContent (the API version the backend names, not the SDK default)',
          len(seen) == 1 and sent['path'].split('?')[0] == '/v1beta/models/gemini-synthetic-chat:generateContent', repr([r['path'] for r in seen]))
    check('Gemini: the key travels as x-goog-api-key, not in the address',
          sent['headers'].get('x-goog-api-key') == FAKE_KEY and FAKE_KEY not in sent['path'], repr(sent['path']))
    body = sent['body'] or {}
    check('Gemini: the body carries the user message, the system instruction, the temperature and the output limit',
          body.get('contents') == [{'parts': [{'text': 'hi'}], 'role': 'user'}]
          and (body.get('systemInstruction') or {}).get('parts') == [{'text': 'be brief'}]
          and body.get('generationConfig') == {'temperature': 0.3, 'maxOutputTokens': 64}, repr(body))
    check('Gemini: the reply is the candidate text, with its finish reason',
          str(reply) == 'synthetic gemini reply' and reply.finish_reason == 'STOP', f'{reply!r} {getattr(reply, "finish_reason", None)!r}')

    gemini_state['finish_reason'] = 'MAX_TOKENS'
    reply = ai_chat.handle_gemini_chat(MESSAGES, 'gemini-synthetic-chat', 0.3, 64)
    check('Gemini: a reply cut off by the limit says so (finish reason "MAX_TOKENS")',
          reply.finish_reason == 'MAX_TOKENS' and ai_chat.is_truncated(reply.finish_reason), repr(reply.finish_reason))
    gemini_state['finish_reason'] = 'STOP'

    # an earlier user message is replayed through the chat: two requests, the second with the history
    seen.clear()
    ai_chat.handle_gemini_chat([{'role': 'user', 'content': 'first'}, {'role': 'assistant', 'content': 'ignored'}, {'role': 'user', 'content': 'second'}],
                               'gemini-synthetic-chat', 0.3, 64)
    texts = [[part.get('text') for content in (r['body'] or {}).get('contents', []) for part in content.get('parts', [])] for r in seen]
    check('Gemini: earlier user messages are replayed through the chat, the last one sent with the history',
          texts == [['first'], ['first', 'synthetic gemini reply', 'second']], repr(texts))

    for status, error_name in ((400, 'ClientError'), (401, 'ClientError'), (429, 'ClientError'), (500, 'ServerError')):
        gemini_state['status'] = status
        seen.clear()
        try:
            ai_chat.handle_gemini_chat(MESSAGES, 'gemini-synthetic-chat', 0.3, 64)
            raised = None
        except Exception as e:  # noqa: BLE001
            raised = e
        from google.genai import errors as genai_errors
        check(f'Gemini: a {status} is raised as google.genai.errors.{error_name} after one request, without the key in its text',
              isinstance(raised, getattr(genai_errors, error_name)) and len(seen) == 1
              and 'synthetic provider error' in str(raised) and FAKE_KEY not in str(raised), f'{type(raised).__name__}: {raised} ({len(seen)} requests)')
    gemini_state['status'] = 200

    seen.clear()
    listed = http.get('/api/ai/models', headers=APP_HEADERS)
    models = listed.get_json() or {}
    check('Gemini: GET /api/ai/models asks /v1beta/models and lists the models that generate content, by their short name',
          listed.status_code == 200 and [r['path'].split('?')[0] for r in seen] == ['/v1beta/models']
          and models.get('gemini') == ['gemini-synthetic-chat', 'gemini-synthetic-flash'],
          f'{listed.status_code} {[r["path"] for r in seen]} {models.get("gemini")!r}')

    proxy_checks('Gemini', lambda: ai_chat.handle_gemini_chat(MESSAGES, 'gemini-synthetic-chat', 0.3, 64))

provider.shutdown()
_proxy_socket.close()

print()
if failures:
    print(f'{failures} check(s) failed')
    sys.exit(1)
print('All checks passed')
