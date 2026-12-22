'use client';

import React from 'react';
import { Zap } from 'lucide-react';
import { CustomSelect, CustomSelectOption } from './CustomSelect';

interface ConcurrencySelectorProps {
  concurrency: number;
  onConcurrencyChange: (val: number) => void;
  disabled?: boolean;
}

const CONCURRENCY_OPTIONS: CustomSelectOption<number>[] = [
  { value: 1, label: '1 Sequential (Best for Free Tier)' },
  { value: 2, label: '2 Parallel (Recommended)' },
  { value: 3, label: '3 Parallel' },
  { value: 5, label: '5 Parallel (API Key Recommended)' },
];

export const ConcurrencySelector: React.FC<ConcurrencySelectorProps> = ({
  concurrency,
  onConcurrencyChange,
  disabled = false,
}) => {
  return (
    <CustomSelect<number>
      value={concurrency}
      onChange={onConcurrencyChange}
      options={CONCURRENCY_OPTIONS}
      disabled={disabled}
      leadingIcon={<Zap className="w-4 h-4 text-amber-500 fill-amber-500" />}
      labelPrefix="Concurrency:"
      className="!w-full lg:!w-auto min-w-0"
      triggerClassName="!w-full lg:!w-auto min-w-0"
      title="Concurrent URL audit worker pool size"
      ariaLabel="Concurrency"
    />
  );
};
