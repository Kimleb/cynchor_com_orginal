FROM python:3.12-alpine
# Attacker toolbox for one Red player. Only maintained open-source tools (apk main/community + PyPI), nothing licence-gated.
# python:3.12-alpine ships its own /usr/local python, so requests/scapy/sqlmap come from pip, not py3-requests.
RUN apk add --no-cache nmap nmap-scripts curl netcat-openbsd hydra ffuf nano bash tini bind-tools iproute2 \
 && pip install --no-cache-dir requests scapy sqlmap \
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
