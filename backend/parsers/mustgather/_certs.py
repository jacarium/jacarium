"""A PEM certificate an object carries inline (a Route's spec.tls.certificate): who it is for and when it ends.
The verdict on the end date is the TLS Secrets page's (tls_secrets.expiry_status), so a certificate reads the same
on both pages."""
from datetime import timezone

BEGIN = '-----BEGIN CERTIFICATE-----'
MAX_PEM_BYTES = 256 * 1024     # a certificate chain longer than this is not parsed


def read_pem(value):
    """The first certificate of a PEM text (the leaf of a chain): {'subject', 'issuer', 'not_before', 'not_after'
    (ISO 8601, UTC), 'expires' (a datetime), 'names' (the DNS names)}; None when the text holds no certificate that
    can be read. Never raises."""
    if not isinstance(value, str) or BEGIN not in value or len(value) > MAX_PEM_BYTES:
        return None
    try:
        from cryptography import x509
        cert = x509.load_pem_x509_certificate(value[value.index(BEGIN):].encode('utf-8', 'replace'))
        after = getattr(cert, 'not_valid_after_utc', None) or cert.not_valid_after.replace(tzinfo=timezone.utc)
        before = getattr(cert, 'not_valid_before_utc', None) or cert.not_valid_before.replace(tzinfo=timezone.utc)
        try:
            names = [str(n) for n in cert.extensions.get_extension_for_class(x509.SubjectAlternativeName).value.get_values_for_type(x509.DNSName)]
        except Exception:  # noqa: BLE001 - no SAN extension
            names = []
        iso = lambda t: t.strftime('%Y-%m-%dT%H:%M:%SZ')  # noqa: E731
        key, signature, weak = strength(cert)
        return {'subject': cert.subject.rfc4514_string(), 'issuer': cert.issuer.rfc4514_string(), 'not_before': iso(before), 'not_after': iso(after), 'expires': after, 'names': names[:20],
                'key': key, 'signature': signature, 'weak': weak}
    except Exception:  # noqa: BLE001 - not a certificate: the caller says so
        return None


RSA_MIN_BITS = 2048


def strength(cert):
    """(the public key as words, the signature's hash, what is weak about them: [] or ['RSA 1024', 'SHA-1']).
    Weak: an RSA or DSA key under RSA_MIN_BITS, a SHA-1 or MD5 signature."""
    key, signature, weak = '', '', []
    try:
        import warnings
        from cryptography.hazmat.primitives.asymmetric import ec, rsa
        # cryptography 51 deprecates DSA: reading a DSA certificate's key and naming the dsa module's types warn
        # (CryptographyDeprecationWarning, a UserWarning, so it would reach the log). A DSA key is still named
        # and judged here, by the name of its type; once a release no longer reads one, the key is left empty.
        with warnings.catch_warnings():
            warnings.simplefilter('ignore')
            pub = cert.public_key()
        kind = type(pub).__name__.replace('PublicKey', '').lstrip('_')
        if isinstance(pub, rsa.RSAPublicKey) or kind == 'DSA':
            key = f"{'DSA' if kind == 'DSA' else 'RSA'} {pub.key_size}"
            if pub.key_size < RSA_MIN_BITS:
                weak.append(key)
        elif isinstance(pub, ec.EllipticCurvePublicKey):
            key = f"EC {pub.curve.name}"
        else:
            key = kind
    except Exception:  # noqa: BLE001 - a key type this build does not read
        key = ''
    try:
        algo = cert.signature_hash_algorithm
        signature = algo.name if algo is not None else ''
        if signature in ('sha1', 'md5'):
            weak.append('SHA-1' if signature == 'sha1' else 'MD5')
    except Exception:  # noqa: BLE001
        signature = ''
    return key, signature, weak
