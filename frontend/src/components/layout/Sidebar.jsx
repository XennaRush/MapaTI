import { Link, NavLink } from 'react-router';

import { MODULES } from '../../app/modules.js';
import { Icon, LogoMark } from '../common/Icon.jsx';
import styles from './layout.module.css';

const linkClass = ({ isActive }) => `${styles.navLink} ${isActive ? styles.navLinkActive : ''}`;

export function Sidebar() {
  const overview = MODULES.filter((m) => m.key === 'dashboard');
  const infrastructure = MODULES.filter((m) => ['elements', 'relationships', 'impact'].includes(m.key));
  const operations = MODULES.filter((m) => ['incidents', 'technicians'].includes(m.key));

  return (
    <aside className={styles.sidebar}>
      <Link to="/" className={styles.brand} aria-label="MapaTI, ir al panel">
        <LogoMark />
        <span className={styles.brandText}>
          <span className={styles.brandName}>MapaTI</span>
          <span className={styles.brandTagline}>Infraestructura e impacto</span>
        </span>
      </Link>
      <nav className={styles.nav} aria-label="Navegación principal">
        {[['General', overview], ['Infraestructura', infrastructure], ['Operación', operations]].map(([section, items]) => (
          <div key={section}>
            <p className={styles.navSection}>{section}</p>
            <ul className={styles.navList}>
              {items.map((m) => (
                <li key={m.key}>
                  <NavLink to={m.path} end={m.path === '/'} className={linkClass} title={m.label}>
                    <Icon name={m.icon} />
                    <span className={styles.navLabel}>{m.label}</span>
                    {!m.available && <span className={styles.navTag}>Pronto</span>}
                  </NavLink>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
      <p className={styles.sidebarFooter}>Frontend v0.1 · API REST + Neo4j</p>
    </aside>
  );
}
