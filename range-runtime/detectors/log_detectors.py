#!/usr/bin/env python3
"""Blue-team log-pattern detectors for the Cynchor Live Range (stdlib only).

Reads target access-log lines from stdin, one per line, and prints one JSON line per detection:
    {"pattern": "...", "detail": "..."}

Input format (range-target/server.js access-log middleware), optionally preceded by a Docker RFC3339 timestamp:
    ACCESS <METHOD> <path> <status> src=<id> q=<urlencoded query> u=<urlencoded login username> [probe=1]
Only `ACCESS <METHOD> <path> <status>` is required. Lines marked probe=1 come from the platform's own scorer
and are ignored. Passwords and request bodies are never logged, so none are inspected.

Patterns: brute_force, sql_injection, idor_probe, hidden_admin_access.
Windows use the line's own timestamp when present, otherwise arrival time.
"""
import json
import re
import sys
import time
from collections import defaultdict, deque
from datetime import datetime, timezone
from urllib.parse import unquote

BRUTE_THRESHOLD = 5       # failed POST /login from one source ...
BRUTE_WINDOW = 60.0       # ... within this many seconds
IDOR_RUN = 3              # this many consecutive ascending/descending ids on GET /account/<id>
IDOR_WINDOW = 30.0
COOLDOWN = 10.0           # per (pattern, source) so a scanner cannot flood the alert feed

LINE = re.compile(r'(?:^(?P<ts>\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?P<frac>\.\d+)?Z?\s+)?ACCESS (?P<method>[A-Z]+) (?P<path>\S+) (?P<status>\d{3})(?P<rest>.*)$')
KV = re.compile(r'(\w+)=(\S*)')
ACCOUNT = re.compile(r'^/account/(\d+)/?$')
SQL_META = re.compile(
    r"""'|--|/\*|\*/|;\s*(?:drop|select|insert|update|delete|union)\b|\bunion\b[\s\S]{0,40}\bselect\b|\bor\b\s+['"]?\w+['"]?\s*=\s*['"]?\w+|\bsleep\s*\(|\bwaitfor\b|\bbenchmark\s*\(""",
    re.IGNORECASE,
)


def parse(line):
    m = LINE.search(line.strip())
    if not m:
        return None
    ev = m.groupdict()
    kv = dict(KV.findall(ev['rest'] or ''))
    if ev['ts']:
        t = datetime.strptime(ev['ts'], '%Y-%m-%dT%H:%M:%S').replace(tzinfo=timezone.utc).timestamp()
        ev['t'] = t + float(ev['frac'] or 0)
    else:
        ev['t'] = time.time()
    ev['status'] = int(ev['status'])
    ev['src'] = unquote(kv.get('src', 'unknown'))[:64] or 'unknown'
    ev['q'] = unquote(kv.get('q', ''))
    ev['u'] = unquote(kv.get('u', ''))
    ev['probe'] = kv.get('probe') == '1'
    ev['path'] = unquote(ev['path'])
    return ev


class Detectors:
    def __init__(self):
        self.failed = defaultdict(deque)   # src -> timestamps of failed logins
        self.ids = defaultdict(deque)      # src -> (t, account id) in arrival order
        self.last_alert = {}               # (pattern, src) -> t

    def _emit(self, out, pattern, src, t, detail):
        key = (pattern, src)
        if t - self.last_alert.get(key, -1e18) < COOLDOWN:
            return
        self.last_alert[key] = t
        out.append({'pattern': pattern, 'detail': f'{detail} (source {src})'})

    def feed(self, line):
        ev = parse(line)
        if ev is None or ev['probe']:
            return []
        out = []
        t, src, method, path, status = ev['t'], ev['src'], ev['method'], ev['path'], ev['status']

        if method == 'POST' and path == '/login' and status in (400, 401, 429):
            q = self.failed[src]
            q.append(t)
            while q and t - q[0] > BRUTE_WINDOW:
                q.popleft()
            if len(q) >= BRUTE_THRESHOLD:
                self._emit(out, 'brute_force', src, t, f'{len(q)} failed POST /login within {int(BRUTE_WINDOW)}s')
                q.clear()

        for where, value in (('path', path), ('query', ev['q']), ('login username', ev['u'])):
            if value and SQL_META.search(value):
                self._emit(out, 'sql_injection', src, t, f'SQL meta-characters in {where} of {method} {path}: {value[:80]!r} -> {status}')
                break

        m = ACCOUNT.match(path) if method == 'GET' else None
        if m:
            ids = self.ids[src]
            ids.append((t, int(m.group(1))))
            while ids and t - ids[0][0] > IDOR_WINDOW:
                ids.popleft()
            recent = [i for _, i in list(ids)[-IDOR_RUN:]]
            if len(recent) == IDOR_RUN and any(all(b - a == d for a, b in zip(recent, recent[1:])) for d in (1, -1)):
                self._emit(out, 'idor_probe', src, t, f'sequential account ids {recent} requested via GET /account/<id>')

        if path == '/internal/admin' or path.startswith('/internal/admin/') or path == '/admin' or path.startswith('/admin/'):
            self._emit(out, 'hidden_admin_access', src, t, f'{method} {path} -> {status}')
        return out


def main():
    det = Detectors()
    for line in sys.stdin:
        for alert in det.feed(line):
            sys.stdout.write(json.dumps(alert) + '\n')
        sys.stdout.flush()


if __name__ == '__main__':
    main()
