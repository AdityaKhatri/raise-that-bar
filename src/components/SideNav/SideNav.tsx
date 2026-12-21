import type { ViewId } from '../../types';
import { isAdmin, isViewVisible, useAccount, useModules } from '../../access/accountContext';
import { LogoMark } from '../Logo/Logo';
import { CLIENTS_TAB, moreItems, PRIMARY_TABS } from '../BottomNav/navItems';
import type { NavItem } from '../BottomNav/navItems';

interface Props {
  current: ViewId;
  onChange: (view: ViewId) => void;
}

/**
 * Wide screens only (styles/desktop.css): replaces the bottom nav and the More
 * sheet with one column listing every destination.
 */
export function SideNav({ current, onChange }: Props) {
  const modules = useModules();
  const account = useAccount();
  const isTrainer = account?.profile?.role === 'trainer';
  const primary = [...PRIMARY_TABS.filter(t => isViewVisible(t.id, modules)), ...(isTrainer ? [CLIENTS_TAB] : [])];
  const more = moreItems(modules, isAdmin(account));

  const item = (t: NavItem) => (
    <button
      key={t.id}
      className={`sidenav__item${current === t.id ? ' active' : ''}`}
      aria-current={current === t.id ? 'page' : undefined}
      onClick={() => onChange(t.id)}
    >
      {t.icon}
      <span className="sidenav__label">{t.label}</span>
    </button>
  );

  return (
    <nav className="sidenav" aria-label="Main">
      <div className="sidenav__brand">
        <LogoMark size={28} />
        <span className="sidenav__name">Raise That Bar</span>
      </div>
      <div className="sidenav__group">{primary.map(item)}</div>
      <div className="sidenav__group sidenav__group--more">{more.map(item)}</div>
    </nav>
  );
}
