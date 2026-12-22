"""backend/parsers/mustgather/_certs.py reads a certificate's key and signature with the installed cryptography
without a warning, for every key type - a DSA key included.

cryptography 51 deprecates DSA: loading a DSA certificate's public key and naming a type of
cryptography.hazmat.primitives.asymmetric.dsa raise CryptographyDeprecationWarning (a UserWarning, so it would be
printed into the backend's log for every certificate read). The reader therefore no longer names the dsa module
and reads the key with that warning silenced; a DSA key is still named ("DSA 1024") and an under-sized one still
listed as weak. This test builds the certificates in memory (invented names, example.com) and reads each with
every warning turned into an error.

1. RSA 2048, EC P-256, Ed25519: the key as words, the signature's hash, nothing weak, the DNS names.
2. DSA 1024: "DSA 1024" and weak; DSA 2048: not weak; no warning left for the log.
3. A certificate without a subjectAltName: no names, no error.
4. The module does not import the dsa module (the source is read).
5. A certificate whose subject holds an IA5String with a non-ASCII character (an e-mail address with an umlaut;
   built with cryptography 50.0.2, which still wrote one): cryptography 51 refuses to parse it, so read_pem
   answers None - "not a certificate that can be read" - and does not raise. An older cryptography reads it.

Run: backend/venv/bin/python tests/mustgather_cert_key_types.test.py
"""
import datetime
import os
import sys
import warnings

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, os.path.join(ROOT, "backend"))

from cryptography import x509  # noqa: E402
from cryptography.hazmat.primitives import hashes, serialization  # noqa: E402
from cryptography.hazmat.primitives.asymmetric import ec, ed25519, rsa  # noqa: E402
from cryptography.x509.oid import NameOID  # noqa: E402

from parsers.mustgather import _certs  # noqa: E402

failed = 0


def check(name, ok, detail=""):
    global failed
    if ok:
        print(f"PASS: {name}")
    else:
        failed += 1
        print(f"FAIL: {name} | {detail!r}")


def pem(key, algorithm, names=("app.example.com", "www.example.com")):
    subject = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "app.example.com")])
    now = datetime.datetime(2026, 1, 1, tzinfo=datetime.timezone.utc)
    builder = (x509.CertificateBuilder().subject_name(subject).issuer_name(subject).public_key(key.public_key())
               .serial_number(1000).not_valid_before(now).not_valid_after(now + datetime.timedelta(days=365)))
    if names:
        builder = builder.add_extension(x509.SubjectAlternativeName([x509.DNSName(n) for n in names]), critical=False)
    return builder.sign(key, algorithm).public_bytes(serialization.Encoding.PEM).decode("ascii")


def read_strict(text):
    """read_pem with every warning an error: read_pem never raises, so a warning shows as None or an empty key"""
    with warnings.catch_warnings():
        warnings.simplefilter("error")
        return _certs.read_pem(text)


# ---------------------------------------------------------------- 1. the key types in use
r = read_strict(pem(rsa.generate_private_key(public_exponent=65537, key_size=2048), hashes.SHA256()))
check("1. RSA 2048 with SHA-256: named, not weak, the DNS names read", r is not None and (r["key"], r["signature"], r["weak"]) == ("RSA 2048", "sha256", [])
      and r["names"] == ["app.example.com", "www.example.com"] and r["subject"] == "CN=app.example.com" and r["not_after"] == "2027-01-01T00:00:00Z", r)
r = read_strict(pem(ec.generate_private_key(ec.SECP256R1()), hashes.SHA256()))
check("1. EC P-256: named by its curve, not weak", r is not None and (r["key"], r["signature"], r["weak"]) == ("EC secp256r1", "sha256", []), r)
r = read_strict(pem(ed25519.Ed25519PrivateKey.generate(), None))
check("1. Ed25519: named, no hash of its own, not weak", r is not None and (r["key"], r["signature"], r["weak"]) == ("Ed25519", "", []), r)

# ---------------------------------------------------------------- 2. DSA, deprecated in cryptography 51
with warnings.catch_warnings():
    warnings.simplefilter("ignore")
    try:
        from cryptography.hazmat.primitives.asymmetric import dsa
        small, large = dsa.generate_private_key(key_size=1024), dsa.generate_private_key(key_size=2048)
        small_pem, large_pem = pem(small, hashes.SHA256()), pem(large, hashes.SHA256())
    except Exception as e:  # noqa: BLE001 - a later release without DSA
        small_pem = large_pem = None
        print(f"SKIP: 2. this cryptography no longer builds a DSA certificate ({type(e).__name__}: {e})")
if small_pem:
    r = read_strict(small_pem)
    check("2. DSA 1024: read without a warning, named and listed as weak", r is not None and (r["key"], r["signature"], r["weak"]) == ("DSA 1024", "sha256", ["DSA 1024"]), r)
    r = read_strict(large_pem)
    check("2. DSA 2048: read without a warning, named, not weak", r is not None and (r["key"], r["signature"], r["weak"]) == ("DSA 2048", "sha256", []), r)
    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always")
        _certs.read_pem(small_pem)
    check("2. reading a DSA certificate leaves no warning behind for the log", caught == [], [str(w.message) for w in caught])

# ---------------------------------------------------------------- 3. no subjectAltName
r = read_strict(pem(ec.generate_private_key(ec.SECP256R1()), hashes.SHA256(), names=()))
check("3. a certificate without a subjectAltName: no names, still read", r is not None and r["names"] == [] and r["key"] == "EC secp256r1", r)
check("3. what is not a certificate is None, never an error", read_strict("-----BEGIN CERTIFICATE-----\nnot base64\n-----END CERTIFICATE-----\n") is None and read_strict("") is None and read_strict(None) is None)

# ---------------------------------------------------------------- 4. the source
source = open(os.path.join(ROOT, "backend", "parsers", "mustgather", "_certs.py"), encoding="utf-8").read()
imports = [line.strip() for line in source.splitlines() if line.strip().startswith(("from cryptography", "import cryptography"))]
check("4. _certs.py does not import the dsa module (naming its types warns from cryptography 51 on)", imports and not any("dsa" in line.split("import", 1)[1] for line in imports), imports)

# ---------------------------------------------------------------- 5. a non-ASCII IA5String in the subject
NON_ASCII_IA5 = """-----BEGIN CERTIFICATE-----
MIIBaDCCAQ+gAwIBAgIBBTAKBggqhkjOPQQDAjA+MRgwFgYDVQQDDA9hcHAuZXhh
bXBsZS5jb20xIjAgBgkqhkiG9w0BCQEWE2rDvHJnZW5AZXhhbXBsZS5jb20wHhcN
MjYwMTAxMDAwMDAwWhcNMjcwMTAxMDAwMDAwWjA+MRgwFgYDVQQDDA9hcHAuZXhh
bXBsZS5jb20xIjAgBgkqhkiG9w0BCQEWE2rDvHJnZW5AZXhhbXBsZS5jb20wWTAT
BgcqhkjOPQIBBggqhkjOPQMBBwNCAAQtjKqPsoLvCHeHziRHRf6eQVfE39rsjaWt
2ZNgP/3r7/iv2usawmsjMO4Tl1nAocR7j0y2/8Stxf0LjCe2IYuqMAoGCCqGSM49
BAMCA0cAMEQCIFBWsqjVtamIjJsm0/5F05HDK0czdBQkXRzx9Er1JnwUAiAoHr3v
1j9OFVFdYDFnMxCeCCIgtMCust8wDgEs9K7BJQ==
-----END CERTIFICATE-----
"""
r = read_strict(NON_ASCII_IA5)
if tuple(int(x) for x in __import__("cryptography").__version__.split(".")[:1]) >= (51,):
    check("5. a subject with a non-ASCII IA5String: cryptography 51 does not parse it - None, no error", r is None, r)
else:
    check("5. a subject with a non-ASCII IA5String: read by a cryptography before 51", r is not None and r["key"] == "EC secp256r1", r)

print(f"\n{'ALL PASSED' if not failed else str(failed) + ' FAILED'}")
sys.exit(1 if failed else 0)
