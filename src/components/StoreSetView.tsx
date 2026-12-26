import React, { useState } from 'react';
import { Building2, Check, ChevronDown, Lock, ShieldCheck } from 'lucide-react';
import { BUSINESS_DOMAINS } from '../shared/catalog.ts';

const STORE_SET_PASSWORD = 'nexprobyte-secret-key-123';

interface StoreSetViewProps {
  domainKey: string;
  onSelectDomain: (key: string) => void;
}

export const StoreSetView: React.FC<StoreSetViewProps> = ({
  domainKey,
  onSelectDomain,
}) => {
  const [password, setPassword] = useState('');
  const [unlocked, setUnlocked] = useState(false);
  const [error, setError] = useState('');
  const currentDomain =
    BUSINESS_DOMAINS.find((d) => d.key === domainKey) ?? BUSINESS_DOMAINS[0];

  const handleUnlock = (e: React.FormEvent) => {
    e.preventDefault();
    if (password === STORE_SET_PASSWORD) {
      setUnlocked(true);
      setError('');
    } else {
      setError('Incorrect password. Please try again.');
    }
  };

  return (
    <div className="space-y-5 max-w-3xl pop">
      <div className="glass card p-5 flex items-center gap-3">
        <div className="w-11 h-11 rounded-2xl grad2 text-white flex items-center justify-center">
          <Lock className="w-5 h-5" />
        </div>
        <div>
          <h1 className="text-2xl font-extrabold text-slate-900">Store Set</h1>
          <p className="text-xs sm:text-sm text-slate-500">
            Protected store domain configuration
          </p>
        </div>
      </div>

      {!unlocked ? (
        <form onSubmit={handleUnlock} className="glass card p-6 space-y-4">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-800">
            <ShieldCheck className="w-4 h-4 text-indigo-600" />
            Enter password to open store settings
          </div>
          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 mb-1.5">
              Password
            </label>
            <input
              type="password"
              required
              autoFocus
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                if (error) setError('');
              }}
              placeholder="Enter store set password"
              className="w-full px-4 py-2.5 rounded-2xl border border-slate-200 bg-white text-sm font-semibold"
            />
          </div>
          {error && (
            <div className="text-xs font-bold text-rose-600 bg-rose-50 border border-rose-200 rounded-2xl px-4 py-2.5">
              {error}
            </div>
          )}
          <button
            type="submit"
            className="grad2 text-white px-5 py-3 rounded-2xl text-sm font-extrabold flex items-center gap-2"
          >
            <Lock className="w-4 h-4" />
            Unlock Store Settings
          </button>
        </form>
      ) : (
        <div className="glass card p-6 space-y-5">
          <div>
            <h2 className="text-lg font-extrabold text-slate-900">Store Settings</h2>
            <p className="text-xs text-slate-500 mt-1">
              Select the business domain to set. The first sidebar dropdown will stay on the
              selected domain.
            </p>
          </div>

          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 mb-1.5">
              Business Domain
            </label>
            <div className="relative flex items-center gap-2 px-4 py-3 rounded-2xl border border-slate-200 bg-white focus-within:ring-2 focus-within:ring-indigo-500/40">
              <Building2 className="w-4 h-4 text-indigo-600 shrink-0" />
              <select
                value={domainKey}
                onChange={(e) => onSelectDomain(e.target.value)}
                aria-label="Store Set Business Domain"
                className="w-full appearance-none bg-transparent text-sm font-bold text-slate-800 focus:outline-none cursor-pointer pr-6 truncate"
              >
                {BUSINESS_DOMAINS.map((d) => (
                  <option key={d.key} value={d.key}>
                    {d.label}
                  </option>
                ))}
              </select>
              <ChevronDown className="w-4 h-4 text-slate-400 absolute right-4 pointer-events-none" />
            </div>
          </div>

          <div className="flex items-center gap-2 px-4 py-3 rounded-2xl bg-indigo-50/70 border border-indigo-100 text-xs font-bold text-indigo-700">
            <Check className="w-4 h-4" />
            Active domain: {currentDomain.label}
          </div>
        </div>
      )}
    </div>
  );
};
