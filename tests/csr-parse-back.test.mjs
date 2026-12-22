/**
 * The CSR generator's output (src/utils/csr.js, asn1js + pkijs) read back by two independent readers: pkijs's
 * own parser and verifier, and the `openssl` CLI when it is installed.
 *
 * Why this exists: asn1js and pkijs moved from 3 to 4 (ESM only, asn1js a peer of pkijs, @peculiar/utils in
 * place of pvutils / pvtsutils). With fixed keys the two majors were compared once, byte for byte: every RSA
 * request identical, the signed part of every ECDSA request identical. That comparison needs both majors
 * installed; what stays here checks the properties it showed, on what is installed, with keys made at run time
 * (nothing of a key is stored). tests/csr-generator.test.mjs drives the tool itself in jsdom; this calls
 * generateCsr directly, for all four key types and three subjects, one of them with non-ASCII text and a
 * wildcard name (invented data, example.test).
 *
 * For every request:
 *   1. the PEM decodes to DER that parses without a remainder, and encoding the parsed request again gives the
 *      same bytes (DER, nothing lost on the way);
 *   2. pkijs verifies the self-signature; a request with one byte of the subject changed does not verify;
 *   3. version 0; the subject is one attribute per RDN in the order C, ST, L, O, OU, CN, emailAddress, with the
 *      string types PrintableString (C), IA5String (emailAddress) and UTF8String (the others), the CN the first
 *      domain;
 *   4. one attribute, extensionRequest, with one extension, subjectAltName, not critical, a dNSName per domain
 *      in the order given;
 *   5. the key: rsaEncryption with the modulus length asked for and e = 65537, or id-ecPublicKey on the named
 *      curve; the signature algorithm sha256WithRSAEncryption or ecdsa-with-SHA256;
 *   6. the private key: "RSA PRIVATE KEY" (PKCS#1) or "PRIVATE KEY" (PKCS#8), and it is the request's key
 *      (node's crypto derives the public key from it);
 *   7. openssl (SKIP without it): `req -verify` accepts it, and `req -text` shows the same subject, names and
 *      key.
 * And: asn1js and pkijs are one copy each for the application, of the same major (pkijs checks instanceof
 * against asn1js's classes).
 *
 * Run:  node tests/csr-parse-back.test.mjs
 * Exit code 0 = all checks passed, 1 = failure (details on stdout).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as asn1js from 'asn1js';
import * as pkijs from 'pkijs';
import { generateCsr } from '../src/utils/csr.js';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let failed = 0;
const check = (name, ok, detail = '') => { if (ok) console.log(`PASS: ${name}`); else { failed++; console.log(`FAIL: ${name}${detail ? ` | ${detail}` : ''}`); } };

const OID = { C: '2.5.4.6', ST: '2.5.4.8', L: '2.5.4.7', O: '2.5.4.10', OU: '2.5.4.11', CN: '2.5.4.3', E: '1.2.840.113549.1.9.1' };
const FIELD = [['country', OID.C, 'PrintableString'], ['state', OID.ST, 'Utf8String'], ['locality', OID.L, 'Utf8String'], ['organization', OID.O, 'Utf8String'], ['organizationalUnit', OID.OU, 'Utf8String'], ['commonName', OID.CN, 'Utf8String'], ['email', OID.E, 'IA5String']];
const SUBJECTS = {
  full: { domainNames: 'alpha.example.test, beta.example.test,gamma.example.test', country: 'XX', state: 'Test State', locality: 'Test City', organization: 'Synthetic Org', organizationalUnit: 'Lab Unit', email: 'certs@example.test' },
  'only CN and O': { domainNames: 'solo.example.test', organization: 'Only Org' },
  'non-ASCII and a wildcard': { domainNames: 'xn--mnchen-3ya.example.test, *.wild.example.test', country: 'XX', state: 'Bayern Süd', locality: 'München', organization: 'Größe & Söhne' },
};
const KEYS = {
  'RSA-2048': { algorithm: '1.2.840.113549.1.1.1', signature: '1.2.840.113549.1.1.11', bits: 2048, label: 'RSA PRIVATE KEY' },
  'RSA-4096': { algorithm: '1.2.840.113549.1.1.1', signature: '1.2.840.113549.1.1.11', bits: 4096, label: 'RSA PRIVATE KEY' },
  'ECDSA-p256': { algorithm: '1.2.840.10045.2.1', signature: '1.2.840.10045.4.3.2', curve: '1.2.840.10045.3.1.7', opensslCurve: 'prime256v1', bits: 256, label: 'PRIVATE KEY' },
  'ECDSA-p384': { algorithm: '1.2.840.10045.2.1', signature: '1.2.840.10045.4.3.2', curve: '1.3.132.0.34', opensslCurve: 'secp384r1', bits: 384, label: 'PRIVATE KEY' },
};
const der = (pem) => new Uint8Array(Buffer.from(pem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, ''), 'base64'));
const same = (a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)) === 0;
const openssl = spawnSync('openssl', ['version'], { encoding: 'utf8' });
const haveOpenssl = openssl.status === 0;
if (!haveOpenssl) console.log('SKIP: openssl is not installed - the requests are read back by pkijs and node only');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'csr-parse-back-'));

try {
  // --- one copy of each library for the application, of the same major ---------------------------------------
  const version = (dir) => JSON.parse(fs.readFileSync(path.join(REPO, 'node_modules', dir, 'package.json'), 'utf8'));
  const [a, p] = [version('asn1js'), version('pkijs')];
  check(`asn1js ${a.version} and pkijs ${p.version} are of one major, and pkijs has no asn1js of its own`,
    a.version.split('.')[0] === p.version.split('.')[0] && !fs.existsSync(path.join(REPO, 'node_modules', 'pkijs', 'node_modules', 'asn1js')), `${a.version} / ${p.version}`);

  for (const [keyType, key] of Object.entries(KEYS)) {
    for (const [subjectName, form] of Object.entries(SUBJECTS)) {
      const label = `${keyType}, ${subjectName}`;
      const out = await generateCsr({ ...form, keyType });
      const domains = form.domainNames.split(',').map((d) => d.trim());
      const bytes = der(out.csrPem);

      // 1. DER in, the same DER out
      const parsed = asn1js.fromBER(bytes);
      const csr = parsed.offset === -1 ? null : new pkijs.CertificationRequest({ schema: parsed.result });
      check(`${label}: the PEM is a DER request that parses whole and encodes to the same bytes`,
        /^-----BEGIN CERTIFICATE REQUEST-----\n/.test(out.csrPem) && csr && parsed.offset === bytes.length && same(csr.toSchema().toBER(false), bytes), `offset ${parsed.offset} of ${bytes.length}`);
      if (!csr) continue;

      // 2. the self-signature, and that the check can fail
      const verified = await csr.verify();
      const tampered = bytes.slice();
      const cn = Buffer.from(bytes).indexOf(Buffer.from(domains[0]));
      tampered[cn] ^= 0x01;
      const bad = new pkijs.CertificationRequest({ schema: asn1js.fromBER(tampered).result });
      check(`${label}: pkijs verifies the self-signature, and not that of a request with one byte of the name changed`, verified === true && cn > 0 && (await bad.verify().catch(() => false)) === false, `verified ${verified}`);

      // 3. version and subject
      const values = { ...form, commonName: domains[0] };
      const expected = FIELD.filter(([field]) => values[field]).map(([field, oid, type]) => [oid, type, values[field]]);
      const rdns = asn1js.fromBER(csr.subject.toSchema().toBER(false)).result.valueBlock.value;
      const got = rdns.map((set) => { const [type, value] = set.valueBlock.value[0].valueBlock.value; return [type.valueBlock.toString(), value.constructor.NAME === 'UTF8String' ? 'Utf8String' : value.constructor.NAME, value.valueBlock.value]; });
      check(`${label}: version 0; the subject is one attribute per RDN, in the order and with the string types of before`,
        csr.version === 0 && rdns.every((set) => set.valueBlock.value.length === 1) && JSON.stringify(got) === JSON.stringify(expected), JSON.stringify(got));

      // 4. the extension request
      const attribute = csr.attributes && csr.attributes.length === 1 ? csr.attributes[0] : null;
      const extensions = attribute && attribute.type === '1.2.840.113549.1.9.14' ? new pkijs.Extensions({ schema: attribute.values[0] }).extensions : [];
      const san = extensions.length === 1 && extensions[0].extnID === '2.5.29.17' ? extensions[0] : null;
      const names = san ? new pkijs.GeneralNames({ schema: asn1js.fromBER(san.extnValue.valueBlock.valueHexView).result }).names : [];
      check(`${label}: one attribute, extensionRequest, with subjectAltName alone, not critical, a dNSName per domain in order`,
        !!san && san.critical === false && JSON.stringify(names.map((n) => [n.type, n.value])) === JSON.stringify(domains.map((d) => [2, d])), JSON.stringify(names.map((n) => [n.type, n.value])));

      // 5. key and signature algorithm
      const spki = csr.subjectPublicKeyInfo;
      const publicKey = crypto.createPublicKey({ key: Buffer.from(spki.toSchema().toBER(false)), format: 'der', type: 'spki' });
      const details = publicKey.asymmetricKeyDetails;
      const keyOk = key.curve
        ? publicKey.asymmetricKeyType === 'ec' && spki.algorithm.algorithmParams.valueBlock.toString() === key.curve
        : publicKey.asymmetricKeyType === 'rsa' && details.modulusLength === key.bits && details.publicExponent === 65537n;
      check(`${label}: the key is ${key.curve ? `an EC key on ${key.opensslCurve}` : `RSA ${key.bits} with e = 65537`}, signed with ${key.curve ? 'ecdsa-with-SHA256' : 'sha256WithRSAEncryption'}`,
        spki.algorithm.algorithmId === key.algorithm && keyOk && csr.signatureAlgorithm.algorithmId === key.signature, `${spki.algorithm.algorithmId} ${csr.signatureAlgorithm.algorithmId} ${JSON.stringify(details, (_k, v) => (typeof v === 'bigint' ? String(v) : v))}`);

      // 6. the private key belongs to the request
      const block = (out.privateKeyPem.match(/^-----BEGIN ([A-Z ]+)-----/) || [])[1];
      const derived = crypto.createPublicKey(crypto.createPrivateKey(out.privateKeyPem)).export({ format: 'der', type: 'spki' });
      check(`${label}: the private key is a "${key.label}" PEM and is the request's key`, block === key.label && same(derived, publicKey.export({ format: 'der', type: 'spki' })), block);

      // 7. openssl
      if (haveOpenssl) {
        const file = path.join(tmp, 'request.pem');
        fs.writeFileSync(file, out.csrPem);
        const verify = spawnSync('openssl', ['req', '-in', file, '-noout', '-verify'], { encoding: 'utf8' });
        const text = spawnSync('openssl', ['req', '-in', file, '-noout', '-text', '-nameopt', 'RFC2253,utf8,-esc_msb'], { encoding: 'utf8' }).stdout || '';
        const subject = (text.match(/Subject: (.*)/) || [])[1] || '';
        const short = { [OID.C]: 'C', [OID.ST]: 'ST', [OID.L]: 'L', [OID.O]: 'O', [OID.OU]: 'OU', [OID.CN]: 'CN', [OID.E]: 'emailAddress' };
        const wanted = expected.map(([oid, , value]) => `${short[oid]}=${value}`).reverse().join(',');   // RFC 2253 lists the last RDN first
        check(`${label}: openssl verifies the request and reads the same subject, names and key`,
          verify.status === 0 && /verify OK/i.test(verify.stdout + verify.stderr) && subject.trim() === wanted
          && domains.every((d) => text.includes(`DNS:${d}`)) && new RegExp(`Public-Key: \\(${key.bits} bit\\)`).test(text) && (!key.curve || text.includes(`ASN1 OID: ${key.opensslCurve}`)),
          `${verify.status} | ${subject} | wanted ${wanted}`);
      }
    }
  }
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(`\n${failed ? `${failed} FAILED` : 'ALL PASSED'}`);
process.exit(failed ? 1 : 0);
