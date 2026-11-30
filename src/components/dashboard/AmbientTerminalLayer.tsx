import React from 'react';

const LEFT_TELEMETRY = [
  '[09:14:02] probe: 10.20.x.x -> 200 OK',
  'auth.log: session token rotated',
  'range-runtime: container net policy OK',
  'ebpf.tap: egress filter enforced (internal)',
  'tls.handshake: cipher TLS_AES_256_GCM',
  'net.ns: isolated bridge br-range-04 up',
  'ids.rule#402: parameterized query verified',
  'vault.ledger: integrity check passed',
  '[09:14:19] dns: internal resolver only',
  'cgroup.v2: mem_limit=512M pids=64',
  'seccomp: default profile attached',
  'proxy.ws: tty frame checksum valid',
  'kernel: netfilter hook DROP external',
  '[09:14:37] healthz: target-bank 12ms',
  'audit.ring: append-only trigger active',
  'waf.sensor: baseline traffic nominal',
];

const RIGHT_TELEMETRY = [
  '[09:14:05] sensor: blue-watch active',
  'route.guard: /internal/admin monitored',
  'docker.net: internal=true verified',
  'telemetry: 0 external routes present',
  '[09:14:22] ledger: invariant check OK',
  'pty.bridge: ephemeral session bound',
  'entropy: csprng pool 4096 bits',
  'token.verify: hmac-sha256 valid',
  '[09:14:41] patch.watch: hot-reload idle',
  'socket.buf: rx=14.2KB tx=9.8KB',
  'policy.acl: match-only isolation',
  'cron.reaper: orphan scan clean',
  '[09:14:58] vault.floor: $500,000.00',
  'syslog: zero-pii redaction verified',
  'probe.icmp: host unreachable (blocked)',
  'range.sim: deterministic seed locked',
];

function TelemetryColumn({
  lines,
  direction,
  sideClass,
}: {
  lines: string[];
  direction: 'up' | 'down';
  sideClass: string;
}) {
  return (
    <div
      className={`hidden xl:block fixed top-0 bottom-0 w-64 overflow-hidden opacity-0 xl:opacity-100 transition-opacity duration-500 ${sideClass}`}
    >
      {/* Top/Bottom soft fade mask so lines enter and exit smoothly */}
      <div
        className="h-full w-full overflow-hidden"
        style={{
          maskImage:
            'linear-gradient(to bottom, transparent 0%, black 14%, black 86%, transparent 100%)',
          WebkitMaskImage:
            'linear-gradient(to bottom, transparent 0%, black 14%, black 86%, transparent 100%)',
        }}
      >
        <div
          className={`flex flex-col gap-3 py-6 font-mono text-[11px] leading-relaxed tracking-tight whitespace-nowrap ${
            direction === 'up' ? 'ambient-scroll-up' : 'ambient-scroll-down'
          }`}
        >
          {[...lines, ...lines].map((line, idx) => {
            const isTeal = idx % 3 === 0;
            const isCoral = idx % 5 === 0 && !isTeal;
            return (
              <div
                key={`${direction}-${idx}`}
                className={
                  isTeal
                    ? 'text-teal/[0.11]'
                    : isCoral
                      ? 'text-coral/[0.10]'
                      : 'text-text/[0.07]'
                }
              >
                {line}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function AmbientTerminalLayer() {
  return (
    <div
      aria-hidden="true"
      className="fixed inset-0 z-0 pointer-events-none select-none overflow-hidden"
    >
      {/* Subtle SVG architectural grid & circuit trace pattern */}
      <svg
        className="absolute inset-0 h-full w-full opacity-[0.32]"
        xmlns="http://www.w3.org/2000/svg"
      >
        <defs>
          <pattern
            id="cynchor-ambient-grid"
            width="48"
            height="48"
            patternUnits="userSpaceOnUse"
          >
            <path
              d="M 48 0 L 0 0 0 48"
              fill="none"
              stroke="rgba(23, 171, 169, 0.08)"
              strokeWidth="1"
            />
            <circle cx="0" cy="0" r="1.2" fill="rgba(23, 171, 169, 0.14)" />
            <path
              d="M 24 0 L 24 10 L 32 18"
              fill="none"
              stroke="rgba(234, 105, 75, 0.06)"
              strokeWidth="1"
            />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#cynchor-ambient-grid)" />
      </svg>

      {/* Left & Right Gutter Telemetry Streams (fade out below xl) */}
      <TelemetryColumn
        lines={LEFT_TELEMETRY}
        direction="up"
        sideClass="left-3 2xl:left-6"
      />
      <TelemetryColumn
        lines={RIGHT_TELEMETRY}
        direction="down"
        sideClass="right-3 2xl:right-6 text-right"
      />

      {/* Soft radial vignette keeping the centered content area crisp and high-contrast */}
      <div
        className="absolute inset-0"
        style={{
          background:
            'radial-gradient(ellipse 66% 74% at 50% 45%, rgba(9, 9, 11, 0.90) 0%, rgba(9, 9, 11, 0.38) 72%, rgba(9, 9, 11, 0.80) 100%)',
        }}
      />
    </div>
  );
}
