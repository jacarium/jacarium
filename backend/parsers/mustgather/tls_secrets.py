import os
import yaml
from datetime import datetime, timezone

from parsers.findings import finding, recall, remember, sort_findings, no_data
from parsers.mustgather._common import resolve_data_dir, safe_load, safe_load_all, list_items, unreadable, unreadable_finding
from parsers.mustgather import detail
from parsers import reportfs

SOON_DAYS = 30       # a certificate that ends within this many days is a warning
WINDOW_DAYS = 60     # ... within this many it is "Expiring Soon" (a note)


def expiry_status(expiry_time, current_time):
    """(status, days left, the words) of a certificate's end against the gather's time: 'Expired', 'Expiring Soon'
    (within WINDOW_DAYS) or 'Valid'. The one verdict of every page that shows a certificate (TLS Secrets, Route)."""
    days_left = (expiry_time - current_time).total_seconds() / 86400
    if days_left < 0:
        return "Expired", days_left, f"{abs(int(days_left))} days ago"
    if days_left <= WINDOW_DAYS:
        return "Expiring Soon", days_left, f"{int(days_left)} days left"
    return "Valid", days_left, f"{int(days_left)} days left"


def parse(directory):
    result = []

    # Get collection timestamp from must-gather
    original_directory = directory
    timestamp_file = os.path.join(original_directory, "timestamp")
    collection_time = None

    if reportfs.exists(timestamp_file):
        try:
            with reportfs.open(timestamp_file, 'r') as f:
                lines = f.readlines()
                if len(lines) >= 1:
                    # Parse first line: "2026-04-13 14:02:58.640004158 -0700 PDT m=+0.146292020"
                    first_line = lines[0].strip()

                    # Extract datetime and timezone: "2026-04-13 14:02:58.640004158 -0700"
                    import re
                    datetime_match = re.match(r'(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})\.?\d* ([+-]\d{4})', first_line)
                    if datetime_match:
                        dt_str = datetime_match.group(1)  # "2026-04-13 14:02:58"
                        tz_str = datetime_match.group(2)  # "-0700"

                        # Parse timezone offset
                        tz_sign = 1 if tz_str[0] == '+' else -1
                        tz_hours = int(tz_str[1:3])  # "07"
                        tz_minutes = int(tz_str[3:5])  # "00"
                        from datetime import timedelta
                        tz_offset = timedelta(hours=tz_sign * tz_hours, minutes=tz_sign * tz_minutes)

                        # Parse datetime as naive, then convert to UTC
                        naive_dt = datetime.fromisoformat(dt_str.replace(' ', 'T'))
                        # The local time minus the offset gives UTC
                        # e.g., 14:02 PDT (-0700) -> 14:02 - (-7 hours) = 21:02 UTC
                        collection_time = naive_dt.replace(tzinfo=timezone.utc) - tz_offset
        except Exception as e:
            import traceback
            print(f"Error parsing timestamp: {e}")
            traceback.print_exc()

    # If we couldn't get collection time, fall back to current time
    if not collection_time:
        collection_time = datetime.now(timezone.utc)

    directory = resolve_data_dir(directory)

    # Look for namespaces/*/core/secrets.yaml files
    namespaces_path = os.path.join(directory, "namespaces")

    if not reportfs.exists(namespaces_path):
        return result

    # Find all secrets.yaml files
    secrets_files = reportfs.glob(os.path.join(namespaces_path, "*", "core", "secrets.yaml"))

    current_time = collection_time
    sixty_days_seconds = 60 * 24 * 3600

    for filepath in secrets_files:
        try:
            with reportfs.open(filepath, "r") as f:
                data = safe_load(f)

            # a SecretList (items may be null or empty: an empty namespace), a single Secret, or an empty document
            items = list_items(data, 'Secret')

            for secret in items:
                if not secret:
                    continue

                metadata = secret.get("metadata", {})
                annotations = metadata.get("annotations", {})

                # Only process secrets with certificate expiry annotation
                expiry_str = annotations.get("auth.openshift.io/certificate-not-after")
                if not expiry_str:
                    continue

                try:
                    # Parse ISO 8601 format: 2026-06-10T20:19:26Z
                    expiry_time = datetime.fromisoformat(expiry_str.replace('Z', '+00:00'))

                    status, days_left, days_display = expiry_status(expiry_time, current_time)

                    result.append({
                        "weak": weak_of(secret),
                        "namespace": metadata.get("namespace", ""),
                        "name": metadata.get("name", ""),
                        "type": secret.get("type", ""),
                        "expiry": expiry_str,
                        "expiry_timestamp": expiry_time.isoformat(),
                        "days_left": days_left,
                        "days_display": days_display,
                        "status": status,
                        "created": metadata.get("creationTimestamp", ""),
                        "annotations": annotations,
                        "raw": secret,
                        # the detail page's data: field ownership (a Secret has no conditions)
                        "detail": detail.generic_detail(secret, [], collection_time, "the secret"),
                    })

                except Exception as e:
                    # Skip secrets with invalid date format
                    continue

        except Exception as e:   # a broken file: a readable reason, never the raw exception
            result.append(unreadable(filepath, e, directory))

    # expired first, then expiring soonest
    result.sort(key=lambda t: (0 if t.get('status') == 'Expired' else (1 if t.get('status') == 'Expiring Soon' else 2), t.get('days_left', 0)))
    remember(('tls_secrets', directory), findings_for(result))
    return result


def weak_of(secret):
    """What is weak about the certificate a Secret carries in tls.crt (_certs.strength: an RSA key under 2048
    bits, a SHA-1 signature): ['RSA 1024', 'SHA-1'], [] when it is sound or the value was not collected."""
    import base64
    from parsers.mustgather import _certs
    raw = (secret.get("data") or {}).get("tls.crt") if isinstance(secret.get("data"), dict) else None
    if not isinstance(raw, str) or len(raw) > _certs.MAX_PEM_BYTES * 2:
        return []
    try:
        cert = _certs.read_pem(base64.b64decode(raw, validate=False).decode("utf-8", "replace"))
    except Exception:  # noqa: BLE001 - not base64: not a certificate
        return []
    return cert["weak"] if cert else []


def findings(directory):
    # the parser's list, or the one way to say the gather holds nothing of this (never a GOOD without data)
    return recall(('tls_secrets', resolve_data_dir(directory)), lambda: parse(directory)) or [no_data('No TLS secrets in this must-gather', ['namespaces/*/core/secrets.yaml'], 'secrets are not collected by default; trimmed gather')]


def findings_for(secrets):
    """The Findings strip: expired certificates (bad), ones expiring within 30 days (warn) and within 60 (info), the
    counts."""
    out = []
    broken = unreadable_finding([t for t in secrets if t.get('file') and not t.get('status')], 'secrets')
    if broken:
        out.append(broken)
    secrets = [t for t in secrets if t.get('status')]
    expired = [t for t in secrets if t.get('status') == 'Expired']
    soon = [t for t in secrets if t.get('status') == 'Expiring Soon' and t.get('days_left', 99) <= 30]
    later = [t for t in secrets if t.get('status') == 'Expiring Soon' and t.get('days_left', 0) > 30]
    if expired:
        out.append(finding('bad', f"{len(expired)} certificate{'s' if len(expired) != 1 else ''} expired", ', '.join(f"{t['namespace']}/{t['name']} ({t['days_display']})" for t in expired[:5]) + (' …' if len(expired) > 5 else ''), count=len(expired)))
    if soon:
        out.append(finding('warn', f"{len(soon)} certificate{'s' if len(soon) != 1 else ''} expire within 30 days", ', '.join(f"{t['namespace']}/{t['name']} ({t['days_display']})" for t in soon[:5]) + (' …' if len(soon) > 5 else ''), count=len(soon)))
    if later:
        out.append(finding('info', f"{len(later)} certificate{'s' if len(later) != 1 else ''} expire within 60 days", ', '.join(f"{t['namespace']}/{t['name']} ({t['days_display']})" for t in later[:5]) + (' …' if len(later) > 5 else ''), count=len(later)))
    weak = [t for t in secrets if t.get('weak')]
    if weak:
        out.append(finding('warn', f"{len(weak)} certificate{'s' if len(weak) != 1 else ''} with a weak key or signature", ', '.join(f"{t['namespace']}/{t['name']} ({', '.join(t['weak'])})" for t in weak[:5]) + (' …' if len(weak) > 5 else ''), count=len(weak)))
    if not secrets:
        out.append(finding('info', 'No certificate secrets in this must-gather', 'no secret carries the auth.openshift.io/certificate-not-after annotation'))
    elif not any(f['severity'] in ('bad', 'warn') for f in out):
        out.append(finding('good', f"{len(secrets)} certificates, none expired or expiring within 30 days"))
    return sort_findings(out)
