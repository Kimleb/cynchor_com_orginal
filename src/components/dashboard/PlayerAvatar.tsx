'use client';

import React from 'react';
import { Shield, Crosshair, Terminal, Radar, Cpu, Lock, Zap, Flame } from 'lucide-react';

export interface AvatarPreset {
  id: string;
  label: string;
  bgClass: string;
  ringClass: string;
  iconColor: string;
  Icon: React.ComponentType<{ className?: string }>;
}

export const AVATAR_PRESETS: AvatarPreset[] = [
  {
    id: 'sentinel-teal',
    label: 'Sentinel',
    bgClass: 'bg-teal/15',
    ringClass: 'border-teal/40',
    iconColor: 'text-teal',
    Icon: Shield,
  },
  {
    id: 'breacher-red',
    label: 'Breacher',
    bgClass: 'bg-danger/15',
    ringClass: 'border-danger/40',
    iconColor: 'text-danger',
    Icon: Crosshair,
  },
  {
    id: 'operator-coral',
    label: 'Operator',
    bgClass: 'bg-coral/15',
    ringClass: 'border-coral/40',
    iconColor: 'text-coral',
    Icon: Terminal,
  },
  {
    id: 'recon-cyan',
    label: 'Recon',
    bgClass: 'bg-teal-400/15',
    ringClass: 'border-teal-400/40',
    iconColor: 'text-teal-400',
    Icon: Radar,
  },
  {
    id: 'kernel-slate',
    label: 'Kernel',
    bgClass: 'bg-surface-2',
    ringClass: 'border-border',
    iconColor: 'text-text',
    Icon: Cpu,
  },
  {
    id: 'vault-teal',
    label: 'Vault Guard',
    bgClass: 'bg-teal/10',
    ringClass: 'border-teal/30',
    iconColor: 'text-teal',
    Icon: Lock,
  },
  {
    id: 'spark-coral',
    label: 'Overclock',
    bgClass: 'bg-coral/15',
    ringClass: 'border-coral/40',
    iconColor: 'text-coral',
    Icon: Zap,
  },
  {
    id: 'ember-red',
    label: 'Phoenix',
    bgClass: 'bg-danger/15',
    ringClass: 'border-danger/40',
    iconColor: 'text-danger',
    Icon: Flame,
  },
];

interface PlayerAvatarProps {
  avatarId?: string;
  avatarData?: string | null;
  username?: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
}

const sizeMap = {
  sm: 'w-8 h-8 rounded-lg',
  md: 'w-10 h-10 rounded-xl',
  lg: 'w-14 h-14 rounded-2xl',
  xl: 'w-16 h-16 rounded-2xl',
};

const iconSizeMap = {
  sm: 'w-4 h-4',
  md: 'w-5 h-5',
  lg: 'w-7 h-7',
  xl: 'w-8 h-8',
};

export function PlayerAvatar({
  avatarId = 'sentinel-teal',
  avatarData,
  username,
  size = 'md',
  className = '',
}: PlayerAvatarProps) {
  if (avatarData && avatarData.startsWith('data:image/')) {
    return (
      <img
        src={avatarData}
        alt={username ? `${username} avatar` : 'Player avatar'}
        className={`${sizeMap[size]} object-cover border border-border bg-surface-2 shrink-0 ${className}`}
      />
    );
  }

  const preset = AVATAR_PRESETS.find((p) => p.id === avatarId) ?? AVATAR_PRESETS[0];
  const Icon = preset.Icon;

  return (
    <div
      className={`${sizeMap[size]} ${preset.bgClass} border ${preset.ringClass} flex items-center justify-center shrink-0 ${className}`}
      aria-label={username ? `${username} avatar` : preset.label}
    >
      <Icon className={`${iconSizeMap[size]} ${preset.iconColor}`} />
    </div>
  );
}
