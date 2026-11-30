'use client';

import React, { useState, useRef, useEffect } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Logo } from '@/components/brand/Logo';
import { Badge } from '@/components/common/Badge';
import { PlayerAvatar } from '@/components/dashboard/PlayerAvatar';
import { AmbientTerminalLayer } from '@/components/dashboard/AmbientTerminalLayer';
import {
  LayoutDashboard,
  Layers,
  Users2,
  History,
  Trophy,
  Settings,
  ChevronDown,
  LogOut,
  Menu,
  X,
  Radio,
} from 'lucide-react';

export interface DashboardShellProps {
  username: string;
  rankLabel?: string;
  avatarId?: string;
  avatarData?: string | null;
  hasTeam?: boolean;
  children: React.ReactNode;
}

export function DashboardShell({
  username,
  rankLabel = 'Recruit',
  avatarId = 'sentinel-teal',
  avatarData = null,
  hasTeam = false,
  children,
}: DashboardShellProps) {
  const pathname = usePathname();
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const navItems = [
    { label: 'Home', href: '/demo/dashboard', icon: LayoutDashboard, match: ['/demo/dashboard'] },
    { label: 'Ranges', href: '/demo/ranges', icon: Layers, match: ['/demo/ranges'] },
    { label: 'Team', href: hasTeam ? '/demo/fintech' : '/demo/team', icon: Users2, match: ['/demo/team', '/demo/fintech'] },
    { label: 'Match History', href: '/demo/match-history', icon: History, match: ['/demo/match-history'] },
    { label: 'Leaderboard', href: '/demo/leaderboard', icon: Trophy, match: ['/demo/leaderboard'] },
    { label: 'Settings', href: '/demo/settings', icon: Settings, match: ['/demo/settings'] },
  ];

  const isActive = (matches: string[]) => matches.some((m) => pathname === m || pathname.startsWith(`${m}/`));

  return (
    <div className="relative min-h-screen flex flex-col bg-bg text-text">
      <AmbientTerminalLayer />
      {/* Persistent Top Header */}
      <header className="sticky top-0 z-40 w-full bg-surface/90 backdrop-blur-md border-b border-border">
        <div className="bg-bg/90 border-b border-border py-1 px-4 text-xs text-muted">
          <div className="max-w-7xl mx-auto flex items-center justify-between px-1">
            <div className="flex items-center gap-2">
              <Radio className="w-3 h-3 text-teal animate-pulse" />
              <span className="font-heading font-semibold text-text text-[11px]">Cynchor Range Hub</span>
              <span className="hidden sm:inline text-[11px] text-muted">
                Authenticated operator workspace · Zero-PII session
              </span>
            </div>
            <Badge type="v1" size="sm" />
          </div>
        </div>

        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileNavOpen(!mobileNavOpen)}
              className="lg:hidden p-2 rounded-lg text-muted hover:text-text hover:bg-surface-2 border border-border"
              aria-label="Toggle navigation sidebar"
            >
              {mobileNavOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            </button>
            <Logo size="md" href="/demo/dashboard" />
          </div>

          {/* Player Identity & Dropdown */}
          <div className="relative" ref={dropdownRef}>
            <button
              type="button"
              onClick={() => setDropdownOpen((o) => !o)}
              className="flex items-center gap-2.5 pl-2 pr-3 py-1.5 rounded-xl border border-border bg-surface-2 hover:border-teal/50 transition-colors focus:outline-none"
              aria-expanded={dropdownOpen}
              aria-haspopup="menu"
            >
              <PlayerAvatar avatarId={avatarId} avatarData={avatarData} username={username} size="sm" />
              <div className="text-left hidden sm:block">
                <div className="text-xs font-mono font-semibold text-text leading-tight">@{username}</div>
                <div className="text-[10px] font-mono text-teal leading-tight">{rankLabel}</div>
              </div>
              <ChevronDown className="w-3.5 h-3.5 text-muted" />
            </button>

            {dropdownOpen && (
              <div
                role="menu"
                className="absolute right-0 mt-2 w-48 rounded-xl border border-border bg-surface shadow-2xl py-1.5 z-50"
              >
                <div className="px-3 py-2 border-b border-border sm:hidden">
                  <div className="text-xs font-mono font-semibold text-text">@{username}</div>
                  <div className="text-[10px] font-mono text-teal">{rankLabel}</div>
                </div>
                <Link
                  href="/demo/settings"
                  role="menuitem"
                  onClick={() => setDropdownOpen(false)}
                  className="flex items-center gap-2 px-3 py-2 text-xs text-muted hover:text-text hover:bg-surface-2 transition-colors"
                >
                  <Settings className="w-3.5 h-3.5 text-teal" />
                  Settings
                </Link>
                <form action="/api/auth/logout" method="post">
                  <button
                    type="submit"
                    role="menuitem"
                    className="w-full flex items-center gap-2 px-3 py-2 text-xs text-muted hover:text-coral hover:bg-surface-2 transition-colors text-left"
                  >
                    <LogOut className="w-3.5 h-3.5 text-coral" />
                    Log out
                  </button>
                </form>
              </div>
            )}
          </div>
        </div>

        {/* Mobile Drawer */}
        {mobileNavOpen && (
          <nav
            aria-label="Mobile dashboard navigation"
            className="lg:hidden border-t border-border bg-surface px-4 py-3 space-y-1"
          >
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = isActive(item.match);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setMobileNavOpen(false)}
                  className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs font-heading font-medium transition-colors ${
                    active
                      ? 'bg-teal/10 text-teal border border-teal/30'
                      : 'text-muted hover:text-text hover:bg-surface-2'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </nav>
        )}
      </header>

      {/* Main Content + Desktop Sidebar */}
      <div className="relative z-10 flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8 flex gap-6 lg:gap-8">
        <aside className="hidden lg:block w-56 shrink-0">
          <nav aria-label="Dashboard navigation" className="sticky top-28 space-y-1.5">
            <div className="px-3 pb-2 text-[10px] font-mono uppercase tracking-widestlabel text-muted">
              Operations
            </div>
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = isActive(item.match);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-xs font-heading font-medium transition-all ${
                    active
                      ? 'bg-teal/10 text-teal border border-teal/30 shadow-glow-teal'
                      : 'text-muted border border-transparent hover:text-text hover:bg-surface-2'
                  }`}
                >
                  <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-teal' : 'text-muted'}`} />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </nav>
        </aside>

        <div className="flex-1 min-w-0 pb-16 lg:pb-0">{children}</div>
      </div>

      {/* Mobile Bottom Navigation */}
      <nav
        aria-label="Bottom dashboard navigation"
        className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-surface/95 backdrop-blur-md border-t border-border px-2 py-1.5 flex items-center justify-around"
      >
        {navItems.slice(0, 5).map((item) => {
          const Icon = item.icon;
          const active = isActive(item.match);
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`flex flex-col items-center gap-0.5 px-2 py-1 rounded-lg text-[10px] font-heading ${
                active ? 'text-teal font-semibold' : 'text-muted'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{item.label === 'Match History' ? 'History' : item.label}</span>
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
