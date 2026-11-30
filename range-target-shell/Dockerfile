# Base image pinned by digest (python:3.12-alpine, Alpine 3.24, Python 3.12.16). The apk versions below are the ones that
# Alpine release serves; bump the digest, the apk pins and requirements.txt together (tests/rangeShellImagePins.test.ts).
FROM python:3.12-alpine@sha256:a61cbd76a882645de7f91423329fe43a67eed60d7da24f9e5331414bb3618b20
# Attacker toolbox for one Red player. Only maintained open-source tools (apk main/community + PyPI), nothing licence-gated.
# python:3.12-alpine ships its own /usr/local python, so requests/scapy/sqlmap come from pip, not py3-requests.
# Every apk package is pinned to an exact version; requirements.txt pins pip packages and their dependencies exactly.
COPY requirements.txt /tmp/requirements.txt
RUN apk add --no-cache nmap=7.99-r0 nmap-scripts=7.99-r0 curl=8.23.0-r0 netcat-openbsd=1.234.1-r0 hydra=9.6-r1 ffuf=2.1.0-r24 \
      nano=9.3-r0 bash=5.3.9-r1 tini=0.19.0-r3 bind-tools=9.20.30-r0 iproute2=7.0.0-r0 \
 && pip install --no-cache-dir -r /tmp/requirements.txt && rm /tmp/requirements.txt \
 && adduser -D -u 1000 -s /bin/bash hacker
# Shell-side command audit: after every command bash emits its history line as a base64 OSC sequence, which the
# platform's shell bridge strips from the output and records. Catches history-recalled and tab-completed commands.
COPY cynchor-audit.sh /etc/profile.d/cynchor-audit.sh
ENV HOME=/home/hacker TERM=xterm-256color LANG=C.UTF-8
WORKDIR /home/hacker
USER hacker
# The shell is opened by `docker exec`; PID 1 only idles (tini reaps children and forwards signals).
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["sleep", "infinity"]
