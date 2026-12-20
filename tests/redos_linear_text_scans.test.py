#!/usr/bin/env python3
"""
Guards four places where the backend ran a regular expression that could be
made slow over text somebody else wrote, and that now read the text in one
pass:

  1. backend/parsers/sosreport/openstack_dpdk.py  is_hex_letter_mask
     A proc/cmdline value such as "x=a,aa,aa,...,aa,g" took 3^words steps
     (each word could be split three ways among three overlapping character
     classes, and the last word made the whole match fail). Thirty words kept
     the request busy for years.
  2. backend/ai_chat.py  strip_think_blocks
     r'<think>.*?</think>\\s*' read to the end of the text from every <think>
     that is never closed: quadratic.
  3. backend/vector_db.py  VectorDBManager.split_on_headers
     r'(^#{1,6}\\s+.+$)', two quantifiers that can take the same blanks.
  4. backend/workflow_executor.py  replace_env_variables
     r'\\{\\{([^}]+)\\}\\}' read to the next "}" from every "{{": quadratic.

For each: the new code gives exactly what the old pattern gave, on ordinary
inputs written out here and on some thousands of short strings built from a
small alphabet with a fixed seed (the old pattern is copied into this file as
the reference; the values of proc/cmdline come from str.split(), so they are
compared without whitespace in them); and a pathological input finishes within a time limit that
the old pattern missed by orders of magnitude.

And a fifth, in the same DPDK parser, that is about memory and not a pattern:

  5. backend/parsers/sosreport/openstack_dpdk.py  cpu_list_fits
     A CPU list was expanded number by number whatever it said, so
     "isolcpus=0-99999999999" in proc/cmdline (or such a range in nova.conf's
     cpu_dedicated_set, or in lscpu's NUMA node lines) asked for a list of a
     hundred thousand million numbers. A list is now expanded only when it
     names at most MAX_EXPANDED_CPUS CPUs; a longer one stays plain text.

And a sixth, a pattern again, in the From / To of the Log Viewer and the Histogram:

  6. backend/parsers/log_window.py  start_of / end_of
     The value's pattern had a \\s* on each side of the optional time zone at
     its end, both able to take the same blanks: "2026-10-20", n blanks and
     one more character took n * n steps before it was refused (CodeQL
     py/polynomial-redos). The blanks around the value are taken off first,
     the pattern has one \\s*, and a value longer than 64 characters is no
     date.

No network, no model, no database: the functions are called directly, the
DPDK parser on a report directory made in a temporary folder.

Run:  backend/venv/bin/python tests/redos_linear_text_scans.test.py
Exit code 0 = all checks passed, 1 = failure (details on stdout).
"""
import os
import random
import re
import shutil
import sys
import tempfile
import time

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BACKEND = os.path.join(REPO, 'backend')
sys.path.insert(0, BACKEND)

WORK = tempfile.mkdtemp(prefix='redos-linear-')
os.environ['HOME'] = WORK                      # nothing here may read the real one
os.environ.setdefault('APP_AUTH_TOKEN', 'test-token')

from parsers.sosreport import openstack_dpdk  # noqa: E402
import ai_chat  # noqa: E402
import workflow_executor  # noqa: E402
from vector_db import VectorDBManager  # noqa: E402
from parsers import log_window  # noqa: E402

# Generous for a loaded machine; the old patterns needed from tens of seconds
# to years on the same inputs.
TIME_LIMIT = 1.0

results = []


def check(label, ok, detail=''):
    results.append((label, bool(ok)))
    print(('  ok   ' if ok else '  FAIL ') + label + (f'   [{detail}]' if detail and not ok else ''))


def timed(fn, *args):
    start = time.perf_counter()
    value = fn(*args)
    return value, time.perf_counter() - start


def first_difference(new, old, inputs):
    for text in inputs:
        a, b = new(text), old(text)
        if a != b:
            return f'{text!r}: new {a!r}, old {b!r}'
    return ''


def random_strings(rng, alphabet, count, max_len):
    return [''.join(rng.choice(alphabet) for _ in range(rng.randint(0, max_len))) for _ in range(count)]


# The patterns as they were, for comparison only.
OLD_MASK_RE = r'^[0-9a-fA-F]*[a-fA-F]+[0-9a-fA-F]*(,[0-9a-fA-F]*[a-fA-F]+[0-9a-fA-F]*)*$'
OLD_THINK_RE = re.compile(r'<think>.*?</think>\s*', re.DOTALL | re.IGNORECASE)
OLD_HEADER_RE = r'(^#{1,6}\s+.+$)'
OLD_PLACEHOLDER_RE = r'\{\{([^}]+)\}\}'


def old_is_mask(value):
    return bool(re.match(OLD_MASK_RE, value))


def old_strip_think(text):
    return OLD_THINK_RE.sub('', text)


def old_split_headers(text):
    return re.split(OLD_HEADER_RE, text, flags=re.MULTILINE)


OLD_WINDOW_RE = re.compile(r'^\s*(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:[.,](\d{1,9}))?)?)?\s*(?:Z|[+-]\d{2}:?\d{2})?\s*$')


def old_window_parts(value):
    m = OLD_WINDOW_RE.match(value)
    if not m:
        return None
    y, mo, d, h, mi, s, f = m.groups()
    return (int(y), int(mo), int(d), None if h is None else int(h), None if mi is None else int(mi),
            None if s is None else int(s), None if f is None else int(f[:6].ljust(6, '0')))


def old_replace_env(text, env):
    return re.sub(OLD_PLACEHOLDER_RE, lambda m: env.get(m.group(1).strip(), m.group(0)), text)


def write(root, rel, body):
    path = os.path.join(root, rel)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'w', encoding='utf-8') as fh:
        fh.write(body)


def main():
    rng = random.Random(20261215)

    # 1. DPDK proc/cmdline bitmask ------------------------------------------------
    print('1. openstack_dpdk: bitmask without 0x in proc/cmdline')
    masks = ['ff', 'FF', 'fc', 'f', 'ffff,ffff', 'ff,00ff', '00ff,ff00', 'a1,b2,c3', 'deadbeef', 'fffffffc', '3f,ffffffff',
             '3', '3,5,7,9', '2-7', '0-3,8-11', 'ff,00', '00,ff', 'ff,', ',ff', 'ff,,ff', '', ',', '0xff', '0xff,0xff',
             'fg', 'g', 'ff ff', 'ff-ff', '1G', 'on', 'off', 'a', 'A', 'a,aa,aa,g', '/vmlinuz', 'ttyS0,115200n8',
             'auto', 'e820', 'cafe', 'dead,beef,cafe', 'intel_pstate', '1,a', 'a,1']
    check('same answer as the old pattern on written-out values',
          not first_difference(openstack_dpdk.is_hex_letter_mask, old_is_mask, masks),
          first_difference(openstack_dpdk.is_hex_letter_mask, old_is_mask, masks))
    fuzz = random_strings(rng, 'aF09g,x', 6000, 9)
    check('same answer as the old pattern on 6000 short generated values',
          not first_difference(openstack_dpdk.is_hex_letter_mask, old_is_mask, fuzz),
          first_difference(openstack_dpdk.is_hex_letter_mask, old_is_mask, fuzz))

    report = os.path.join(WORK, 'sosreport-ok')
    write(report, 'proc/cmdline',
          'BOOT_IMAGE=/vmlinuz-5.14.0 root=/dev/mapper/rhel-root ro quiet isolcpus=2-7,10-11 hugepagesz=1G hugepages=16 '
          'nohz_full=2-7 irqaffinity=3 tuned.non_isolcpus=00000101 mask1=fc mask2=ffff,0000ffff mask3=0x3,0x1 '
          'mask4=f,1f cpus=3,5,7 console=ttyS0,115200n8 intel_iommu=on\n')
    cmdline = openstack_dpdk.parse(report)['cmdline']
    expected = {
        'BOOT_IMAGE': '/vmlinuz-5.14.0', 'root': '/dev/mapper/rhel-root', 'ro': True, 'quiet': True,
        'isolcpus': '2-7,10-11', 'isolcpus.expanded': [2, 3, 4, 5, 6, 7, 10, 11],
        'hugepagesz': '1G', 'hugepages': '16',
        'nohz_full': '2-7', 'nohz_full.expanded': [2, 3, 4, 5, 6, 7],
        'irqaffinity': '3', 'tuned.non_isolcpus': '00000101',
        'mask1': 'fc', 'mask1.expanded': [2, 3, 4, 5, 6, 7],
        'mask2': 'ffff,0000ffff', 'mask2.expanded': list(range(16)) + list(range(32, 48)),
        'mask3': '0x3,0x1', 'mask3.expanded': [0, 32, 33],
        'mask4': 'f,1f', 'mask4.expanded': [0, 1, 2, 3, 4, 32, 33, 34, 35],
        'cpus': '3,5,7', 'cpus.expanded': [3, 5, 7],
        'console': 'ttyS0,115200n8', 'intel_iommu': 'on',
    }
    check('an ordinary command line parses as before (ranges, masks with and without 0x, plain values)',
          cmdline == expected, {k: (cmdline.get(k), expected.get(k)) for k in set(cmdline) | set(expected) if cmdline.get(k) != expected.get(k)})

    bad_value = 'a,' + ','.join(['aa'] * 38) + ',g'          # 40 words; 3^38 steps for the old pattern
    hostile = os.path.join(WORK, 'sosreport-hostile')
    write(hostile, 'proc/cmdline', f'BOOT_IMAGE=/vmlinuz x={bad_value} isolcpus=2-3\n')
    parsed, took = timed(openstack_dpdk.parse, hostile)
    check(f'a 40-word value that the old pattern never finished parses within {TIME_LIMIT} s, kept as plain text',
          took < TIME_LIMIT and parsed['cmdline'].get('x') == bad_value and 'x.expanded' not in parsed['cmdline']
          and parsed['cmdline'].get('isolcpus.expanded') == [2, 3], f'{took:.3f} s')
    huge = ','.join(['aa'] * 200000) + ',g'
    answer, took = timed(openstack_dpdk.is_hex_letter_mask, huge)
    check(f'a 200000-word value is refused within {TIME_LIMIT} s', answer is False and took < TIME_LIMIT, f'{took:.3f} s')

    limit = openstack_dpdk.CMDLINE_VALUE_MAX
    at_limit = 'ff,' * ((limit - 4) // 3) + 'f' * (limit - 3 * ((limit - 4) // 3))   # "ff,ff,...,ffff": exactly `limit` characters
    over_limit = at_limit + ',ff'
    capped = os.path.join(WORK, 'sosreport-capped')
    write(capped, 'proc/cmdline', f'at={at_limit} over={over_limit} digits={"7" * (limit + 1)} range={"1," * limit}1\n')
    c = openstack_dpdk.parse(capped)['cmdline']
    check('a value of the longest length looked at is still expanded; a longer one is kept as plain text',
          len(at_limit) == limit and isinstance(c.get('at.expanded'), list) and c.get('over') == over_limit and 'over.expanded' not in c
          and c.get('digits') == '7' * (limit + 1) and 'range.expanded' not in c and c.get('range') == '1,' * limit + '1',
          sorted(k for k in c if k.endswith('.expanded')))

    # 5. CPU lists that name more CPUs than exist -----------------------------------
    print('5. openstack_dpdk: CPU lists are expanded up to a bound')
    most = openstack_dpdk.MAX_EXPANDED_CPUS
    fits = openstack_dpdk.cpu_list_fits
    check('cpu_list_fits counts a number as one and a range by its ends, and refuses past the bound',
          fits(0) == 1 and fits(3, 2, 7) == 9 and fits(0, 5, 4) == 0 and fits(0, 0, most - 1) == most and fits(0, 0, most) is None
          and fits(most) is None and fits(most - 1) == most and fits(0, 0, 99999999999) is None and fits(1, 10 ** 30, 10 ** 30) == 2)

    def lscpu(node0, node1):
        return ('Architecture:        x86_64\nCPU(s):              16\nNUMA node(s):        2\n'
                f'NUMA node0 CPU(s):   {node0}\nNUMA node1 CPU(s):   {node1}\n')

    normal = os.path.join(WORK, 'sosreport-cpus-normal')
    write(normal, 'proc/cmdline', f'isolcpus=2-7,10-11 nohz_full=0-{most - 1} rcu_nocbs=1,3,5 far=99999999990-99999999992 list=7,3,3,5-6\n')
    write(normal, 'sos_commands/processor/lscpu', lscpu('0-3,8-11', '4-7,12-15'))
    write(normal, 'var/lib/config-data/puppet-generated/nova_libvirt/etc/nova/nova.conf', '[compute]\n# cpu_shared_set=0-99999999999\ncpu_shared_set=0-1,8-9\ncpu_dedicated_set = 2-7,10-15\n')
    r = openstack_dpdk.parse(normal)
    c = r['cmdline']
    check('proc/cmdline: ordinary lists expand as before, a list of exactly the bound too, and high CPU numbers are no obstacle',
          c.get('isolcpus.expanded') == [2, 3, 4, 5, 6, 7, 10, 11] and c.get('nohz_full.expanded') == list(range(most))
          and c.get('rcu_nocbs.expanded') == [1, 3, 5] and c.get('far.expanded') == [99999999990, 99999999991, 99999999992]
          and c.get('list.expanded') == [3, 5, 6, 7], {k: (v if len(str(v)) < 80 else '...') for k, v in c.items()})
    lscpu_found = any(k.endswith('(parsed)') for k in r.get('cpuinfo', {}))
    nova_found = bool(r.get('nova_cpu_sets'))
    check('lscpu NUMA node lists and nova.conf CPU sets expand as before',
          lscpu_found and nova_found
          and r['cpuinfo'].get('NUMA node0 CPU(s) (parsed)') == [0, 1, 2, 3, 8, 9, 10, 11]
          and r['cpuinfo'].get('NUMA node1 CPU(s) (parsed)') == [4, 5, 6, 7, 12, 13, 14, 15]
          and r['nova_cpu_sets'].get('cpu_shared_set') == [0, 1, 8, 9]
          and r['nova_cpu_sets'].get('cpu_dedicated_set') == [2, 3, 4, 5, 6, 7, 10, 11, 12, 13, 14, 15],
          (r.get('cpuinfo'), r.get('nova_cpu_sets')))

    greedy = os.path.join(WORK, 'sosreport-cpus-greedy')
    many_small = ','.join(['0-999'] * 600)                    # 600000 CPUs in 3599 characters
    write(greedy, 'proc/cmdline', f'isolcpus=0-99999999999 nohz_full=0-{most} rcu_nocbs={many_small} irqaffinity=2-3\n')
    write(greedy, 'sos_commands/processor/lscpu', lscpu('0-99999999999', '4-7,12-15'))
    write(greedy, 'var/lib/config-data/puppet-generated/nova_libvirt/etc/nova/nova.conf', f'[compute]\ncpu_shared_set=0-99999999999\ncpu_dedicated_set={",".join(["0-8000"] * 100000)}\n')
    r, took = timed(openstack_dpdk.parse, greedy)
    c = r['cmdline']
    held = sum(len(v) for v in list(c.values()) + list(r.get('cpuinfo', {}).values()) + list(r.get('nova_cpu_sets', {}).values()) if isinstance(v, list))
    check(f'proc/cmdline: "0-99999999999", one CPU over the bound and 600 small ranges stay plain text, within {TIME_LIMIT} s',
          took < TIME_LIMIT and c.get('isolcpus') == '0-99999999999' and 'isolcpus.expanded' not in c
          and c.get('nohz_full') == f'0-{most}' and 'nohz_full.expanded' not in c
          and c.get('rcu_nocbs') == many_small and 'rcu_nocbs.expanded' not in c and c.get('irqaffinity.expanded') == [2, 3], f'{took:.3f} s')
    check('lscpu and nova.conf: a list past the bound is left unexpanded (empty), the one beside it is expanded',
          r['cpuinfo'].get('NUMA node0 CPU(s)') == '0-99999999999' and r['cpuinfo'].get('NUMA node0 CPU(s) (parsed)') == []
          and r['cpuinfo'].get('NUMA node1 CPU(s) (parsed)') == [4, 5, 6, 7, 12, 13, 14, 15]
          and r['nova_cpu_sets'].get('cpu_shared_set') == [] and r['nova_cpu_sets'].get('cpu_dedicated_set') == [],
          (str(r.get('cpuinfo'))[:300], str(r.get('nova_cpu_sets'))[:100]))
    check('everything expanded from that report is a few numbers, not millions', held <= 64, held)

    # 2. <think> blocks -----------------------------------------------------------
    print('2. ai_chat: <think> blocks in stored answers')
    answers = [
        '', 'plain answer', '<think>reasoning</think>answer', '<think>reasoning</think>\n\nanswer',
        'before <think>a</think> middle <THINK>b</Think>\t end', '<think>\nline one\nline two\n</think>\n\nThe answer.',
        '<think>never closed', 'text <think>open <think>inner</think> tail', '</think> stray <think>x</think>  y',
        '<think></think>', '<think></think>   ', '<think>a</think><think>b</think>c', '<think>a</think> \n <think>b</think> c',
        'a < think>b</think>', '<thin>k</think>', '<think>x</think>  answer', '<thinK>x</thinK>after',
        '<think>a</think></think>b', '<think><think></think></think>', 'x<think>y', 'x</think>y<think>',
    ]
    check('same text as the old pattern on written-out answers',
          not first_difference(ai_chat.strip_think_blocks, old_strip_think, answers),
          first_difference(ai_chat.strip_think_blocks, old_strip_think, answers))
    tokens = ['<think>', '</think>', '<THINK>', '</Think>', ' ', '\n', 'a', '<', '>', '/', 'think', ' ']
    fuzz = [''.join(rng.choice(tokens) for _ in range(rng.randint(0, 10))) for _ in range(6000)]
    check('same text as the old pattern on 6000 generated answers',
          not first_difference(ai_chat.strip_think_blocks, old_strip_think, fuzz),
          first_difference(ai_chat.strip_think_blocks, old_strip_think, fuzz))
    history = [
        {'role': 'user', 'content': 'What is DAST?', 'timestamp': 1},
        {'role': 'assistant', 'content': '<think>The user asks about DAST.</think>\n\nDAST tests a running application.', 'thinking': 'x'},
        {'role': 'assistant', 'content': '<think>only reasoning</think>'},
        {'role': 'user', 'content': '<think>a user may write this</think> and more'},
    ]
    check('plain_messages: the block leaves an assistant answer, an answer that was only a block is dropped, a user message is untouched',
          ai_chat.plain_messages(history) == [
              {'role': 'user', 'content': 'What is DAST?'},
              {'role': 'assistant', 'content': 'DAST tests a running application.'},
              {'role': 'user', 'content': '<think>a user may write this</think> and more'}],
          ai_chat.plain_messages(history))

    unclosed = '<think>' * 150000                              # about 1 MB; the old pattern: minutes
    out, took = timed(ai_chat.strip_think_blocks, unclosed)
    check(f'150000 unclosed <think> (1 MB) come back unchanged within {TIME_LIMIT} s', out == unclosed and took < TIME_LIMIT, f'{took:.3f} s')
    stray = '</think>' + '<think>' * 150000
    out, took = timed(ai_chat.strip_think_blocks, stray)
    check(f'a closing tag before 150000 unclosed <think>: unchanged within {TIME_LIMIT} s', out == stray and took < TIME_LIMIT, f'{took:.3f} s')
    many = '<think>r</think> a ' * 50000
    out, took = timed(ai_chat.strip_think_blocks, many)
    check(f'50000 closed blocks are all removed within {TIME_LIMIT} s', out == 'a ' * 50000 and took < TIME_LIMIT, f'{took:.3f} s')
    _, took = timed(ai_chat.plain_messages, [{'role': 'assistant', 'content': unclosed}])
    check(f'plain_messages on that message within {TIME_LIMIT} s', took < TIME_LIMIT, f'{took:.3f} s')

    # 3. markdown headers ---------------------------------------------------------
    print('3. vector_db: splitting a document at its headers')
    documents = [
        '', 'no header at all', '# Title', '# Title\n', '# Title\n\nBody text.\n\n## Section\n\nMore text.\n\n### Deep\nx',
        'intro\n# One\ntext\n#Two is no header\n####### seven is none\n###### six is one\n', '#\n# after an empty header',
        '#\n\n\nnext line becomes the header\nbody', '# \n', '#  ', '#\n', '# ', '#', '#\n\n\n', '## \t \n\n', '#\t\n \n',
        'a # b\n # indented is none\n#\ttab header\r\n# crlf header\r\nbody\r\n', '```\n# a comment in code\n```\n',
        '# one\n# two\n# three', '## Tools\n\nZAP, Burp.', '# nbsp header\n', '# x\n#\n', '#\r', '#\r\n', '# \r\n\n', '#\x0b\n',
    ]
    check('same pieces as the old pattern on written-out documents',
          not first_difference(VectorDBManager.split_on_headers, old_split_headers, documents),
          first_difference(VectorDBManager.split_on_headers, old_split_headers, documents))
    fuzz = random_strings(rng, '##  \n\n\tax\r', 8000, 12)
    check('same pieces as the old pattern on 8000 short generated documents',
          not first_difference(VectorDBManager.split_on_headers, old_split_headers, fuzz),
          first_difference(VectorDBManager.split_on_headers, old_split_headers, fuzz))
    doc = '# DAST\n\nDynamic testing.\n\n## Tools\n\nZAP, Burp.'
    check('chunk_markdown: a short document is still one chunk, its pieces joined by a line end as before',
          VectorDBManager.chunk_markdown(None, doc) == ['# DAST\n\n\nDynamic testing.\n\n\n## Tools\n\n\nZAP, Burp.'],
          VectorDBManager.chunk_markdown(None, doc))
    long_doc = ''.join(f'## Section {i}\n\n' + ('word ' * 120) + '\n\n' for i in range(40))
    chunks = VectorDBManager.chunk_markdown(None, long_doc)
    check('chunk_markdown: a long document is cut at its headers into chunks no larger than the target',
          len(chunks) > 10 and all(len(ch) <= 2000 for ch in chunks) and chunks[0].startswith('## Section 0'), [len(ch) for ch in chunks][:5])

    for label, text in (
        ('300000 header starts with blanks and no text', '# \n' * 300000),
        ('a # and 1000000 tabs', '#' + '\t' * 1000000),
        ('a # and 1000000 empty lines', '#' + '\n' * 1000000),
        ('300000 lines of "#" alone', '#\n' * 300000),
    ):
        pieces, took = timed(VectorDBManager.split_on_headers, text)
        check(f'{label}: split within {TIME_LIMIT} s, nothing lost', took < TIME_LIMIT and ''.join(pieces) == text, f'{took:.3f} s')

    # 4. {{VAR}} placeholders -----------------------------------------------------
    print('4. workflow_executor: {{VAR}} placeholders')
    env = {'HOST': 'host.example.com', 'USER': 'exuser01', 'A B': 'spaced', 'EMPTY': '', '{X': 'brace', 'a{b': 'inner'}
    texts = [
        '', 'no placeholder', '{{HOST}}', 'ssh {{USER}}@{{HOST}} -p 22', '{{ HOST }}', '{{  A B  }}', '{{UNKNOWN}} stays',
        '{{EMPTY}}|', '{{}}', '{{ }}', '{{HOST}', '{HOST}}', '{{{X}}', '{{{HOST}}}', '{{a{b}}', '{{ {{HOST}} }}', '{{HOST}}{{USER}}',
        '{{HOST}x}}', '{{\nHOST\n}}', '}}{{HOST', '{{HOST}}}}', '{{{{HOST}}', '{{HOST}} {{', '{"a": {"b": "{{USER}}"}}', '{{HOST}}}',
    ]
    new_fn = lambda t: workflow_executor.replace_env_variables(t, env)   # noqa: E731
    old_fn = lambda t: old_replace_env(t, env)                           # noqa: E731
    check('same text as the old pattern on written-out texts', not first_difference(new_fn, old_fn, texts), first_difference(new_fn, old_fn, texts))
    tokens = ['{', '}', '{{', '}}', 'HOST', 'USER', ' ', 'X', 'a', 'b', '\n']
    fuzz = [''.join(rng.choice(tokens) for _ in range(rng.randint(0, 10))) for _ in range(8000)]
    check('same text as the old pattern on 8000 generated texts', not first_difference(new_fn, old_fn, fuzz), first_difference(new_fn, old_fn, fuzz))
    check('a value that is not text is returned as it is',
          workflow_executor.replace_env_variables(42, env) == 42 and workflow_executor.replace_env_variables(None, env) is None)
    check('a replacement is not read again for placeholders',
          workflow_executor.replace_env_variables('{{A}}', {'A': '{{B}}', 'B': 'no'}) == '{{B}}')

    for label, text, want in (
        ('500000 "{{" and no "}"', '{{' * 500000, None),
        ('500000 "{{" and one "}" at the end', '{{' * 500000 + '}', None),
        ('500000 "{{x" then "}y"', '{{x' * 500000 + '}y', None),
        ('200000 placeholders', '{{USER}} ' * 200000, 'exuser01 ' * 200000),
    ):
        out, took = timed(workflow_executor.replace_env_variables, text, env)
        check(f'{label}: within {TIME_LIMIT} s', took < TIME_LIMIT and out == (text if want is None else want), f'{took:.3f} s')

    # 6. the From / To of a log window ----------------------------------------------
    print('6. log_window: the From / To value')
    values = [
        '2026-10-20', '2026-10-20T14:00', '2026-10-20 14:00', '2026-10-20T14:00:15', '2026-10-20T14:00:15.5', '2026-10-20T14:00:15,250',
        '2026-10-20T14:00:15.123456789', '2026-10-20T14:00:15.1234567890', '2026-10-20T14:00Z', '2026-10-20T14:00:15+0200',
        '2026-10-20T14:00:15 +02:00', '2026-10-20T14:00:15-0530', '2026-10-20Z', '2026-10-20 +0200', '  2026-10-20  ', '\t2026-10-20T14:00 \n',
        '2026-10-20\n', '2026-10-20 \n Z \n', '2026-10-20  Z  ', '2026-10-20T14:00  +0200\t', '', ' ', 'x', '2026-10-20x', '2026-10-20 x',
        '2026-10-20T', '2026-10-20T14', '2026-10-20T14:0', '2026-10-20T14:00:', '2026-10-20T14:00:15.', '2026-1-20', '20261020',
        '2026-10-20T14:00:15+02', '2026-10-20T14:00:15+02:0', '2026-10-20T14:00ZZ', '2026-10-20 Z x', 'x 2026-10-20', '2026-10-20\n\n',
        '2026-10-20\u00a0', '\u20032026-10-20\u2003Z\u2003', '2026-13-45T99:99:99',
    ]
    diff = first_difference(log_window._parts, old_window_parts, values)
    check('same parts as the old pattern on written-out values', not diff, diff)
    tokens = ['2026-10-20', 'T', ' ', '  ', '\t', '\n', '14:00', ':15', '.5', ',250', 'Z', '+0200', '-05:30', '+02', 'x', '1', ':', '-']
    fuzz = [''.join(rng.choice(tokens) for _ in range(rng.randint(0, 7))) for _ in range(20000)]
    fuzz = [v for v in fuzz if len(v.strip()) <= 64]
    diff = first_difference(log_window._parts, old_window_parts, fuzz)
    check(f'same parts as the old pattern on {len(fuzz)} generated values', not diff, diff)
    check('some of the generated values are dates and some are not',
          sum(1 for v in fuzz if old_window_parts(v)) > 200 and sum(1 for v in fuzz if not old_window_parts(v)) > 200)
    check('a value that is not text is no date', log_window._parts(None) is None and log_window._parts(20261020) is None and log_window._parts(b'2026-10-20') is None)
    check('blanks around a value of any length are not counted: 100000 on each side',
          log_window.start_of(' ' * 100000 + '2026-10-20T14:00' + ' ' * 100000) == log_window.start_of('2026-10-20T14:00'))
    check('a value of more than 64 characters between its blanks is no date',
          log_window.start_of('2026-10-20' + ' ' * 60 + 'Z') is None and log_window.start_of('2026-10-20' + ' ' * 50 + 'Z') is not None)
    for label, text in (
        ('a date, 200000 blanks and "x"', '2026-10-20' + ' ' * 200000 + 'x'),
        ('a date and time, 200000 tabs and "+02"', '2026-10-20T14:00:15' + '\t' * 200000 + '+02'),
        ('a date, 200000 blanks, "Z", 200000 blanks and "x"', '2026-10-20' + ' ' * 200000 + 'Z' + ' ' * 200000 + 'x'),
        ('200000 blanks and "x"', ' ' * 200000 + 'x'),
        ('a date and 200000 digits of a fraction', '2026-10-20T14:00:15.' + '1' * 200000),
        ('"x", 200000 blanks and a date', 'x' + ' ' * 200000 + '2026-10-20'),
    ):
        out, took = timed(lambda t: (log_window.start_of(t), log_window.end_of(t)), text)
        check(f'{label}: no date, within {TIME_LIMIT} s', took < TIME_LIMIT and out == (None, None), f'{took:.3f} s, {out!r}')
    try:
        log_window.parse('2026-10-20' + ' ' * 200000 + 'x', None)
        refused = False
    except log_window.InvalidWindow:
        refused = True
    check('parse() refuses such a start as it refuses any value that is no date', refused)

    shutil.rmtree(WORK, ignore_errors=True)
    failed = [label for label, ok in results if not ok]
    print(f'\n{len(results) - len(failed)} passed, {len(failed)} failed')
    return 1 if failed else 0


if __name__ == '__main__':
    sys.exit(main())
