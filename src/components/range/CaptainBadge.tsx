'use client';
import React from 'react';
import { Star } from 'lucide-react';

// Shown to every teammate (in the matchroom and the live match) next to the captain's name. Captains exist only
// in 2v2/3v3 matches; a 1v1 or solo match renders no badge.
export function CaptainBadge({ className = '' }: { className?: string }) {
  return (
    <span data-testid="captain-badge" className={`inline-flex items-center gap-1 text-[10px] font-mono font-semibold text-[#FBBF24] ${className}`}>
      <Star className="w-3 h-3 fill-[#FBBF24]" />
      CAPTAIN
    </span>
  );
}
