import { Outlet } from 'react-router';

import { Sidebar } from './Sidebar.jsx';
import { Topbar } from './Topbar.jsx';
import styles from './layout.module.css';

export function AppLayout() {
  return (
    <div className={styles.shell}>
      <Sidebar />
      <div className={styles.main}>
        <Topbar />
        <main className={styles.content}>
          <Outlet />
        </main>
      </div>
    </div>
  );
}
