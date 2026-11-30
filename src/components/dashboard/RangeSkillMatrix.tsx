'use client';

import React from 'react';
import { SKILL_CATEGORIES } from '@/lib/design-tokens';
import type { SkillMatrixValues } from '@/lib/dashboard-data';

interface RangeSkillMatrixProps {
  skills: SkillMatrixValues;
  size?: number;
}

export function RangeSkillMatrix({ skills, size = 230 }: RangeSkillMatrixProps) {
  const center = size / 2;
  const radius = size * 0.34;
  const numAxes = SKILL_CATEGORIES.length;
  const angleStep = (Math.PI * 2) / numAxes;
  const rings = [0.25, 0.5, 0.75, 1];

  const getCoordinates = (axisIndex: number, value: number) => {
    const angle = axisIndex * angleStep - Math.PI / 2;
    const r = (value / 100) * radius;
    return {
      x: center + r * Math.cos(angle),
      y: center + r * Math.sin(angle),
    };
  };

  const dataPoints = SKILL_CATEGORIES.map((cat, idx) => {
    const val = Math.min(100, Math.max(0, skills[cat.key] ?? 0));
    const pt = getCoordinates(idx, val);
    return `${pt.x},${pt.y}`;
  }).join(' ');

  return (
    <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-center">
      {/* Radar SVG */}
      <div className="md:col-span-5 flex items-center justify-center font-mono select-none py-2">
        <svg
          width={size}
          height={size}
          className="overflow-visible"
          role="img"
          aria-label="Range 6-axis vulnerability skill matrix"
        >
          <title>Range Skill Matrix</title>
          {rings.map((ringFactor, rIdx) => {
            const ringPoints = SKILL_CATEGORIES.map((_, idx) => {
              const pt = getCoordinates(idx, ringFactor * 100);
              return `${pt.x},${pt.y}`;
            }).join(' ');
            return (
              <polygon
                key={rIdx}
                points={ringPoints}
                fill="none"
                stroke="#26262C"
                strokeWidth="1"
                strokeDasharray={rIdx === rings.length - 1 ? undefined : '2,2'}
              />
            );
          })}

          {SKILL_CATEGORIES.map((_, idx) => {
            const endPt = getCoordinates(idx, 100);
            return (
              <line
                key={idx}
                x1={center}
                y1={center}
                x2={endPt.x}
                y2={endPt.y}
                stroke="#26262C"
                strokeWidth="1"
              />
            );
          })}

          <polygon
            points={dataPoints}
            fill="rgba(23, 171, 169, 0.2)"
            stroke="#17ABA9"
            strokeWidth="2"
            strokeLinejoin="round"
          />

          {SKILL_CATEGORIES.map((cat, idx) => {
            const val = Math.min(100, Math.max(0, skills[cat.key] ?? 0));
            const pt = getCoordinates(idx, val);
            const labelPt = getCoordinates(idx, 122);
            return (
              <g key={cat.key}>
                <circle cx={pt.x} cy={pt.y} r={val > 0 ? 3.5 : 2} fill={val > 0 ? '#17ABA9' : '#52525B'} />
                <text
                  x={labelPt.x}
                  y={labelPt.y}
                  textAnchor="middle"
                  dominantBaseline="middle"
                  className="fill-muted text-[10px] font-mono"
                >
                  {cat.shortLabel}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {/* Category Breakdown Bars */}
      <div className="md:col-span-7 space-y-3">
        {SKILL_CATEGORIES.map((cat) => {
          const val = Math.min(100, Math.max(0, skills[cat.key] ?? 0));
          return (
            <div key={cat.key} className="space-y-1">
              <div className="flex items-center justify-between text-xs">
                <span className="font-heading font-medium text-text">{cat.label}</span>
                <span className={`font-mono text-[11px] ${val > 0 ? 'text-teal' : 'text-muted'}`}>
                  {val}%
                </span>
              </div>
              <div className="h-2 w-full rounded-full bg-surface-2 border border-border overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-700 ease-out ${
                    val > 0 ? 'bg-gradient-to-r from-teal to-coral' : 'bg-transparent'
                  }`}
                  style={{ width: `${val}%` }}
                />
              </div>
              <p className="text-[11px] text-muted leading-snug">{cat.description}</p>
            </div>
          );
        })}
      </div>
    </div>
  );
}
