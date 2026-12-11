import './BottomNav.css';
import type { ViewId } from '../../types';
import { isViewVisible, useAccount, useModules } from '../../access/accountContext';
import { CLIENTS_TAB, MORE_VIEWS, PRIMARY_TABS } from './navItems';

interface BottomNavProps {
  current: ViewId;
  onChange: (view: ViewId) => void;
  onMore: () => void;
}

export function BottomNav({ current, onChange, onMore }: BottomNavProps) {
  const moreActive = MORE_VIEWS.includes(current);
  const modules = useModules();
  const isTrainer = useAccount()?.profile?.role === 'trainer';
  const tabs = [...PRIMARY_TABS.filter(t => isViewVisible(t.id, modules)), ...(isTrainer ? [CLIENTS_TAB] : [])];

  return (
    <nav className="botnav">
      {tabs.map(item => (
        <button
          key={item.id}
          className={`tab${current === item.id ? ' active' : ''}`}
          onClick={() => onChange(item.id)}
        >
          {item.icon}
          {item.label}
        </button>
      ))}

      {/* More */}
      <button
        className={`tab${moreActive ? ' active' : ''}`}
        onClick={onMore}
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="5" cy="12" r="1.2" fill="currentColor" stroke="none" />
          <circle cx="12" cy="12" r="1.2" fill="currentColor" stroke="none" />
          <circle cx="19" cy="12" r="1.2" fill="currentColor" stroke="none" />
        </svg>
        More
      </button>
    </nav>
  );
}
