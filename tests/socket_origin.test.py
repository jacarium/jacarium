#!/usr/bin/env python3
"""
Which Origin a live connection (Socket.IO) of a self-hosted server is accepted from (backend/extensions.py:
_socket_origin_allowed, origin_is_own; backend/server_files.py checks the same again in its connect handler).

THE BUG: the server accepted exactly the request's own scheme://host. Behind a second reverse proxy that does not
pass the browser's Host on (seen with Caddy 2.11 and an HTTPS upstream: the upstream's address arrives as Host) the backend saw
"127.0.0.1:8443" for a page at the server's public name: every /socket.io/ request of a browser was answered
400 "Not an accepted origin." - no output in the Run panel, a terminal with a cursor and nothing else - while
every other request of the page worked.

THE FIX: the names the server was DEPLOYED under are its own origins too: the names of its certificate (TLS_SAN)
with https on any port, and exactly the origin of JACARIUM_PUBLIC_URL.

What this proves (synthetic names only; a throwaway HOME; no server is started):
  - the request's own host is accepted as before, with the proxy's X-Forwarded-Proto / -Host;
  - with the Host replaced by a proxy, a page at a deployed name is accepted: a DNS name and an IP of TLS_SAN
    (https only, any port), the origin of JACARIUM_PUBLIC_URL (exactly) - also when that domain is in no
    certificate name, which is what deploy-to-host.sh --public-url gives a console behind somebody's own proxy;
  - another site, the deployed name over http, a look-alike name and an empty setting are refused;
  - a request without an Origin (not a browser page) is left to the session check, as before;
  - Socket.IO is created with that rule on a proxied server.

  backend/venv/bin/python tests/socket_origin.test.py
"""
import os
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
BACKEND = os.path.join(os.path.dirname(HERE), 'backend')
TMP = tempfile.mkdtemp(prefix='jacarium-socket-origin-')
for name in [k for k in os.environ if k.startswith('JACARIUM_')] + ['TLS_SAN', 'APP_AUTH_TOKEN']:
    os.environ.pop(name, None)
os.environ.update({'HOME': TMP, 'JACARIUM_AUTH_MODE': 'accounts'})
sys.path.insert(0, BACKEND)

import extensions  # noqa: E402

failed = 0


def check(name, ok, detail=''):
    global failed
    print(f"{'PASS' if ok else 'FAIL'}: {name}{' | ' + str(detail) if detail and not ok else ''}")
    if not ok:
        failed += 1


allowed = extensions._socket_origin_allowed
# what gunicorn hands over behind the container's Caddy, reached directly ...
DIRECT = {'wsgi.url_scheme': 'http', 'HTTP_HOST': 'console.test:8443', 'HTTP_X_FORWARDED_PROTO': 'https', 'HTTP_X_FORWARDED_HOST': 'console.test:8443'}
# ... and through a second proxy that sent its upstream's address as Host
REPLACED = {'wsgi.url_scheme': 'http', 'HTTP_HOST': '127.0.0.1:8443', 'HTTP_X_FORWARDED_PROTO': 'https', 'HTTP_X_FORWARDED_HOST': '127.0.0.1:8443'}

check('the request\'s own host is accepted, with the proxy\'s scheme', allowed('https://console.test:8443', DIRECT))
check('...another site is not', not allowed('https://elsewhere.test', DIRECT))
check('no Origin (not a browser page): left to the session check', allowed(None, DIRECT) and allowed('', REPLACED))
check('with the Host replaced and nothing deployed under that name, the page is refused (the bug\'s 400)', not allowed('https://console.test', REPLACED))

os.environ['TLS_SAN'] = 'IP:192.0.2.10, DNS:console.test,DNS:Other.Console.test'
check('a name of the certificate (TLS_SAN) is the server\'s own origin', allowed('https://console.test', REPLACED) and extensions.origin_is_own('https://console.test'))
check('...on any port, whatever its case', allowed('https://console.test:9443', REPLACED) and allowed('https://other.console.TEST', REPLACED))
check('...and its IP address', allowed('https://192.0.2.10:8443', REPLACED))
check('...over https only', not allowed('http://console.test', REPLACED))
check('a look-alike name, a subdomain and another site are refused', not allowed('https://console.test.elsewhere.test', REPLACED) and not allowed('https://sub.console.test', REPLACED) and not allowed('https://elsewhere.test', REPLACED))
check('"null" and nonsense are refused', not allowed('null', REPLACED) and not allowed('https://', REPLACED) and not allowed('console.test', REPLACED) and not allowed('https://[', REPLACED))

os.environ.pop('TLS_SAN')
os.environ['JACARIUM_PUBLIC_URL'] = 'https://public.test/some/path'
check('the origin of JACARIUM_PUBLIC_URL is the server\'s own', allowed('https://public.test', REPLACED))
check('...exactly: not another port, scheme or name', not allowed('https://public.test:8443', REPLACED) and not allowed('http://public.test', REPLACED) and not allowed('https://console.test', REPLACED))
# a deployment behind the administrator's own proxy and domain (deploy-to-host.sh --public-url): the certificate
# carries the address and the host's names, the domain is in JACARIUM_PUBLIC_URL ONLY
os.environ['TLS_SAN'] = 'IP:192.0.2.10,DNS:console.test'
os.environ['JACARIUM_PUBLIC_URL'] = 'https://jacarium.their-domain.example'
check('a domain that is only in JACARIUM_PUBLIC_URL (not a name of the certificate) is the server\'s own',
      allowed('https://jacarium.their-domain.example', REPLACED) and extensions.origin_is_own('https://jacarium.their-domain.example') and allowed('https://console.test', REPLACED))
check('...and nothing near it is: a subdomain, the parent domain, a look-alike, http',
      not allowed('https://x.jacarium.their-domain.example', REPLACED) and not allowed('https://their-domain.example', REPLACED)
      and not allowed('https://jacarium.their-domain.example.elsewhere.test', REPLACED) and not allowed('http://jacarium.their-domain.example', REPLACED))
os.environ.pop('TLS_SAN')
check('without the setting that domain is refused (what a deployment that was not told its public URL answered)',
      not (os.environ.pop('JACARIUM_PUBLIC_URL') and allowed('https://jacarium.their-domain.example', REPLACED)))
os.environ['JACARIUM_PUBLIC_URL'] = 'https://Jacarium.Their-Domain.example:443/'
check('the scheme\'s own port and the case of the name do not matter: a browser writes neither', allowed('https://jacarium.their-domain.example', REPLACED) and not allowed('https://jacarium.their-domain.example:8443', REPLACED))
os.environ['JACARIUM_PUBLIC_URL'] = 'https://jacarium.their-domain.example:8443'
check('another port is part of the origin', allowed('https://jacarium.their-domain.example:8443', REPLACED) and not allowed('https://jacarium.their-domain.example', REPLACED))
os.environ['JACARIUM_PUBLIC_URL'] = 'https://jacarium.their-domain.example:port'
check('a port that is not a number adds nothing and breaks nothing', not allowed('https://jacarium.their-domain.example', REPLACED) and allowed('https://127.0.0.1:8443', REPLACED))
os.environ['JACARIUM_PUBLIC_URL'] = 'https://['
check('a setting that cannot be read as a URL breaks nothing', not allowed('https://public.test', REPLACED) and allowed('https://127.0.0.1:8443', REPLACED))
os.environ['JACARIUM_PUBLIC_URL'] = 'not a url'
check('a setting that is not a URL adds nothing', not allowed('https://public.test', REPLACED) and not extensions.origin_is_own('not a url'))
os.environ.pop('JACARIUM_PUBLIC_URL')

check('Socket.IO uses that rule on a proxied server', extensions.PROXIED_SAME_ORIGIN and extensions.socketio.server.eio.cors_allowed_origins is allowed, repr(extensions.socketio.server.eio.cors_allowed_origins))

print('\nAll checks passed' if not failed else f'\n{failed} check(s) FAILED')
sys.exit(1 if failed else 0)
