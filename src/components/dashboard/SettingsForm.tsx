'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { AVATAR_PRESETS, PlayerAvatar } from '@/components/dashboard/PlayerAvatar';
import type { PlayerPreferences } from '@/lib/dashboard-data';
import {
  Settings,
  Upload,
  CheckCircle2,
  AlertCircle,
  KeyRound,
  Bell,
  Trash2,
  UserCheck,
} from 'lucide-react';

interface SettingsFormProps {
  initialUsername: string;
  initialPreferences: PlayerPreferences;
}

export function SettingsForm({ initialUsername, initialPreferences }: SettingsFormProps) {
  const router = useRouter();
  const [avatarId, setAvatarId] = useState(initialPreferences.avatarId);
  const [avatarData, setAvatarData] = useState<string | null>(initialPreferences.avatarData);
  const [username, setUsername] = useState(initialUsername);
  const [notifyMatch, setNotifyMatch] = useState(initialPreferences.notifyMatch);
  const [notifyAlerts, setNotifyAlerts] = useState(initialPreferences.notifyAlerts);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmUsername, setConfirmUsername] = useState('');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 60_000) {
      setError('Avatar image must be under 60 KB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setAvatarData(reader.result);
        setError('');
      }
    };
    reader.readAsDataURL(file);
  }

  async function saveProfileAndPrefs(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await fetch('/api/dashboard/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          avatarId,
          avatarData,
          newUsername: username,
          notifyMatch,
          notifyAlerts,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setError(data.error || 'Could not save settings.');
      } else {
        setNotice('Profile and preferences saved.');
        router.refresh();
      }
    } catch {
      setError('Network error saving settings.');
    } finally {
      setBusy(false);
    }
  }

  async function savePassword(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await fetch('/api/dashboard/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setError(data.error || 'Could not update password.');
      } else {
        setCurrentPassword('');
        setNewPassword('');
        setNotice('Password updated.');
      }
    } catch {
      setError('Network error updating password.');
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteAccount(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await fetch('/api/dashboard/settings', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmUsername }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setError(data.error || 'Could not delete account.');
        setBusy(false);
      } else {
        router.push('/demo/login');
      }
    } catch {
      setError('Network error deleting account.');
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <header className="rounded-2xl border border-border bg-surface p-6 space-y-1">
        <div className="flex items-center gap-2 text-[10px] font-mono uppercase tracking-widestlabel text-muted">
          <Settings className="w-3.5 h-3.5 text-teal" />
          <span>Operator Preferences</span>
        </div>
        <h1 className="font-heading text-2xl font-bold text-text tracking-tightest">Settings</h1>
        <p className="text-xs text-muted">
          Customize your zero-PII operator handle, avatar, alerts, and credentials. No personal data is ever collected.
        </p>
      </header>

      {error && (
        <div role="alert" className="rounded-xl border border-coral/40 bg-coral/10 p-3.5 text-xs text-coral flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {notice && (
        <div role="status" className="rounded-xl border border-teal/40 bg-teal/10 p-3.5 text-xs text-teal flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* Avatar, Handle & Notification Preferences */}
      <form onSubmit={saveProfileAndPrefs} className="rounded-2xl border border-border bg-surface p-6 space-y-6">
        <div className="flex items-center gap-4">
          <PlayerAvatar avatarId={avatarId} avatarData={avatarData} username={username} size="xl" />
          <div className="space-y-1.5">
            <h2 className="font-heading text-lg font-bold text-text flex items-center gap-2">
              <UserCheck className="w-4 h-4 text-teal" />
              Operator Avatar & Handle
            </h2>
            <p className="text-xs text-muted">
              Choose an icon from the default set or upload a small graphic (no real photo required).
            </p>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-border bg-surface-2 text-xs font-heading font-medium text-text hover:border-teal cursor-pointer transition-colors">
                <Upload className="w-3.5 h-3.5 text-teal" />
                Upload graphic
                <input type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" className="hidden" onChange={handleFileUpload} />
              </label>
              {avatarData && (
                <button
                  type="button"
                  onClick={() => setAvatarData(null)}
                  className="px-3 py-1.5 rounded-xl border border-border text-xs text-muted hover:text-text"
                >
                  Use icon preset
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Preset Grid */}
        <div className="grid grid-cols-4 sm:grid-cols-8 gap-2.5">
          {AVATAR_PRESETS.map((preset) => {
            const selected = !avatarData && avatarId === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => {
                  setAvatarData(null);
                  setAvatarId(preset.id);
                }}
                className={`p-2 rounded-xl border flex flex-col items-center gap-1.5 transition-all ${
                  selected ? 'border-teal bg-teal/10' : 'border-border bg-surface-2 hover:border-teal/40'
                }`}
              >
                <PlayerAvatar avatarId={preset.id} size="sm" />
                <span className="text-[10px] font-mono text-muted truncate w-full text-center">
                  {preset.label}
                </span>
              </button>
            );
          })}
        </div>

        {/* Username */}
        <div className="max-w-sm space-y-1.5">
          <label className="block text-xs font-heading font-semibold text-text">
            Operator Handle
            <input
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              minLength={3}
              maxLength={20}
              pattern="[a-z0-9_-]+"
              className="mt-1.5 w-full rounded-xl border border-border bg-surface-2 px-3 py-2 text-sm font-mono text-text focus:border-teal focus:outline-none"
            />
          </label>
          <p className="text-[11px] text-muted">3–20 lowercase letters, numbers, underscores, or hyphens.</p>
        </div>

        {/* Notification Preferences */}
        <div className="space-y-3 pt-2 border-t border-border">
          <h3 className="font-heading text-sm font-semibold text-text flex items-center gap-2">
            <Bell className="w-4 h-4 text-coral" />
            In-Range Notifications
          </h3>
          <label className="flex items-center justify-between gap-4 rounded-xl border border-border bg-surface-2 px-4 py-3 cursor-pointer">
            <div>
              <div className="text-xs font-heading font-semibold text-text">Matchmaking & Lobby Ready</div>
              <div className="text-[11px] text-muted">Highlight when your 3-player squad is paired for a match.</div>
            </div>
            <input
              type="checkbox"
              checked={notifyMatch}
              onChange={(e) => setNotifyMatch(e.target.checked)}
              className="h-4 w-4 accent-teal"
            />
          </label>
          <label className="flex items-center justify-between gap-4 rounded-xl border border-border bg-surface-2 px-4 py-3 cursor-pointer">
            <div>
              <div className="text-xs font-heading font-semibold text-text">Blue Defense & Exploit Alerts</div>
              <div className="text-[11px] text-muted">Show real-time pattern alerts inside the range console.</div>
            </div>
            <input
              type="checkbox"
              checked={notifyAlerts}
              onChange={(e) => setNotifyAlerts(e.target.checked)}
              className="h-4 w-4 accent-teal"
            />
          </label>
        </div>

        <button
          type="submit"
          disabled={busy}
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-teal text-bg font-heading font-semibold text-xs hover:shadow-glow-teal disabled:opacity-50 transition-all"
        >
          Save changes
        </button>
      </form>

      {/* Password Change */}
      <form onSubmit={savePassword} className="rounded-2xl border border-border bg-surface p-6 space-y-4">
        <h2 className="font-heading text-lg font-bold text-text flex items-center gap-2">
          <KeyRound className="w-4 h-4 text-teal" />
          Change Password
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 max-w-xl">
          <label className="block text-xs font-heading font-semibold text-text">
            Current password
            <input
              type="password"
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-border bg-surface-2 px-3 py-2 text-sm text-text focus:border-teal focus:outline-none"
            />
          </label>
          <label className="block text-xs font-heading font-semibold text-text">
            New password
            <input
              type="password"
              required
              minLength={8}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-border bg-surface-2 px-3 py-2 text-sm text-text focus:border-teal focus:outline-none"
            />
          </label>
        </div>
        <button
          type="submit"
          disabled={busy}
          className="px-4 py-2 rounded-xl border border-border bg-surface-2 text-xs font-heading font-semibold text-text hover:border-teal disabled:opacity-50 transition-colors"
        >
          Update password
        </button>
      </form>

      {/* Account Deletion */}
      <form onSubmit={handleDeleteAccount} className="rounded-2xl border border-danger/30 bg-danger/5 p-6 space-y-4">
        <div className="space-y-1">
          <h2 className="font-heading text-lg font-bold text-danger flex items-center gap-2">
            <Trash2 className="w-4 h-4" />
            Delete Account
          </h2>
          <p className="text-xs text-muted">
            Permanently remove your operator account and preferences. Type <code className="font-mono text-text">{initialUsername}</code> to confirm.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <input
            type="text"
            required
            placeholder={initialUsername}
            value={confirmUsername}
            onChange={(e) => setConfirmUsername(e.target.value)}
            className="rounded-xl border border-danger/30 bg-surface-2 px-3 py-2 text-xs font-mono text-text focus:border-danger focus:outline-none"
          />
          <button
            type="submit"
            disabled={busy || confirmUsername !== initialUsername}
            className="px-4 py-2 rounded-xl bg-danger text-white font-heading font-semibold text-xs hover:opacity-90 disabled:opacity-40 transition-opacity"
          >
            Delete account
          </button>
        </div>
      </form>
    </div>
  );
}
