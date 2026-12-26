import React from 'react';
import { buildBarcodeSvgMarkup } from '../lib/code128.ts';

interface BarcodeSvgProps {
  value: string;
  className?: string;
  showText?: boolean;
  barHeight?: number;
  moduleWidth?: number;
}

export const BarcodeSvg: React.FC<BarcodeSvgProps> = ({
  value,
  className = '',
  showText = false,
  barHeight = 56,
  moduleWidth = 2,
}) => {
  const markup = buildBarcodeSvgMarkup(value, {
    moduleWidth,
    barHeight,
    showText,
    responsive: true,
  });

  if (!markup) {
    return (
      <div className="text-[10px] font-mono text-rose-600 break-all px-2 py-3 border border-rose-200 rounded bg-rose-50">
        INVALID CODE 128: {value || 'EMPTY'}
      </div>
    );
  }

  return (
    <div
      className={`barcode-svg w-full ${className}`}
      dangerouslySetInnerHTML={{ __html: markup }}
    />
  );
};
